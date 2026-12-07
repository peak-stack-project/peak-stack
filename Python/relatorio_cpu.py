import os
import sys
import math
import argparse
from datetime import datetime, timedelta

import mysql.connector
from dotenv import load_dotenv
from fpdf import FPDF

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

DB = {
    "host": os.getenv("DB_HOST"),
    "database": os.getenv("DB_DATABASE") or os.getenv("DB_NAME", "db_peakstack"),
    "user": os.getenv("DB_USER", "").strip("'"),
    "password": os.getenv("DB_PASSWORD", "").strip("'"),
    "port": int(os.getenv("DB_PORT", 3306)),
}
SLACK_TOKEN = os.getenv("SLACK_BOT_TOKEN") or os.getenv("SLACK_TOKEN")
SLACK_CANAL = os.getenv("SLACK_CHANNEL", "#monitoramento")

HORAS = 6
LIMITE_NORMAL = 60
LIMITE_ATENCAO = 84
CORES = {"Crítico": (185, 28, 28), "Atenção": (180, 83, 9), "Normal": (21, 128, 61), "Sem dados": (148, 163, 184)}

BASE = """
    FROM leitura l
    INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
    INNER JOIN maquina m ON m.id = cm.fk_maquina
    INNER JOIN componentes c ON c.id = cm.fk_componentes
    INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
    WHERE m.id = %s
      AND m.fk_empresa = %s
      AND cm.status_config = 'Ativo'
      AND cc.tipo = 'CPU'
      AND cc.unidade_medida = '%'
      AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
"""


def agora_local():
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(os.getenv("FUSO_HORARIO", "America/Sao_Paulo"))).replace(tzinfo=None)
    except Exception:
        return datetime.now()


def arredondar(v):
    return int(math.floor(v + 0.5))


def faixa(h):
    return f"{h:02d}h00 - {(h + 1) % 24:02d}h00"


def limpar(texto):
    return str(texto).encode("latin-1", "replace").decode("latin-1")


def regressao(pontos):
    n = len(pontos)
    sx = sum(x for x, _ in pontos)
    sy = sum(y for _, y in pontos)
    sxx = sum(x * x for x, _ in pontos)
    sxy = sum(x * y for x, y in pontos)
    d = n * sxx - sx ** 2
    if d == 0:
        return None
    a = (n * sxy - sx * sy) / d
    b = (sy - a * sx) / n
    residuo = sum((y - (a * x + b)) ** 2 for x, y in pontos)
    return a, b, (math.sqrt(residuo / (n - 2)) if n > 2 else 0)


def prever(linhas, agora):
    dia0 = datetime.strptime(linhas[0]["dia"], "%Y-%m-%d").date()
    por_hora = {}
    for l in linhas:
        x = (datetime.strptime(l["dia"], "%Y-%m-%d").date() - dia0).days
        por_hora.setdefault(int(l["hora"]), []).append((x, float(l["media"]), float(l["desvio"] or 0)))

    proxima = agora.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    resultado = []
    for i in range(HORAS):
        inicio = proxima + timedelta(hours=i)
        pontos = por_hora.get(inicio.hour, [])
        if not pontos:
            continue

        ys = [y for _, y, _ in pontos]
        desvio_hora = sum(d for _, _, d in pontos) / len(pontos)
        modelo = regressao([(x, y) for x, y, _ in pontos]) if len(pontos) >= 2 else None

        if modelo:
            a, b, residuo = modelo
            previsto = a * (inicio.date() - dia0).days + b
            desvio = residuo if len(pontos) >= 3 else max(abs(ys[1] - ys[0]) / 2, desvio_hora)
        else:
            previsto = sum(ys) / len(ys)
            desvio = max(desvio_hora, (max(ys) - min(ys)) / 2)

        previsto = min(100, max(0, previsto))
        resultado.append({
            "idx": i,
            "hora": inicio.hour,
            "previsto": previsto,
            "minimo": max(0, previsto - desvio),
            "maximo": min(100, previsto + desvio),
        })
    return resultado


def classificar(maximo):
    v = arredondar(maximo)
    if v <= LIMITE_NORMAL:
        return "Normal"
    if v <= LIMITE_ATENCAO:
        return "Atenção"
    return "Crítico"


def coletar(id_empresa, agora):
    conexao = mysql.connector.connect(**DB)
    cursor = conexao.cursor(dictionary=True)
    try:
        cursor.execute("""
            SELECT DISTINCT m.id, m.nome
            FROM maquina m
            INNER JOIN config_maq cm ON cm.fk_maquina = m.id AND cm.status_config = 'Ativo'
            INNER JOIN componentes c ON c.id = cm.fk_componentes
            INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                AND cc.tipo = 'CPU' AND cc.unidade_medida = '%'
            WHERE m.fk_empresa = %s
            ORDER BY m.nome;
        """, (id_empresa,))
        maquinas = cursor.fetchall()

        servidores = []
        for m in maquinas:
            cursor.execute("""
                SELECT DATE_FORMAT(l.dt_hr_leitura, '%Y-%m-%d') AS dia,
                       HOUR(l.dt_hr_leitura) AS hora,
                       ROUND(AVG(l.valor), 2) AS media,
                       ROUND(COALESCE(STDDEV_SAMP(l.valor), 0), 2) AS desvio
            """ + BASE + """
                GROUP BY dia, hora
                ORDER BY dia, hora;
            """, (m["id"], id_empresa))
            linhas = cursor.fetchall()

            cursor.execute("""
                SELECT l.valor AS valor
            """ + BASE + """
                ORDER BY l.valor DESC, l.dt_hr_leitura DESC
                LIMIT 1;
            """, (m["id"], id_empresa))
            pico = cursor.fetchone()

            periodos = prever(linhas, agora) if linhas else []
            proxima = next((p for p in periodos if p["idx"] == 0), None)
            servidores.append({
                "nome": m["nome"],
                "pico": float(pico["valor"]) if pico else None,
                "proxima": proxima,
                "risco": max(periodos, key=lambda p: p["maximo"]) if periodos else None,
                "proximo": max(periodos, key=lambda p: p["previsto"]) if periodos else None,
                "status": classificar(proxima["maximo"]) if proxima else "Sem dados",
            })
        return servidores
    finally:
        cursor.close()
        conexao.close()


def gerar_pdf(servidores, id_empresa, agora):
    contagem = {st: sum(1 for s in servidores if s["status"] == st) for st in CORES}

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 15)
    pdf.set_text_color(15, 31, 61)
    pdf.cell(0, 9, "PeakStack - Relatório de CPU", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(71, 85, 105)
    pdf.cell(0, 5, f"Emitido em {agora:%d/%m/%Y %H:%M}  |  Histórico de 30 dias e previsão das próximas {HORAS} horas",
             new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 31, 61)
    pdf.cell(0, 7, f"Crítico: {contagem['Crítico']}   Atenção: {contagem['Atenção']}   "
                   f"Normal: {contagem['Normal']}   Sem dados: {contagem['Sem dados']}",
             new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    colunas = [("Servidor", 38), ("Status", 20), ("Próxima hora", 32), ("Maior risco", 30),
               ("Faixa esperada", 28), ("Próx. pico", 24), ("Pico 30d", 18)]
    pdf.set_fill_color(230, 236, 245)
    pdf.set_font("Helvetica", "B", 8.5)
    for i, (titulo, largura) in enumerate(colunas):
        ultima = i == len(colunas) - 1
        pdf.cell(largura, 8, titulo, border=1, align="C", fill=True,
                 new_x="LMARGIN" if ultima else "RIGHT", new_y="NEXT" if ultima else "TOP")

    for s in servidores:
        n, r, p = s["proxima"], s["risco"], s["proximo"]
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(30, 41, 59)
        pdf.cell(38, 8, limpar(" " + s["nome"][:20]), border=1)
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_text_color(*CORES[s["status"]])
        pdf.cell(20, 8, s["status"], border=1, align="C")
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(30, 41, 59)
        pdf.cell(32, 8, f"{n['hora']:02d}h: {arredondar(n['minimo'])}-{arredondar(n['maximo'])}%" if n else "--",
                 border=1, align="C")
        pdf.cell(30, 8, faixa(r["hora"]) if r else "--", border=1, align="C")
        pdf.cell(28, 8, f"{arredondar(r['minimo'])}% - {arredondar(r['maximo'])}%" if r else "--", border=1, align="C")
        pdf.cell(24, 8, f"{p['hora']:02d}h ({arredondar(p['previsto'])}%)" if p else "--", border=1, align="C")
        pdf.cell(18, 8, f"{s['pico']:.1f}%".replace(".", ",") if s["pico"] is not None else "--",
                 border=1, align="C", new_x="LMARGIN", new_y="NEXT")

    pdf.ln(4)
    pdf.set_font("Helvetica", "I", 8)
    pdf.set_text_color(71, 85, 105)
    pdf.multi_cell(0, 4, f"Status e ordem pelo máximo esperado da próxima hora: Normal até {LIMITE_NORMAL}%, "
                         f"Atenção até {LIMITE_ATENCAO}%, Crítico acima disso. Previsão por hora do dia sobre os últimos 30 dias: "
                         f"3 dias ou mais usam regressão linear (faixa = previsto +/- desvio da regressão); com 2 dias, regressão "
                         f"entre os dias; com 1 dia, o valor do dia. Nesses casos a faixa usa o desvio padrão das leituras da hora. "
                         f"Maior risco, faixa esperada e próximo pico consideram as próximas {HORAS} horas.",
                   new_x="LMARGIN", new_y="NEXT")

    caminho = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"relatorio_cpu_emp{id_empresa}_{agora:%Y-%m-%d}.pdf")
    pdf.output(caminho)
    return caminho, contagem


def mensagem(servidores, contagem, agora):
    linhas = [
        f":bar_chart: *Relatório de CPU* - {agora:%d/%m/%Y}",
        f":red_circle: {contagem['Crítico']} crítico(s)   :large_orange_circle: {contagem['Atenção']} em atenção   "
        f":large_green_circle: {contagem['Normal']} normal(is)   :white_circle: {contagem['Sem dados']} sem dados",
    ]
    for s in [s for s in servidores if s["status"] in ("Crítico", "Atenção")][:3]:
        n = s["proxima"]
        linhas.append(f"• *{s['nome']}* - pode chegar a {arredondar(n['maximo'])}% na próxima hora ({faixa(n['hora'])})")
    return "\n".join(linhas)


def buscar_canal(id_empresa):
    try:
        conexao = mysql.connector.connect(**DB)
        cursor = conexao.cursor(dictionary=True)
        cursor.execute("SELECT canal FROM slack WHERE fk_empresa = %s AND canal IS NOT NULL LIMIT 1", (id_empresa,))
        linha = cursor.fetchone()
        cursor.close()
        conexao.close()
        if linha and linha["canal"]:
            return linha["canal"]
    except mysql.connector.Error:
        pass
    return SLACK_CANAL


def enviar(caminho, texto, id_empresa, agora):
    from slack_sdk import WebClient

    if not SLACK_TOKEN:
        raise RuntimeError("SLACK_BOT_TOKEN não configurado no .env")

    cliente = WebClient(token=SLACK_TOKEN)
    canal = os.getenv("SLACK_CHANNEL_CPU") or buscar_canal(id_empresa)
    titulo = f"Relatório de CPU - {agora:%d/%m/%Y}"
    nome = os.path.basename(caminho)

    if canal.startswith("#"):
        canal = cliente.chat_postMessage(channel=canal, text=texto)["channel"]
        cliente.files_upload_v2(channel=canal, file=caminho, filename=nome, title=titulo)
    else:
        cliente.files_upload_v2(channel=canal, file=caminho, filename=nome, title=titulo, initial_comment=texto)
    print("PDF enviado no Slack.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa", type=int, default=int(os.getenv("ID_EMPRESA", 1)))
    parser.add_argument("--sem-slack", action="store_true")
    args = parser.parse_args()

    agora = agora_local()
    servidores = coletar(args.empresa, agora)
    if not servidores:
        print("Nenhuma máquina com CPU ativa cadastrada para esta empresa.")
        sys.exit(2)

    servidores.sort(key=lambda s: (
        s["proxima"] is None,
        -(s["proxima"]["maximo"] if s["proxima"] else 0),
        -(s["proxima"]["previsto"] if s["proxima"] else 0),
        s["nome"],
    ))

    caminho, contagem = gerar_pdf(servidores, args.empresa, agora)

    if args.sem_slack:
        print(f"PDF gerado em {caminho}")
        return

    try:
        enviar(caminho, mensagem(servidores, contagem, agora), args.empresa, agora)
    finally:
        if os.path.exists(caminho):
            os.remove(caminho)


if __name__ == "__main__":
    main()