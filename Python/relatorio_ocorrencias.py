"""
PeakStack - Relatório da Central de Ocorrências
-----------------------------------------------
Gera um PDF com o resumo da Central de Ocorrências, detalhes do servidor
selecionado (métricas, justificativa, causas, recomendações técnicas e
histórico das últimas 24 h) e lista de ocorrências ordenadas por prioridade
real, enviando o relatório para o canal do Slack configurado.

Uso:
    python relatorio_ocorrencias.py --empresa 1
    python relatorio_ocorrencias.py --empresa 1 --ocorrencia 10 --sem-slack
"""
import os
import sys
import argparse
from datetime import datetime

import mysql.connector
from dotenv import load_dotenv
from fpdf import FPDF

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), ".env"))

DB_CONFIG = {
    "host": os.getenv("DB_HOST"),
    "database": os.getenv("DB_DATABASE") or os.getenv("DB_NAME", "db_peakstack"),
    "user": os.getenv("DB_USER", "").strip("'"),
    "password": os.getenv("DB_PASSWORD", "").strip("'"),
    "port": int(os.getenv("DB_PORT", 3306)),
}

SLACK_TOKEN = os.getenv("SLACK_BOT_TOKEN") or os.getenv("SLACK_TOKEN")
SLACK_CANAL_PADRAO = os.getenv("SLACK_CHANNEL", "#monitoramento")

# Cores padrão PeakStack
AZUL_ESCURO = (15, 31, 61)
AZUL = (43, 101, 202)
VERMELHO = (185, 28, 28)
LARANJA = (180, 83, 9)
VERDE = (21, 128, 61)
TEXTO = (30, 41, 59)
TEXTO_SUAVE = (71, 85, 105)
BORDA = (203, 213, 225)
FUNDO_SUAVE = (244, 247, 252)

COR_PRIORIDADE = {
    "P1": VERMELHO,
    "P2": LARANJA,
    "P3": (161, 98, 7),
    "P4": AZUL,
}


def agora_local():
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo(os.getenv("FUSO_HORARIO", "America/Sao_Paulo"))).replace(tzinfo=None)
    except Exception:
        return datetime.now()


def limpar(texto):
    if texto is None:
        return "--"
    txt = str(texto)
    for antigo, novo in (("\u2014", "-"), ("\u2013", "-"), ("\u00b7", "|"), ("\u2022", "*")):
        txt = txt.replace(antigo, novo)
    return txt.encode("latin-1", "replace").decode("latin-1")


def fmt_metrica(valor, unidade=""):
    if valor is None:
        return "--"
    return f"{float(valor):.2f}{unidade}"


def fmt_data(valor):
    if not valor:
        return "--"
    if isinstance(valor, datetime):
        return valor.strftime("%d/%m/%Y %H:%M:%S")
    return str(valor)


def gerar_sugestoes(tipo):
    t = str(tipo or "").lower()

    if "cpu" in t:
        return {
            "causas": [
                "Processos consumindo muitos recursos do processador.",
                "Picos de processamento ou excesso de tarefas simultâneas.",
            ],
            "recomendacoes": [
                "Identificar os processos com maior consumo de CPU.",
                "Verificar tarefas em execução e avaliar a distribuição da carga.",
            ],
        }

    if "ram" in t:
        return {
            "causas": [
                "Aplicações utilizando grande quantidade de memória.",
                "Possível acúmulo de processos ou consumo excessivo de RAM.",
            ],
            "recomendacoes": [
                "Verificar os processos com maior consumo de memória.",
                "Avaliar a necessidade de encerrar processos desnecessários.",
            ],
        }

    if "rede" in t or "conex" in t or "pacote" in t:
        return {
            "causas": [
                "Instabilidade na comunicação de rede.",
                "Possível congestionamento ou perda de pacotes.",
            ],
            "recomendacoes": [
                "Verificar a conectividade e a estabilidade da rede.",
                "Analisar erros, pacotes descartados e conexões simultâneas.",
            ],
        }

    if "disco" in t:
        return {
            "causas": [
                "Armazenamento próximo da capacidade máxima.",
                "Arquivos ou aplicações ocupando espaço excessivo.",
            ],
            "recomendacoes": [
                "Verificar o espaço disponível no armazenamento.",
                "Avaliar a limpeza de arquivos desnecessários.",
            ],
        }

    return {
        "causas": [
            "O componente monitorado apresentou um valor fora do limite configurado.",
            "Pode existir uma alteração temporária ou persistente no comportamento do servidor.",
        ],
        "recomendacoes": [
            "Verificar as últimas leituras do componente.",
            "Acompanhar o comportamento do servidor e investigar a origem do alerta.",
        ],
    }


# ===================== BANCO =====================
def coletar_dados(id_empresa, id_ocorrencia=None, id_maquina=None, prioridade="Todas", situacao="Todas"):
    conn = mysql.connector.connect(**DB_CONFIG)
    cursor = conn.cursor(dictionary=True)
    try:
        # 1. Resumo KPIs (últimas 24h)
        cursor.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS abertas,
                COALESCE(SUM(CASE WHEN d.situacao = 'Crítico' AND COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS criticas,
                COALESCE(SUM(CASE WHEN d.consciente = 1 THEN 1 ELSE 0 END), 0) AS investigacao,
                COALESCE(SUM(CASE WHEN d.consciente = 2 THEN 1 ELSE 0 END), 0) AS resolvidas
            FROM discretizada d
            INNER JOIN leitura l ON d.fk_leitura = l.id
            INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
            INNER JOIN maquina m ON cm.fk_maquina = m.id
            WHERE m.fk_empresa = %s
              AND d.situacao IN ('Crítico', 'Alerta')
              AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR;
            """,
            (id_empresa,),
        )
        resumo = cursor.fetchone() or {"abertas": 0, "criticas": 0, "investigacao": 0, "resolvidas": 0}

        # 2. Resumo por servidor (últimas 24h)
        cursor.execute(
            """
            SELECT
                m.id AS idMaquina,
                m.nome AS servidor,
                COALESCE(SUM(CASE WHEN COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS abertas,
                COALESCE(SUM(CASE WHEN d.situacao = 'Crítico' AND COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS p1,
                COALESCE(SUM(CASE WHEN d.situacao = 'Alerta' AND COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS p2,
                COALESCE(SUM(CASE WHEN d.consciente = 1 THEN 1 ELSE 0 END), 0) AS investigacao,
                COALESCE(SUM(CASE WHEN d.consciente = 2 THEN 1 ELSE 0 END), 0) AS resolvidas
            FROM maquina m
            LEFT JOIN config_maq cm ON cm.fk_maquina = m.id
            LEFT JOIN leitura l ON l.fk_config_maq = cm.id
                                AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
            LEFT JOIN discretizada d ON d.fk_leitura = l.id
                                     AND d.situacao IN ('Crítico', 'Alerta')
            WHERE m.fk_empresa = %s
            GROUP BY m.id, m.nome
            ORDER BY p1 DESC, abertas DESC, m.nome ASC;
            """,
            (id_empresa,),
        )
        servidores = cursor.fetchall()

        # 3. Ocorrências filtradas
        where_extra = []
        params = [id_empresa]

        if prioridade == "P1":
            where_extra.append("AND d.situacao = 'Crítico'")
        elif prioridade == "P2":
            where_extra.append("AND d.situacao = 'Alerta'")
        elif prioridade == "P3":
            where_extra.append("AND d.situacao IN ('Atenção', 'Normal')")

        if situacao == "Pendente":
            where_extra.append("AND (d.consciente = 0 OR d.consciente IS NULL)")
        elif situacao in ("Reconhecida", "Em investigação"):
            where_extra.append("AND d.consciente = 1")
        elif situacao == "Resolvida":
            where_extra.append("AND d.consciente = 2")

        if id_maquina:
            where_extra.append("AND m.id = %s")
            params.append(id_maquina)

        cursor.execute(
            f"""
            SELECT
                d.id AS idOcorrencia,
                m.id AS idMaquina,
                m.nome AS servidor,
                CASE
                    WHEN d.situacao = 'Crítico' THEN 'P1'
                    WHEN d.situacao = 'Alerta' THEN 'P2'
                    WHEN d.situacao IN ('Atenção', 'Normal') THEN 'P3'
                    ELSE 'P4'
                END AS prioridade,
                COALESCE(NULLIF(d.descricao, ''), CONCAT(cc.tipo, ' em ', d.situacao)) AS descricao,
                CASE
                    WHEN d.consciente = 2 THEN 'Resolvida'
                    WHEN d.consciente = 1 THEN 'Em investigação'
                    ELSE 'Pendente'
                END AS situacao,
                l.dt_hr_leitura AS aberta,
                d.situacao AS gravidade,
                cc.tipo AS tipoComponente
            FROM discretizada d
            INNER JOIN leitura l ON d.fk_leitura = l.id
            INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
            INNER JOIN componentes c ON cm.fk_componentes = c.id
            INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
            INNER JOIN maquina m ON cm.fk_maquina = m.id
            WHERE m.fk_empresa = %s
              AND d.situacao IN ('Crítico', 'Alerta')
              AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
              {' '.join(where_extra)}
            ORDER BY
                FIELD(d.situacao, 'Crítico', 'Alerta', 'Atenção', 'Normal'),
                COALESCE(d.consciente, 0) ASC,
                l.dt_hr_leitura DESC
            LIMIT 25;
            """,
            tuple(params),
        )
        ocorrencias = cursor.fetchall()

        # 4. Detalhe do servidor/ocorrência selecionada (ou a primeira da lista)
        alvo_id = id_ocorrencia or (ocorrencias[0]["idOcorrencia"] if ocorrencias else None)
        detalhe = None
        historico = []

        if alvo_id:
            cursor.execute(
                """
                SELECT
                    d.id AS idOcorrencia,
                    m.id AS idMaquina,
                    m.nome AS servidor,
                    CASE
                        WHEN d.situacao = 'Crítico' THEN 'P1'
                        WHEN d.situacao = 'Alerta' THEN 'P2'
                        WHEN d.situacao IN ('Atenção', 'Normal') THEN 'P3'
                        ELSE 'P4'
                    END AS prioridade,
                    COALESCE(NULLIF(d.descricao, ''), CONCAT(cc.tipo, ' em ', d.situacao)) AS descricao,
                    CASE
                        WHEN d.consciente = 2 THEN 'Resolvida'
                        WHEN d.consciente = 1 THEN 'Em investigação'
                        ELSE 'Pendente'
                    END AS situacao,
                    l.dt_hr_leitura AS aberta,
                    d.situacao AS gravidade,
                    cc.tipo AS tipoComponente,
                    (
                        SELECT l2.valor
                        FROM leitura l2
                        INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                        INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                        INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                        WHERE cm2.fk_maquina = m.id AND cc2.tipo = 'CPU' AND cc2.unidade_medida = '%'
                        ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                        LIMIT 1
                    ) AS cpu,
                    (
                        SELECT l2.valor
                        FROM leitura l2
                        INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                        INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                        INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                        WHERE cm2.fk_maquina = m.id AND cc2.tipo = 'RAM' AND cc2.unidade_medida = '%'
                        ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                        LIMIT 1
                    ) AS ram,
                    (
                        SELECT l2.valor
                        FROM leitura l2
                        INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                        INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                        INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                        WHERE cm2.fk_maquina = m.id AND cc2.tipo = 'Rede' AND cc2.unidade_medida = 'pacotes'
                        ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                        LIMIT 1
                    ) AS pacotes,
                    (
                        SELECT l2.valor
                        FROM leitura l2
                        INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                        INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                        INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                        WHERE cm2.fk_maquina = m.id AND cc2.tipo = 'Rede' AND cc2.unidade_medida = 'ms'
                        ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                        LIMIT 1
                    ) AS latencia
                FROM discretizada d
                INNER JOIN leitura l ON d.fk_leitura = l.id
                INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
                INNER JOIN componentes c ON cm.fk_componentes = c.id
                INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
                INNER JOIN maquina m ON cm.fk_maquina = m.id
                WHERE m.fk_empresa = %s
                  AND d.id = %s
                LIMIT 1;
                """,
                (id_empresa, alvo_id),
            )
            detalhe = cursor.fetchone()

        if detalhe:
            cursor.execute(
                """
                SELECT
                    l.dt_hr_leitura AS dt_hr,
                    CASE
                        WHEN d.situacao = 'Crítico' THEN 'P1'
                        WHEN d.situacao = 'Alerta' THEN 'P2'
                        ELSE 'P3'
                    END AS prioridade,
                    COALESCE(
                        NULLIF(d.descricao, ''),
                        CONCAT(cc.tipo, ' em ', d.situacao, ' (', l.valor, ' ', cc.unidade_medida, ')')
                    ) AS descricao
                FROM discretizada d
                INNER JOIN leitura l ON d.fk_leitura = l.id
                INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
                INNER JOIN componentes c ON cm.fk_componentes = c.id
                INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
                INNER JOIN maquina m ON cm.fk_maquina = m.id
                WHERE m.fk_empresa = %s
                  AND m.id = %s
                  AND d.situacao IN ('Crítico', 'Alerta')
                  AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
                ORDER BY l.dt_hr_leitura DESC
                LIMIT 15;
                """,
                (id_empresa, detalhe["idMaquina"]),
            )
            historico = cursor.fetchall()

        return {
            "resumo": resumo,
            "servidores": servidores,
            "ocorrencias": ocorrencias,
            "detalhe": detalhe,
            "historico": historico,
        }
    finally:
        cursor.close()
        conn.close()


# ===================== PDF =====================
class RelatorioOcorrenciasPDF(FPDF):
    def __init__(self, agora, subtitulo):
        super().__init__()
        self.agora = agora
        self.subtitulo = subtitulo

    def header(self):
        self.set_fill_color(*AZUL_ESCURO)
        self.rect(0, 0, 210, 26, "F")
        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", 14)
        self.set_xy(14, 6)
        self.cell(0, 7, limpar("PeakStack - Relatório da Central de Ocorrências"), new_x="LMARGIN", new_y="NEXT")
        self.set_font("Helvetica", "", 8.5)
        self.set_text_color(190, 205, 230)
        self.set_x(14)
        self.cell(0, 5, limpar(self.subtitulo), new_x="LMARGIN", new_y="NEXT")
        self.set_y(32)

    def footer(self):
        self.set_y(-13)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(130, 140, 155)
        self.cell(
            0,
            8,
            limpar(f"PeakStack  |  Emitido em {self.agora:%d/%m/%Y %H:%M}  |  Pág. {self.page_no()}"),
            align="C",
        )

    def titulo_secao(self, texto):
        if self.get_y() > 260:
            self.add_page()
        self.set_font("Helvetica", "B", 10.5)
        self.set_text_color(*AZUL_ESCURO)
        self.set_x(14)
        self.cell(0, 7, limpar(texto), new_x="LMARGIN", new_y="NEXT")


def desenhar_kpis(pdf, resumo):
    cards = [
        ("Ocorrências abertas", int(resumo.get("abertas") or 0), AZUL_ESCURO),
        ("Críticas (P1)", int(resumo.get("criticas") or 0), VERMELHO),
        ("Em investigação", int(resumo.get("investigacao") or 0), LARANJA),
        ("Resolvidas", int(resumo.get("resolvidas") or 0), VERDE),
    ]
    x, y, largura, altura = 14, pdf.get_y(), 43, 18
    for rotulo, valor, cor in cards:
        pdf.set_fill_color(*FUNDO_SUAVE)
        pdf.set_draw_color(*BORDA)
        pdf.rect(x, y, largura, altura, "DF")
        pdf.set_fill_color(*cor)
        pdf.rect(x, y, 1.6, altura, "F")
        pdf.set_xy(x + 4.5, y + 2.5)
        pdf.set_font("Helvetica", "", 7.5)
        pdf.set_text_color(*TEXTO_SUAVE)
        pdf.cell(largura - 6, 4, limpar(rotulo))
        pdf.set_xy(x + 4.5, y + 7.5)
        pdf.set_font("Helvetica", "B", 14)
        pdf.set_text_color(*cor)
        pdf.cell(largura - 6, 8, str(valor))
        x += largura + 3
    pdf.set_y(y + altura + 7)


def desenhar_detalhe_servidor(pdf, detalhe, historico):
    pdf.titulo_secao(f"Servidor em destaque: {detalhe['servidor']} ({detalhe['prioridade']} - {detalhe['situacao']})")

    # Faixa de métricas (CPU, RAM, Pacotes perdidos, Latência)
    metricas = [
        ("CPU", fmt_metrica(detalhe.get("cpu"), "%")),
        ("RAM", fmt_metrica(detalhe.get("ram"), "%")),
        ("Pacotes perdidos", fmt_metrica(detalhe.get("pacotes"))),
        ("Latência", fmt_metrica(detalhe.get("latencia"), " ms")),
    ]
    x, y, largura, altura = 14, pdf.get_y() + 1, 43, 15
    for rotulo, valor in metricas:
        pdf.set_fill_color(*FUNDO_SUAVE)
        pdf.set_draw_color(*BORDA)
        pdf.rect(x, y, largura, altura, "DF")
        pdf.set_xy(x + 4, y + 2)
        pdf.set_font("Helvetica", "", 7.5)
        pdf.set_text_color(*TEXTO_SUAVE)
        pdf.cell(largura - 6, 3.5, limpar(rotulo))
        pdf.set_xy(x + 4, y + 6.5)
        pdf.set_font("Helvetica", "B", 11)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.cell(largura - 6, 6, limpar(valor))
        x += largura + 3
    pdf.set_y(y + altura + 5)

    # Justificativa, Causas e Recomendações
    sugestoes = gerar_sugestoes(detalhe.get("tipoComponente"))

    def bloco_texto(titulo, linhas_texto):
        if pdf.get_y() > 265:
            pdf.add_page()
        pdf.set_x(14)
        pdf.set_font("Helvetica", "B", 9)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.cell(0, 5, limpar(titulo), new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(*TEXTO)
        for linha in linhas_texto:
            pdf.set_x(16)
            pdf.multi_cell(178, 4.5, limpar(linha), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1.5)

    bloco_texto(
        "Justificativa do alerta",
        [f"{detalhe.get('descricao') or 'Sem justificativa cadastrada.'} (Aberta em {fmt_data(detalhe.get('aberta'))})"],
    )
    bloco_texto("Possíveis causas", [f"- {c}" for c in sugestoes["causas"]])
    bloco_texto("Recomendações técnicas", [f"- {r}" for r in sugestoes["recomendacoes"]])

    # Histórico das últimas 24h do servidor
    if historico:
        linhas_hist = [
            f"- [{ev['prioridade']}] {fmt_data(ev['dt_hr'])} - {ev['descricao']}"
            for ev in historico
        ]
    else:
        linhas_hist = ["Sem eventos registrados nas últimas 24 h para este servidor."]
    bloco_texto("Histórico do servidor (últimas 24 h)", linhas_hist)
    pdf.ln(2)


def desenhar_tabela_servidores(pdf, servidores):
    if not servidores:
        return
    pdf.titulo_secao("Resumo por servidor (últimas 24 h)")
    colunas = [
        ("Servidor", 62, "L"),
        ("Abertas", 24, "C"),
        ("Críticas P1", 24, "C"),
        ("Alertas P2", 24, "C"),
        ("Investigação", 24, "C"),
        ("Resolvidas", 24, "C"),
    ]

    def cabecalho():
        pdf.set_fill_color(230, 236, 245)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.set_font("Helvetica", "B", 8)
        pdf.set_x(14)
        for titulo, largura, alinhamento in colunas:
            pdf.cell(largura, 7.5, limpar(titulo), border=1, align=alinhamento, fill=True)
        pdf.ln()

    cabecalho()
    for s in servidores:
        if pdf.get_y() > 272:
            pdf.add_page()
            cabecalho()
        pdf.set_x(14)
        pdf.set_font("Helvetica", "", 8)
        pdf.set_text_color(*TEXTO)
        pdf.cell(62, 7, limpar(" " + str(s["servidor"])[:32]), border=1)
        pdf.cell(24, 7, str(int(s["abertas"] or 0)), border=1, align="C")
        pdf.set_text_color(*VERMELHO if int(s["p1"] or 0) > 0 else TEXTO)
        pdf.set_font("Helvetica", "B" if int(s["p1"] or 0) > 0 else "", 8)
        pdf.cell(24, 7, str(int(s["p1"] or 0)), border=1, align="C")
        pdf.set_text_color(*TEXTO)
        pdf.set_font("Helvetica", "", 8)
        pdf.cell(24, 7, str(int(s["p2"] or 0)), border=1, align="C")
        pdf.cell(24, 7, str(int(s["investigacao"] or 0)), border=1, align="C")
        pdf.cell(24, 7, str(int(s["resolvidas"] or 0)), border=1, align="C")
        pdf.ln()
    pdf.ln(5)


def desenhar_tabela_ocorrencias(pdf, ocorrencias):
    pdf.titulo_secao("Ocorrências ordenadas por prioridade real (top 25)")
    if not ocorrencias:
        pdf.set_x(14)
        pdf.set_font("Helvetica", "I", 8.5)
        pdf.set_text_color(*TEXTO_SUAVE)
        pdf.cell(0, 6, limpar("Nenhuma ocorrência encontrada para os filtros aplicados."), new_x="LMARGIN", new_y="NEXT")
        return

    colunas = [
        ("Prior.", 14, "C"),
        ("Servidor", 34, "L"),
        ("Ocorrência", 78, "L"),
        ("Situação", 26, "C"),
        ("Aberta", 30, "C"),
    ]

    def cabecalho():
        pdf.set_fill_color(230, 236, 245)
        pdf.set_text_color(*AZUL_ESCURO)
        pdf.set_font("Helvetica", "B", 8)
        pdf.set_x(14)
        for titulo, largura, alinhamento in colunas:
            pdf.cell(largura, 7.5, limpar(titulo), border=1, align=alinhamento, fill=True)
        pdf.ln()

    cabecalho()
    for oc in ocorrencias:
        if pdf.get_y() > 272:
            pdf.add_page()
            cabecalho()
        prio = oc["prioridade"] or "P4"
        desc = str(oc["descricao"] or "Sem descrição")
        if len(desc) > 52:
            desc = desc[:49] + "..."
        aberta = oc["aberta"].strftime("%d/%m %H:%M:%S") if isinstance(oc["aberta"], datetime) else str(oc["aberta"])[:16]

        pdf.set_x(14)
        pdf.set_font("Helvetica", "B", 8)
        pdf.set_text_color(*COR_PRIORIDADE.get(prio, AZUL))
        pdf.cell(14, 7, limpar(prio), border=1, align="C")
        pdf.set_font("Helvetica", "", 7.8)
        pdf.set_text_color(*TEXTO)
        pdf.cell(34, 7, limpar(" " + str(oc["servidor"])[:18]), border=1)
        pdf.cell(78, 7, limpar(" " + desc), border=1)
        pdf.cell(26, 7, limpar(oc["situacao"]), border=1, align="C")
        pdf.cell(30, 7, limpar(aberta), border=1, align="C")
        pdf.ln()


def gerar_pdf(dados, id_empresa, agora, prioridade, situacao):
    subtitulo = f"Emitido em {agora:%d/%m/%Y %H:%M}  |  Janela: últimas 24 h  |  Filtros: Prioridade={prioridade}, Situação={situacao}"
    pdf = RelatorioOcorrenciasPDF(agora, subtitulo)
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()

    pdf.titulo_secao("Resumo das ocorrências")
    desenhar_kpis(pdf, dados["resumo"])

    if dados["detalhe"]:
        desenhar_detalhe_servidor(pdf, dados["detalhe"], dados["historico"])

    desenhar_tabela_servidores(pdf, dados["servidores"])
    desenhar_tabela_ocorrencias(pdf, dados["ocorrencias"])

    nome = f"relatorio_ocorrencias_emp{id_empresa}_{agora:%Y-%m-%d_%H%M%S}.pdf"
    caminho = os.path.join(os.path.dirname(os.path.abspath(__file__)), nome)
    pdf.output(caminho)
    return caminho


# ===================== SLACK =====================
def montar_mensagem(dados, agora):
    r = dados["resumo"]
    linhas = [
        f":rotating_light: *Relatório da Central de Ocorrências* — {agora:%d/%m/%Y %H:%M}",
        f":red_circle: *{int(r.get('criticas') or 0)}* crítica(s) (P1)   "
        f":warning: *{int(r.get('abertas') or 0)}* aberta(s)   "
        f":mag: *{int(r.get('investigacao') or 0)}* em investigação   "
        f":white_check_mark: *{int(r.get('resolvidas') or 0)}* resolvida(s)",
    ]

    if dados["detalhe"]:
        d = dados["detalhe"]
        linhas.append(
            f"*Servidor em destaque:* `{d['servidor']}` ({d['prioridade']} · {d['situacao']}) — "
            f"CPU {fmt_metrica(d.get('cpu'), '%')} | RAM {fmt_metrica(d.get('ram'), '%')} | "
            f"Pacotes {fmt_metrica(d.get('pacotes'))} | Latência {fmt_metrica(d.get('latencia'), ' ms')}"
        )
        linhas.append(f"*Alerta:* {d.get('descricao') or 'Sem descrição'}")

    linhas.append("_O PDF completo com histórico (24 h), recomendações e ocorrências por servidor está anexado abaixo._")
    return "\n".join(linhas)


def buscar_canal_empresa(id_empresa):
    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            "SELECT canal FROM slack WHERE fk_empresa = %s AND canal IS NOT NULL LIMIT 1",
            (id_empresa,),
        )
        linha = cursor.fetchone()
        if not linha:
            cursor.execute("SELECT canal FROM slack WHERE canal IS NOT NULL ORDER BY id DESC LIMIT 1")
            linha = cursor.fetchone()
        cursor.close()
        conn.close()
        if linha and linha["canal"]:
            return linha["canal"]
    except mysql.connector.Error as erro:
        print(f"Aviso: não foi possível ler a tabela slack ({erro}). Usando canal padrão.")
    return SLACK_CANAL_PADRAO


def enviar_slack(caminho_pdf, mensagem, id_empresa, agora):
    from slack_sdk import WebClient

    if not SLACK_TOKEN:
        raise RuntimeError("SLACK_BOT_TOKEN não configurado no ambiente/Python/.env.")

    client = WebClient(token=SLACK_TOKEN)
    canal = os.getenv("SLACK_CHANNEL_OCORRENCIAS") or buscar_canal_empresa(id_empresa)
    titulo = f"Central de Ocorrências - {agora:%d/%m/%Y %H:%M}"

    if not canal.startswith("#"):
        resposta = client.files_upload_v2(
            channel=canal,
            file=caminho_pdf,
            filename=os.path.basename(caminho_pdf),
            title=titulo,
            initial_comment=mensagem,
        )
    else:
        msg = client.chat_postMessage(channel=canal, text=mensagem)
        resposta = client.files_upload_v2(
            channel=msg["channel"],
            file=caminho_pdf,
            filename=os.path.basename(caminho_pdf),
            title=titulo,
        )
    print(f"PDF enviado no Slack. file_id={resposta['file']['id']}")


def main():
    parser = argparse.ArgumentParser(description="Relatório da Central de Ocorrências (PeakStack)")
    parser.add_argument("--empresa", type=int, default=int(os.getenv("ID_EMPRESA", 1)))
    parser.add_argument("--ocorrencia", type=int, default=None)
    parser.add_argument("--maquina", type=int, default=None)
    parser.add_argument("--prioridade", type=str, default="Todas")
    parser.add_argument("--situacao", type=str, default="Todas")
    parser.add_argument("--sem-slack", action="store_true", help="só gera o PDF, não envia")
    args = parser.parse_args()

    agora = agora_local()
    dados = coletar_dados(
        args.empresa,
        id_ocorrencia=args.ocorrencia,
        id_maquina=args.maquina,
        prioridade=args.prioridade,
        situacao=args.situacao,
    )

    if not dados["servidores"] and not dados["ocorrencias"]:
        print("Nenhum servidor ou ocorrência encontrado para esta empresa.")
        sys.exit(2)

    caminho_pdf = gerar_pdf(dados, args.empresa, agora, args.prioridade, args.situacao)

    if args.sem_slack:
        print(f"PDF gerado em {caminho_pdf}")
        return

    try:
        enviar_slack(caminho_pdf, montar_mensagem(dados, agora), args.empresa, agora)
    finally:
        if os.path.exists(caminho_pdf):
            os.remove(caminho_pdf)


if __name__ == "__main__":
    main()
