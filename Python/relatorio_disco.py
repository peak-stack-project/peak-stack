"""
PeakStack - Relatório de Previsão de Saturação do Disco
-------------------------------------------------------
Gera um PDF com a mesma análise da dashboard "Previsão de saturação do disco"
(regressão linear sobre a média diária de uso) e envia para um canal do Slack.
No Slack o PDF aparece com pré-visualização: quem recebe decide se quer baixar.

Uso:
    python relatorio_disco.py --empresa 1 --dias 30
    python relatorio_disco.py --empresa 1 --dias 30 --sem-slack   (só gera o PDF, para testar)

As regras de negócio (limites, mínimo de pontos, classificação) são as mesmas de
Site Institucional/src/routes/saturacaoService.js, para o PDF bater com a tela.
"""
import os
import sys
import math
import argparse
from datetime import date, datetime, timedelta

import mysql.connector
from dotenv import load_dotenv
from fpdf import FPDF

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"))

DB_CONFIG = {
    "host":     os.getenv("DB_HOST"),
    "database": os.getenv("DB_DATABASE") or os.getenv("DB_NAME", "db_peakstack"),
    "user":     os.getenv("DB_USER", "peakstack").strip("'"),
    "password": os.getenv("DB_PASSWORD", "urubu100").strip("'"),
    "port":     int(os.getenv("DB_PORT", 3306)),
}

SLACK_TOKEN   = os.getenv("SLACK_BOT_TOKEN") or os.getenv("SLACK_TOKEN")
SLACK_CHANNEL = os.getenv("SLACK_CHANNEL", "#monitoramento")

# ---- Regras de negócio (iguais às do saturacaoService.js) ----
LIMITE_SATURACAO   = 100   # disco cheio
LIMITE_ALERTA      = 80    # linha de alerta
USO_CRITICO        = 95    # disco praticamente cheio já é Crítico
DIAS_CRITICO       = 15    # satura em até 15 dias = Crítico
DIAS_ATENCAO       = 60    # satura em até 60 dias = Atenção
MIN_PONTOS         = 5     # mínimo de dias com leitura para traçar a reta
CRESCIMENTO_MINIMO = 0.01  # abaixo disso (p.p./dia) o uso é considerado estável
PERIODOS_VALIDOS   = [7, 15, 30, 60, 90]

# cores (as mesmas da dashboard)
AZUL_ESCURO = (15, 31, 61)
AZUL        = (43, 101, 202)
VERMELHO    = (239, 68, 68)
AMARELO     = (245, 158, 11)
VERDE       = (21, 128, 61)
CINZA       = (148, 163, 184)
TEXTO       = (30, 41, 59)
TEXTO_SUAVE = (71, 85, 105)

COR_STATUS = {
    "Crítico":   (185, 28, 28),
    "Atenção":   (180, 83, 9),
    "Saudável":  VERDE,
    "Sem dados": CINZA,
}


# ===================== BANCO =====================
def buscar_media_diaria(id_empresa, dias):
    """Mesma consulta do previsaoModel.js: média diária (%) do disco de cada máquina."""
    conn = mysql.connector.connect(**DB_CONFIG)
    cursor = conn.cursor(dictionary=True)
    cursor.execute("""
        SELECT m.id AS idMaquina,
               m.nome AS nomeMaquina,
               DATE_FORMAT(l.dt_hr_leitura, '%Y-%m-%d') AS dia,
               ROUND(AVG(l.valor), 2) AS uso
        FROM maquina m
        JOIN config_maq cm ON cm.fk_maquina = m.id AND cm.status_config = 'Ativo'
        JOIN componentes c ON c.id = cm.fk_componentes
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                                 AND cc.tipo = 'Disco' AND cc.unidade_medida = '%'
        LEFT JOIN leitura l ON l.fk_config_maq = cm.id
                           AND l.dt_hr_leitura >= DATE_SUB(CURDATE(), INTERVAL %s DAY)
        WHERE m.fk_empresa = %s
        GROUP BY m.id, m.nome, dia
        ORDER BY m.nome, dia;
    """, (dias - 1, id_empresa))
    linhas = cursor.fetchall()
    cursor.close()
    conn.close()

    # agrupa por máquina (uma linha por máquina/dia)
    servidores = {}
    for l in linhas:
        s = servidores.setdefault(l["idMaquina"], {"id": l["idMaquina"], "nome": l["nomeMaquina"], "linhas": []})
        if l["dia"]:
            s["linhas"].append({"dia": l["dia"], "uso": float(l["uso"])})
    return list(servidores.values())


# ===================== ANÁLISE =====================
def regressao_linear(pontos):
    """Mínimos quadrados: y = a·x + b. Retorna a, b e R²."""
    n = len(pontos)
    if n < 2:
        return None
    soma_x  = sum(p["x"] for p in pontos)
    soma_y  = sum(p["y"] for p in pontos)
    soma_xx = sum(p["x"] ** 2 for p in pontos)
    soma_xy = sum(p["x"] * p["y"] for p in pontos)

    denominador = n * soma_xx - soma_x ** 2
    if denominador == 0:
        return None

    a = (n * soma_xy - soma_x * soma_y) / denominador
    b = (soma_y - a * soma_x) / n

    media_y = soma_y / n
    sq_total   = sum((p["y"] - media_y) ** 2 for p in pontos)
    sq_residuo = sum((p["y"] - (a * p["x"] + b)) ** 2 for p in pontos)
    r2 = 1 if sq_total == 0 else 1 - sq_residuo / sq_total
    return {"a": a, "b": b, "r2": r2}


def classificar(uso_atual, dias):
    if uso_atual >= USO_CRITICO or (dias is not None and dias <= DIAS_CRITICO):
        return "Crítico"
    if uso_atual >= LIMITE_ALERTA or (dias is not None and dias <= DIAS_ATENCAO):
        return "Atenção"
    return "Saudável"


def analisar_servidor(servidor, dias_periodo):
    hoje = date.today()
    # x = distância em dias até hoje (0 = hoje, -1 = ontem...)
    reais = [{"x": (date.fromisoformat(l["dia"]) - hoje).days, "y": l["uso"]} for l in servidor["linhas"]]

    resultado = {
        "id": servidor["id"],
        "nome": servidor["nome"],
        "usoAtual": round(reais[-1]["y"], 1) if reais else None,
        "crescimento": None,
        "r2": None,
        "dias": None,
        "dataSaturacao": None,
        "status": "Sem dados",
        "serieReal": reais,
        "reg": None,
        "xMin": -(dias_periodo - 1),
        "xFim": 30,
    }

    reg = regressao_linear(reais) if len(reais) >= MIN_PONTOS else None
    if not reg:
        return resultado

    uso_atual = reais[-1]["y"]
    dias = None
    if reg["a"] >= CRESCIMENTO_MINIMO:
        # a·x + b = 100  ->  x = (100 - b) / a   (arredonda para cima, igual ao Math.ceil do JS)
        dias = max(0, math.ceil((LIMITE_SATURACAO - reg["b"]) / reg["a"]))

    resultado.update({
        "usoAtual": round(uso_atual, 1),
        "crescimento": round(reg["a"], 2),
        "r2": round(reg["r2"], 2),
        "dias": dias,
        "dataSaturacao": hoje + timedelta(days=dias) if dias is not None else None,
        "status": classificar(uso_atual, dias),
        "reg": reg,
        "xMin": min(p["x"] for p in reais),
        "xFim": min(max(dias + 7, 30), 120) if dias is not None else 30,
    })
    return resultado


def ordenar_por_urgencia(servidores):
    """Menos dias restantes primeiro; estáveis depois; sem dados por último."""
    def peso(s):
        if s["status"] == "Sem dados":
            return 2
        return 1 if s["dias"] is None else 0
    return sorted(servidores, key=lambda s: (peso(s), s["dias"] if peso(s) == 0 else 0, -(s["usoAtual"] or 0)))


# ===================== TEXTOS =====================
def fmt_num(v, casas=1):
    return f"{v:.{casas}f}".replace(".", ",")


def texto_dias(s):
    if s["status"] == "Sem dados":
        return "--"
    return "Estável" if s["dias"] is None else f"{s['dias']} dias"


def texto_crescimento(s):
    if s["crescimento"] is None:
        return "--"
    sinal = "+" if s["crescimento"] > 0 else ""
    return f"{sinal}{fmt_num(s['crescimento'], 2)} p.p."


def recomendacao(s):
    if s["status"] == "Sem dados":
        return f"Ainda não há leituras suficientes (mínimo de {MIN_PONTOS} dias) para calcular a tendência."
    data = s["dataSaturacao"].strftime("%d/%m/%Y") if s["dataSaturacao"] else None
    if s["status"] == "Crítico":
        if s["usoAtual"] >= USO_CRITICO:
            return (f"Disco já está em {fmt_num(s['usoAtual'])}%. Liberar espaço (logs, arquivos temporários, "
                    f"backups antigos) ou ampliar o volume com prioridade.")
        return (f"Na tendência atual o disco enche em {s['dias']} dias (por volta de {data}). "
                f"Planejar limpeza ou expansão ainda esta semana.")
    if s["status"] == "Atenção":
        if data:
            return (f"Previsão de saturação em {s['dias']} dias ({data}). Incluir no planejamento de "
                    f"capacidade e acompanhar o crescimento.")
        return f"Uso alto ({fmt_num(s['usoAtual'])}%), mas sem tendência de crescimento. Acompanhar."
    if s["dias"] is None:
        return "Uso estável, sem tendência de crescimento no período."
    return f"Crescimento lento: saturação prevista só em {s['dias']} dias ({data})."


def confiabilidade(r2):
    if r2 is None:
        return ""
    if r2 >= 0.7:
        return "alta"
    if r2 >= 0.4:
        return "média"
    return "baixa"


# ===================== PDF =====================
class RelatorioPDF(FPDF):
    def __init__(self, dias_periodo):
        super().__init__()
        self.dias_periodo = dias_periodo

    def header(self):
        self.set_fill_color(*AZUL_ESCURO)
        self.rect(0, 0, 210, 26, "F")
        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", 14)
        self.set_xy(14, 6)
        self.cell(0, 7, "PeakStack - Previsão de Saturação do Disco", new_x="LMARGIN", new_y="NEXT")
        self.set_font("Helvetica", "", 9)
        self.set_text_color(190, 205, 230)
        self.set_x(14)
        inicio = (date.today() - timedelta(days=self.dias_periodo - 1)).strftime("%d/%m/%Y")
        self.cell(0, 5, f"Período analisado: últimos {self.dias_periodo} dias ({inicio} a "
                        f"{date.today().strftime('%d/%m/%Y')})  |  Regressão linear sobre a média diária",
                  new_x="LMARGIN", new_y="NEXT")
        self.set_y(32)

    def footer(self):
        self.set_y(-13)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(130, 140, 155)
        self.cell(0, 8, f"PeakStack  |  Emitido em {datetime.now().strftime('%d/%m/%Y %H:%M')}  |  "
                        f"Pág. {self.page_no()}", align="C")

    def titulo_secao(self, texto):
        self.set_font("Helvetica", "B", 10.5)
        self.set_text_color(*AZUL_ESCURO)
        self.set_x(14)
        self.cell(0, 7, texto, new_x="LMARGIN", new_y="NEXT")


def desenhar_cards(pdf, servidores):
    contagem = {st: sum(1 for s in servidores if s["status"] == st)
                for st in ["Crítico", "Atenção", "Saudável", "Sem dados"]}
    x, y, largura, altura = 14, pdf.get_y(), 43, 18
    for status, qtd in contagem.items():
        pdf.set_fill_color(244, 247, 252)
        pdf.set_draw_color(203, 213, 225)
        pdf.rect(x, y, largura, altura, "DF")
        pdf.set_fill_color(*COR_STATUS[status])
        pdf.rect(x, y, 1.6, altura, "F")
        pdf.set_xy(x + 5, y + 2.5)
        pdf.set_font("Helvetica", "", 8)
        pdf.set_text_color(*TEXTO_SUAVE)
        pdf.cell(largura - 6, 4, status)
        pdf.set_xy(x + 5, y + 7.5)
        pdf.set_font("Helvetica", "B", 15)
        pdf.set_text_color(*COR_STATUS[status])
        pdf.cell(largura - 6, 8, f"{qtd} servidor{'es' if qtd != 1 else ''}")
        x += largura + 3
    pdf.set_y(y + altura + 7)
    return contagem


def desenhar_tabela(pdf, servidores):
    colunas = [("#", 8), ("Servidor", 42), ("Uso atual", 20), ("Cresc./dia", 24),
               ("R2", 14), ("Dias restantes", 26), ("Data estimada", 26), ("Status", 22)]

    def cabecalho():
        pdf.set_fill_color(230, 236, 245)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_x(14)
        for titulo, largura in colunas:
            pdf.cell(largura, 8, titulo, border=1, align="L" if titulo == "Servidor" else "C", fill=True)
        pdf.ln()

    cabecalho()
    for i, s in enumerate(servidores, start=1):
        if pdf.get_y() > 270:
            pdf.add_page()
            cabecalho()
        pdf.set_x(14)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(*TEXTO)
        pdf.cell(8, 8, str(i), border=1, align="C")
        nome = s["nome"] if len(s["nome"]) <= 24 else s["nome"][:23] + "..."
        pdf.cell(42, 8, f" {nome}", border=1)
        pdf.cell(20, 8, f"{fmt_num(s['usoAtual'])}%" if s["usoAtual"] is not None else "--", border=1, align="C")
        pdf.cell(24, 8, texto_crescimento(s), border=1, align="C")
        pdf.cell(14, 8, fmt_num(s["r2"], 2) if s["r2"] is not None else "--", border=1, align="C")
        pdf.cell(26, 8, texto_dias(s), border=1, align="C")
        pdf.cell(26, 8, s["dataSaturacao"].strftime("%d/%m/%Y") if s["dataSaturacao"] else "--", border=1, align="C")
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_text_color(*COR_STATUS[s["status"]])
        pdf.cell(22, 8, s["status"], border=1, align="C")
        pdf.ln()
    pdf.ln(6)


def desenhar_grafico(pdf, s, x, y, largura, altura):
    """Mini versão do gráfico da dashboard: uso real, reta de regressão, alerta 80% e limite 100%."""
    x_min, x_max = s["xMin"], s["xFim"]
    menor = min(p["y"] for p in s["serieReal"])
    y_min = max(0, int((menor - 5) // 10) * 10)
    y_max = 100

    def px(v):
        return x + (v - x_min) / (x_max - x_min) * largura

    def py(v):
        v = max(y_min, min(y_max, v))
        return y + altura - (v - y_min) / (y_max - y_min) * altura

    # grade + eixo Y
    pdf.set_font("Helvetica", "", 6.5)
    pdf.set_text_color(154, 163, 184)
    pdf.set_line_width(0.1)
    pdf.set_draw_color(238, 241, 246)
    passo = 10 if (y_max - y_min) <= 50 else 20
    y_min = y_max - math.ceil((y_max - y_min) / passo) * passo  # garante que o 100% tenha rótulo
    for v in range(y_min, y_max + 1, passo):
        pdf.line(x, py(v), x + largura, py(v))
        pdf.set_xy(x - 9, py(v) - 1.5)
        pdf.cell(8, 3, f"{v}%", align="R")

    # eixo X: início, hoje e fim
    for v in sorted({x_min, 0, x_max}):
        pdf.set_xy(px(v) - 6, y + altura + 0.8)
        pdf.cell(12, 3, "hoje" if v == 0 else (f"+{v}d" if v > 0 else f"{v}d"), align="C")

    # alerta 80% (pontilhado) e limite 100%
    pdf.set_line_width(0.35)
    pdf.set_draw_color(*AMARELO)
    if LIMITE_ALERTA >= y_min:  # se a escala começa acima de 80%, a linha de alerta fica fora do gráfico
        pdf.set_dash_pattern(dash=0.6, gap=0.9)
        pdf.line(x, py(LIMITE_ALERTA), x + largura, py(LIMITE_ALERTA))
        pdf.set_dash_pattern()
    pdf.set_draw_color(*VERMELHO)
    pdf.line(x, py(LIMITE_SATURACAO), x + largura, py(LIMITE_SATURACAO))

    # regressão (tracejada)
    reg = s["reg"]
    pdf.set_draw_color(*AZUL_ESCURO)
    pdf.set_line_width(0.45)
    pdf.set_dash_pattern(dash=1.8, gap=1.4)
    pdf.line(px(x_min), py(reg["a"] * x_min + reg["b"]), px(x_max), py(reg["a"] * x_max + reg["b"]))
    pdf.set_dash_pattern()

    # uso real
    pdf.set_draw_color(*AZUL)
    pdf.set_line_width(0.6)
    pontos = s["serieReal"]
    for p1, p2 in zip(pontos, pontos[1:]):
        pdf.line(px(p1["x"]), py(p1["y"]), px(p2["x"]), py(p2["y"]))
    pdf.set_line_width(0.2)


def desenhar_detalhes(pdf, servidores):
    pdf.titulo_secao("Detalhe por servidor")
    for s in servidores:
        tem_grafico = s["reg"] is not None and len(s["serieReal"]) >= 2
        altura_bloco = 62 if tem_grafico else 20
        if pdf.get_y() + altura_bloco > 280:
            pdf.add_page()

        y0 = pdf.get_y()
        pdf.set_draw_color(*COR_STATUS[s["status"]])
        pdf.set_line_width(0.8)
        pdf.line(14, y0 + 1, 14, y0 + altura_bloco - 4)
        pdf.set_line_width(0.2)

        pdf.set_xy(17, y0 + 1)
        pdf.set_font("Helvetica", "B", 9.5)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.cell(120, 5, s["nome"])
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_text_color(*COR_STATUS[s["status"]])
        pdf.cell(0, 5, s["status"], align="R", new_x="LMARGIN", new_y="NEXT")

        pdf.set_x(17)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(*TEXTO_SUAVE)
        if s["r2"] is not None:
            pdf.cell(0, 4.5, f"Uso atual {fmt_num(s['usoAtual'])}%  |  crescimento {texto_crescimento(s)}/dia  |  "
                             f"R2 {fmt_num(s['r2'], 2)} (confiabilidade {confiabilidade(s['r2'])})",
                     new_x="LMARGIN", new_y="NEXT")
            pdf.set_x(17)
        pdf.multi_cell(178, 4.5, recomendacao(s), new_x="LMARGIN", new_y="NEXT")

        if tem_grafico:
            desenhar_grafico(pdf, s, x=28, y=pdf.get_y() + 3, largura=164, altura=36)
        pdf.set_y(y0 + altura_bloco)


def desenhar_legenda(pdf):
    pdf.set_font("Helvetica", "", 7.5)
    pdf.set_text_color(*TEXTO_SUAVE)
    itens = [(AZUL, "Uso real (média diária)", None), (AZUL_ESCURO, "Regressão linear", (1.8, 1.4)),
             (VERMELHO, "Limite 100%", None), (AMARELO, "Alerta 80%", (0.6, 0.9))]
    x, y = 14, pdf.get_y()
    for cor, texto, traco in itens:
        pdf.set_draw_color(*cor)
        pdf.set_line_width(0.6)
        if traco:
            pdf.set_dash_pattern(dash=traco[0], gap=traco[1])
        pdf.line(x, y + 2, x + 7, y + 2)
        pdf.set_dash_pattern()
        pdf.set_xy(x + 8.5, y)
        pdf.cell(38, 4, texto)
        x += 46
    pdf.set_line_width(0.2)
    pdf.set_y(y + 8)


def gerar_pdf(servidores, dias_periodo, id_empresa):
    pdf = RelatorioPDF(dias_periodo)
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()

    pdf.titulo_secao("Resumo")
    contagem = desenhar_cards(pdf, servidores)

    pdf.titulo_secao("Servidores por urgência")
    desenhar_tabela(pdf, servidores)

    desenhar_legenda(pdf)
    desenhar_detalhes(pdf, servidores)

    pdf.set_font("Helvetica", "I", 7.5)
    pdf.set_text_color(*TEXTO_SUAVE)
    pdf.set_x(14)
    pdf.multi_cell(182, 4, f"Critérios: Crítico = uso >= {USO_CRITICO}% ou saturação em até {DIAS_CRITICO} dias; "
                           f"Atenção = uso >= {LIMITE_ALERTA}% ou saturação em até {DIAS_ATENCAO} dias. "
                           f"A previsão exige pelo menos {MIN_PONTOS} dias com leitura. R2 (coeficiente de determinação) indica o quanto a reta "
                           f"explica os dados (0 a 1).")

    nome = f"relatorio_saturacao_disco_emp{id_empresa}_{date.today().isoformat()}.pdf"
    caminho = os.path.join(os.path.dirname(os.path.abspath(__file__)), nome)
    pdf.output(caminho)
    return caminho, contagem


# ===================== SLACK =====================
def montar_mensagem(servidores, contagem, dias_periodo):
    hoje = date.today().strftime("%d/%m/%Y")
    linhas = [f":floppy_disk: *Relatório de saturação do disco* — {hoje} (últimos {dias_periodo} dias)",
              f":red_circle: {contagem['Crítico']} crítico(s)   :large_orange_circle: {contagem['Atenção']} em atenção   "
              f":large_green_circle: {contagem['Saudável']} saudável(is)   :white_circle: {contagem['Sem dados']} sem dados"]

    urgentes = [s for s in servidores if s["status"] in ("Crítico", "Atenção")][:3]
    if urgentes:
        linhas.append("*Mais urgentes:*")
        for s in urgentes:
            quando = (f"satura em {s['dias']} dias ({s['dataSaturacao'].strftime('%d/%m')})"
                      if s["dias"] is not None else "uso alto, sem crescimento")
            linhas.append(f"• *{s['nome']}* — {fmt_num(s['usoAtual'])}% hoje, {quando}")
    else:
        linhas.append("Nenhum servidor com risco de saturação no período. :white_check_mark:")

    linhas.append("_O PDF completo está abaixo — abra a pré-visualização ou baixe se precisar._")
    return "\n".join(linhas)


def buscar_canal_empresa(id_empresa):
    """Mesmo canal que a Captura_PeakStack.py usa para os alertas (tabela slack).
    Se não houver canal cadastrado, usa o SLACK_CHANNEL do .env."""
    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT canal FROM slack WHERE fk_empresa = %s AND canal IS NOT NULL LIMIT 1", (id_empresa,))
        linha = cursor.fetchone()
        cursor.close()
        conn.close()
        if linha and linha["canal"]:
            return linha["canal"]
    except mysql.connector.Error as erro:
        print(f"Aviso: não consegui ler a tabela slack ({erro}). Usando o canal do .env.")
    return SLACK_CHANNEL


def enviar_slack(caminho_pdf, mensagem, id_empresa):
    from slack_sdk import WebClient

    if not SLACK_TOKEN:
        raise RuntimeError("SLACK_BOT_TOKEN não configurado no .env da pasta Python.")

    client = WebClient(token=SLACK_TOKEN)
    canal = os.getenv("SLACK_CHANNEL_DISCO") or buscar_canal_empresa(id_empresa)
    titulo = f"Saturação do disco - {date.today().strftime('%d/%m/%Y')}"

    if not canal.startswith("#"):
        # já é o ID do canal (ex.: C0CHGP71RPX, como está na tabela slack): manda o PDF com o resumo junto
        resposta = client.files_upload_v2(channel=canal, file=caminho_pdf,
                                          filename=os.path.basename(caminho_pdf),
                                          title=titulo, initial_comment=mensagem)
    else:
        # O upload exige o ID do canal. Em vez de listar os canais (precisaria da permissão
        # channels:read), manda o resumo primeiro: a resposta do Slack devolve o ID do canal.
        msg = client.chat_postMessage(channel=canal, text=mensagem)
        resposta = client.files_upload_v2(channel=msg["channel"], file=caminho_pdf,
                                          filename=os.path.basename(caminho_pdf), title=titulo)
    print(f"PDF enviado no Slack. file_id={resposta['file']['id']}")


# ===================== MAIN =====================
def main():
    parser = argparse.ArgumentParser(description="Relatório de saturação do disco (PeakStack)")
    parser.add_argument("--empresa", type=int, default=int(os.getenv("ID_EMPRESA", 1)))
    parser.add_argument("--dias", type=int, default=30)
    parser.add_argument("--sem-slack", action="store_true", help="só gera o PDF, não envia")
    args = parser.parse_args()

    dias = args.dias if args.dias in PERIODOS_VALIDOS else 30

    brutos = buscar_media_diaria(args.empresa, dias)
    if not brutos:
        print("Nenhuma máquina com disco ativo cadastrada para esta empresa.")
        sys.exit(2)

    servidores = ordenar_por_urgencia([analisar_servidor(s, dias) for s in brutos])
    caminho_pdf, contagem = gerar_pdf(servidores, dias, args.empresa)

    if args.sem_slack:
        print(f"PDF gerado em {caminho_pdf}")
        return

    try:
        enviar_slack(caminho_pdf, montar_mensagem(servidores, contagem, dias), args.empresa)
    finally:
        if os.path.exists(caminho_pdf):
            os.remove(caminho_pdf)


if __name__ == "__main__":
    main()