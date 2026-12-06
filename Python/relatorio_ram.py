import os
import sys
import mysql.connector
from slack_sdk import WebClient
from dotenv import load_dotenv
from datetime import datetime
from fpdf import FPDF
from fpdf.enums import XPos, YPos

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"))

DB_CONFIG = {
    "host":     os.getenv("DB_HOST"),
    "database": os.getenv("DB_DATABASE") or os.getenv("DB_NAME", "db_peakstack"),
    "user":     os.getenv("DB_USER", "").strip("'"),
    "password": os.getenv("DB_PASSWORD", "").strip("'"),
    "port":     int(os.getenv("DB_PORT", 3306))
}

SLACK_TOKEN   = os.getenv("SLACK_BOT_TOKEN") or os.getenv("SLACK_TOKEN")
SLACK_CHANNEL = os.getenv("SLACK_CHANNEL", "#monitoramento")
ID_EMPRESA    = int(os.getenv("ID_EMPRESA", 1))


def badge_status(pct):
    if pct <= 60:  return "Normal"
    if pct <= 85:  return "Atencao"
    return "Critico"


def seta(inicio, fim):
    diff = fim - inicio
    if diff > 1:   return f"{fim:.1f}% (+{diff:.1f}%)"
    if diff < -1:  return f"{fim:.1f}% ({diff:.1f}%)"
    return f"{fim:.1f}% (estavel)"


def buscar_dados():
    conn   = mysql.connector.connect(**DB_CONFIG)
    cursor = conn.cursor(dictionary=True)

    cursor.execute(f"""
        SELECT
            m.id AS idMaquina,
            m.nome,
            m.mac_address AS macAddress,

            COALESCE((
                SELECT ROUND(l.valor, 1)
                FROM leitura l
                INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
                INNER JOIN componentes c ON c.id = cm.fk_componentes
                INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                WHERE cm.fk_maquina = m.id AND cc.tipo = 'RAM' AND cc.unidade_medida = '%'
                  AND l.dt_hr_leitura BETWEEN CONCAT(CURDATE() - INTERVAL 1 DAY, ' 22:00:00')
                                          AND CONCAT(CURDATE(), ' 00:00:00')
                ORDER BY l.dt_hr_leitura DESC LIMIT 1
            ), 0) AS ramAoDormir,

            COALESCE((
                SELECT ROUND(l.valor, 1)
                FROM leitura l
                INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
                INNER JOIN componentes c ON c.id = cm.fk_componentes
                INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                WHERE cm.fk_maquina = m.id AND cc.tipo = 'RAM' AND cc.unidade_medida = '%'
                  AND l.dt_hr_leitura >= CONCAT(CURDATE(), ' 07:00:00')
                ORDER BY l.dt_hr_leitura ASC LIMIT 1
            ), 0) AS ramAoAcordar,

            COALESCE((
                SELECT ROUND(MAX(l.valor), 1)
                FROM leitura l
                INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
                INNER JOIN componentes c ON c.id = cm.fk_componentes
                INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                WHERE cm.fk_maquina = m.id AND cc.tipo = 'RAM' AND cc.unidade_medida = '%'
                  AND l.dt_hr_leitura BETWEEN CONCAT(CURDATE(), ' 00:00:00')
                                          AND CONCAT(CURDATE(), ' 07:59:59')
            ), 0) AS picoNoite,

            COALESCE((
                SELECT DATE_FORMAT(l.dt_hr_leitura, '%H:%i')
                FROM leitura l
                INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
                INNER JOIN componentes c ON c.id = cm.fk_componentes
                INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                WHERE cm.fk_maquina = m.id AND cc.tipo = 'RAM' AND cc.unidade_medida = '%'
                  AND l.dt_hr_leitura BETWEEN CONCAT(CURDATE(), ' 00:00:00')
                                          AND CONCAT(CURDATE(), ' 07:59:59')
                ORDER BY l.valor DESC LIMIT 1
            ), '--:--') AS horarioPico,

            COALESCE((
                SELECT COUNT(*) * 5
                FROM leitura l
                INNER JOIN config_maq cm ON cm.id = l.fk_config_maq
                INNER JOIN componentes c ON c.id = cm.fk_componentes
                INNER JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
                WHERE cm.fk_maquina = m.id AND cc.tipo = 'RAM' AND cc.unidade_medida = '%'
                  AND l.valor > 85
                  AND l.dt_hr_leitura BETWEEN CONCAT(CURDATE(), ' 00:00:00')
                                          AND CONCAT(CURDATE(), ' 07:59:59')
            ), 0) AS minutosCriticos

        FROM maquina m
        WHERE m.fk_empresa = {ID_EMPRESA}
        ORDER BY picoNoite DESC, m.nome ASC;
    """)

    dados  = cursor.fetchall()
    cursor.close()
    conn.close()
    return dados


def formatar_tempo_critico(minutos):
    if minutos == 0:
        return "0 min"
    h = minutos // 60
    m = minutos % 60
    if h > 0:
        return f"{h}h {m:02d}min" if m > 0 else f"{h}h"
    return f"{m} min"


def limpar_texto(txt):
    return str(txt).encode("latin-1", "replace").decode("latin-1")


class RelatorioPDF(FPDF):
    def header(self):
        self.set_fill_color(15, 31, 61)
        self.rect(0, 0, 210, 26, "F")

        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", 14)
        self.set_xy(14, 6)
        self.cell(0, 7, "PeakStack - Relatorio de RAM (Madrugada)", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

        self.set_font("Helvetica", "", 9)
        self.set_text_color(190, 205, 230)
        self.set_x(14)
        hoje = datetime.now().strftime("%d/%m/%Y")
        self.cell(0, 5, f"Data: {hoje}  |  Periodo: 00:00 as 07:59", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.ln(9)

    def footer(self):
        self.set_y(-13)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(130, 140, 155)
        self.cell(0, 8, f"PeakStack  |  Emitido em {datetime.now().strftime('%d/%m/%Y %H:%M')}  |  Pag. {self.page_no()}", align="C")


def gerar_pdf(servidores):
    hoje_arq     = datetime.now().strftime("%Y-%m-%d")
    caminho_pdf  = os.path.join(os.path.dirname(__file__), f"relatorio_ram_{hoje_arq}.pdf")
    com_problema = [s for s in servidores if float(s["picoNoite"]) > 60]
    criticos     = [s for s in servidores if float(s["picoNoite"]) > 85]

    pdf = RelatorioPDF()
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()

    # Faixa de status geral
    pdf.set_fill_color(244, 247, 252)
    pdf.set_draw_color(203, 213, 225)
    pdf.rect(14, 32, 182, 14, "DF")

    pdf.set_xy(18, 35)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_text_color(15, 31, 61)
    if not com_problema:
        resumo_txt = f"Status geral: tudo normal nos {len(servidores)} servidores (nenhum passou de 60%)."
    else:
        resumo_txt = (
            f"Status geral: {len(com_problema)} de {len(servidores)} servidores passaram de 60% de RAM "
            f"({len(criticos)} acima de 85%)."
        )
    pdf.cell(0, 8, limpar_texto(resumo_txt), new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(7)

    # Tabela
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 31, 61)
    pdf.set_x(14)
    pdf.cell(0, 7, "Leituras por servidor", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    colunas = [
        ("Servidor", 46),
        ("Status", 22),
        ("Ao sair", 22),
        ("Ao chegar", 34),
        ("Pico (Hora)", 30),
        ("Tempo >85%", 28),
    ]

    pdf.set_fill_color(230, 236, 245)
    pdf.set_text_color(15, 31, 61)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_x(14)
    for titulo, largura in colunas:
        pdf.cell(largura, 8, titulo, border=1, align="C" if titulo != "Servidor" else "L", fill=True)
    pdf.ln()

    pdf.set_font("Helvetica", "", 8.5)
    for s in servidores:
        dormir  = float(s["ramAoDormir"])
        acordar = float(s["ramAoAcordar"])
        pico    = float(s["picoNoite"])
        minutos = int(s["minutosCriticos"])
        status  = badge_status(pico)

        pdf.set_x(14)
        pdf.set_text_color(30, 41, 59)
        pdf.cell(46, 8, limpar_texto(f" {s['nome']}"), border=1)

        if pico > 85:
            pdf.set_text_color(185, 28, 28)
        elif pico > 60:
            pdf.set_text_color(180, 83, 9)
        else:
            pdf.set_text_color(21, 128, 61)
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.cell(22, 8, status, border=1, align="C")

        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(30, 41, 59)
        pdf.cell(22, 8, f"{dormir:.1f}%", border=1, align="C")
        pdf.cell(34, 8, limpar_texto(seta(dormir, acordar)), border=1, align="C")
        pdf.cell(30, 8, f"{pico:.1f}% ({s['horarioPico']})", border=1, align="C")
        pdf.cell(28, 8, formatar_tempo_critico(minutos), border=1, align="C")
        pdf.ln()

    pdf.ln(7)

    # Notas por maquina
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 31, 61)
    pdf.set_x(14)
    pdf.cell(0, 7, "Observacoes", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    for s in servidores:
        dormir  = float(s["ramAoDormir"])
        acordar = float(s["ramAoAcordar"])
        pico    = float(s["picoNoite"])
        diff    = acordar - dormir

        if pico > 85 and diff > 10:
            cor_borda = (220, 38, 38)
            acao = f"RAM subiu +{diff:.1f}% durante a noite (pico de {pico:.1f}% as {s['horarioPico']}). Vale checar processos presos e reiniciar o servico se precisar."
        elif pico > 85:
            cor_borda = (220, 38, 38)
            acao = f"Bateu {pico:.1f}% as {s['horarioPico']}. Ficar de olho antes da abertura de vendas."
        elif pico > 60:
            cor_borda = (217, 119, 6)
            acao = f"Ficou em atencao (pico de {pico:.1f}% as {s['horarioPico']}), mas nao chegou no critico."
        else:
            cor_borda = (21, 128, 61)
            acao = f"Rodou tranquilo a noite toda (maximo de {pico:.1f}%)."

        y_inicio = pdf.get_y()
        pdf.set_draw_color(*cor_borda)
        pdf.set_line_width(0.8)
        pdf.line(14, y_inicio + 1, 14, y_inicio + 10)
        pdf.set_line_width(0.2)

        pdf.set_xy(17, y_inicio + 1)
        pdf.set_font("Helvetica", "B", 9)
        pdf.set_text_color(15, 31, 61)
        pdf.cell(0, 4.5, limpar_texto(f"{s['nome']} ({s['macAddress']})"), new_x=XPos.LMARGIN, new_y=YPos.NEXT)

        pdf.set_x(17)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(71, 85, 105)
        pdf.multi_cell(178, 4.5, limpar_texto(acao))
        pdf.ln(2)

    pdf.output(caminho_pdf)
    return caminho_pdf, resumo_txt


def enviar_pdf_slack(caminho_pdf, resumo_txt):
    client = WebClient(token=SLACK_TOKEN)
    hoje   = datetime.now().strftime("%d/%m/%Y")

    response = client.files_upload_v2(
        channel=SLACK_CHANNEL,
        file=caminho_pdf,
        filename=os.path.basename(caminho_pdf),
        title=f"Relatorio RAM - {hoje}",
        initial_comment=f"Relatorio de RAM da madrugada ({hoje}).\n{resumo_txt}"
    )
    print(f"PDF enviado no Slack. file_id={response['file']['id']}")


if __name__ == "__main__":
    servidores = buscar_dados()

    if not servidores:
        print("Nenhum servidor encontrado.")
        exit(0)

    caminho_pdf, resumo_txt = gerar_pdf(servidores)
    enviar_pdf_slack(caminho_pdf, resumo_txt)

    if os.path.exists(caminho_pdf):
        os.remove(caminho_pdf)
