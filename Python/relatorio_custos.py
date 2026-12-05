import json
import sys
from datetime import date, datetime, timedelta
from decimal import Decimal

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


def moeda(valor):
    if valor is None:
        return "Indisponível"
    inteiro, decimais = f"{Decimal(str(valor)):,.6f}".split(".")
    return f"US$ {inteiro.replace(',', '.')},{decimais.rstrip('0').ljust(2, '0')}"


def duracao(segundos):
    segundos = segundos or 0
    if 0 < segundos < 1:
        return "menos de 1 s"
    if segundos < 60:
        return f"{int(segundos)} s"
    horas, minutos = divmod(int(segundos) // 60, 60)
    dias, horas = divmod(horas, 24)
    return f"{dias} {'dia' if dias == 1 else 'dias'} e {horas} h" if dias else f"{horas} h e {minutos} min"


def decimal_br(valor):
    return f"{valor:.1f}".rstrip("0").rstrip(".").replace(".", ",")


def horario_utc(valor):
    if not valor:
        return "Indisponível"
    data = datetime.fromisoformat(valor.replace("Z", "+00:00"))
    return f"{data:%d/%m/%Y às %H:%M} UTC"


def grafico_diario(pdf, diario, previsao, hoje):
    primeiro_dia = (hoje - timedelta(days=30)).isoformat()
    data_atual = hoje.isoformat()
    historico, parcial = {}, {}
    for item in diario:
        if item.get("total") is None or not primeiro_dia <= item["dia"] <= data_atual:
            continue
        serie = historico if item["dia"] < data_atual and item.get("apto_previsao") else parcial
        serie[date.fromisoformat(item["dia"])] = float(item["total"])
    futuro = {date.fromisoformat(item["dia"]): float(item["valor"]) for item in previsao}
    datas = sorted(historico.keys() | parcial.keys() | futuro.keys())
    if not datas:
        texto(365, "Sem valores diários disponíveis para montar o gráfico.")
        return

    inicio, fim = datas[0], datas[-1]
    intervalo = max(1, (fim - inicio).days)
    limite = max(*historico.values(), *parcial.values(), *futuro.values(), 0) or 1
    esquerda, largura, base, altura = 122, 416, 285, 99

    for proporcao in (0, 0.5, 1):
        y = base + altura * proporcao
        pdf.setStrokeColor(HexColor("#e2e8f0"))
        pdf.line(esquerda, y, esquerda + largura, y)
        pdf.setFont("Helvetica", 8)
        pdf.setFillColor(HexColor("#475569"))
        pdf.drawRightString(esquerda - 8, y - 3, moeda(limite * proporcao))
    for deslocamento in sorted({0, intervalo // 2, (fim - inicio).days}):
        dia = inicio + timedelta(days=deslocamento)
        pdf.drawCentredString(esquerda + largura * deslocamento / intervalo, base - 14, f"{dia:%d/%m}")

    for serie, cor, legenda, x_legenda, tracejado in (
        (historico, "#2459bd", "Dias válidos para previsão", 48, False),
        (parcial, "#7c3aed", "Dias com custo parcial", 220, False),
        (futuro, "#9a5b0a", "Previsão", 380, True),
    ):
        if not serie:
            continue
        pdf.setStrokeColor(HexColor(cor))
        pdf.setFillColor(HexColor(cor))
        pdf.setLineWidth(1.4)
        if tracejado:
            pdf.setDash(4, 3)
        if serie is parcial:
            pdf.circle(x_legenda + 8, 403, 2.5, stroke=0, fill=1)
        else:
            pdf.line(x_legenda, 403, x_legenda + 16, 403)
        pdf.setFont("Helvetica", 9)
        pdf.drawString(x_legenda + 21, 400, legenda)
        dia_anterior = None
        for dia, valor in sorted(serie.items()):
            x = esquerda + largura * (dia - inicio).days / intervalo
            y = base + altura * valor / limite
            if serie is not parcial and dia_anterior is not None and (dia - dia_anterior).days == 1:
                pdf.line(x_anterior, y_anterior, x, y)
            pdf.circle(x, y, 2.5 if serie is parcial else 1.6, stroke=0, fill=1)
            dia_anterior, x_anterior, y_anterior = dia, x, y
        pdf.setDash()


def texto(y, valor, tamanho=10, negrito=False):
    pdf.setFillColor(HexColor("#172b4d"))
    pdf.setFont("Helvetica-Bold" if negrito else "Helvetica", tamanho)
    pdf.drawString(48, y, valor)


painel = json.load(sys.stdin.buffer)
custos = painel["custos"]
pdf = canvas.Canvas(sys.stdout.buffer, pagesize=A4)
pdf.setTitle("PeakStack - Relatório de custos AWS")
texto(795, "Relatório de custos AWS", 22, True)
texto(774, f"PeakStack  |  Mês de referência: {custos['mes']} (UTC)")
texto(758, f"Último intervalo processado até: {horario_utc(custos.get('acompanhado_ate'))}")
if custos.get("estado") in ("indisponivel", "aguardando_tarifas"):
    texto(742, "Atualização pausada. Valores exibidos até o último intervalo processado.")

texto(714, "Resumo do período", 13, True)
total = custos.get("total")
tempo = duracao(custos.get("segundos_ec2")) if total is not None else "Indisponível"
texto(694, f"Custo acumulado parcial: {moeda(total)}")
texto(678, f"Tempo observado de execução: {tempo}")
cobertos = custos.get("segundos_cobertos") or 0
lacunas = custos.get("segundos_nao_cobertos") or 0
trechos_sem_estimativa = custos.get("trechos_sem_estimativa") or 0
if cobertos + lacunas:
    cobertura = decimal_br(100 * cobertos / (cobertos + lacunas))
    cobertura = "mais de 99,9%" if lacunas and cobertura == "100" else f"{cobertura}%"
    texto(662, f"Cobertura dos intervalos registrados: {cobertura}")
    if not lacunas and not trechos_sem_estimativa:
        texto(646, "Nenhuma lacuna identificada nos intervalos registrados do mês.")
    else:
        texto(646, f"Tempo sem estimativa: {duracao(lacunas)}  |  Trechos sem estimativa: {trechos_sem_estimativa}")
else:
    texto(662, "Cobertura dos intervalos registrados: indisponível.")

texto(618, "Custos por serviço", 13, True)
componentes = {item["servico"]: item["valor"] for item in custos.get("componentes", [])}
maior_custo = max((float(valor) for valor in componentes.values() if valor is not None), default=0)
for linha, servico in enumerate(("EC2", "EBS", "Rede")):
    posicao = 596 - linha * 19
    valor = componentes.get(servico)
    texto(posicao, servico)
    pdf.drawRightString(547, posicao, moeda(valor))
    if valor is not None and maior_custo > 0:
        pdf.setFillColor(HexColor("#3977d4"))
        pdf.rect(118, posicao - 1, 270 * float(valor) / maior_custo, 7, stroke=0, fill=1)

previsao = custos.get("previsao") or {}
texto(526, "Previsão para o próximo mês", 13, True)
if previsao.get("estado") == "disponivel":
    texto(505, f"Total previsto para {previsao['mes']}: {moeda(previsao['total'])}  |  Tendência: {previsao['tendencia']}")
    if previsao.get("comparacao"):
        texto(474, previsao["comparacao"], 9)
else:
    texto(505, "Previsão indisponível: histórico insuficiente.")
texto(489, f"Dias válidos no histórico: {previsao.get('dias_validos', 0)} (mínimo de 1)")

texto(430, "Histórico diário e projeção (USD)", 13, True)
texto(416, "Últimos 30 dias encerrados e dia atual (UTC). Custos parciais aparecem como pontos.", 9)
hoje = datetime.fromisoformat(painel["atualizado_em"].replace("Z", "+00:00")).date()
grafico_diario(pdf, custos.get("diario", []), previsao.get("serie", []), hoje)

texto(239, "Infraestrutura monitorada", 13, True)
identidade = painel.get("identidade") or {}
texto(217, f"Instância EC2: {identidade.get('tipo', 'Indisponível')}  |  Região: {identidade.get('regiao', 'Indisponível')}")
volumes = (painel.get("inventario") or {}).get("volumes_ebs")
if volumes is None:
    texto(201, "Capacidade EBS provisionada: indisponível.")
else:
    capacidade = sum(volume["capacidade_gib"] for volume in volumes)
    estado = " (inventário antigo)" if painel.get("estado_inventario") == "desatualizado" else ""
    texto(201, f"Capacidade EBS provisionada: {capacidade} GiB em {len(volumes)} volume(s){estado}")
metricas = painel.get("metricas") or {}
leituras = []
for nome in ("CPU", "RAM", "Disco"):
    leitura = metricas.get(nome.lower())
    valor = decimal_br(leitura["valor"]) + "%" if leitura else "indisponível"
    if leitura and leitura.get("desatualizada"):
        valor += " (antiga)"
    leituras.append(f"{nome}: {valor}")
texto(185, "  |  ".join(leituras))
texto(169, "CPU, RAM e disco são leituras pontuais de utilização.", 9)
texto(153, f"Última captura da EC2: {horario_utc(painel.get('capturado_em'))}", 9)
texto(139, f"Consulta das tarifas: {horario_utc(custos.get('tarifas_consultadas_em'))}", 9)

texto(112, "Como interpretar os valores", 11, True)
texto(96, "Estimativas dos intervalos observados, sem desconto de créditos AWS.", 9)
texto(83, "Lacunas de coleta não representam custo zero. Rede considera a transferência de saída estimada.", 9)
if previsao.get("metodo") == "custo_diario_constante":
    texto(70, "A projeção repete o custo de um dia válido ao longo do próximo mês.", 9)
else:
    texto(70, "A regressão linear usa dois ou mais dias válidos e cobre o próximo mês completo.", 9)
texto(46, f"Gerado em {horario_utc(painel['atualizado_em'])}", 9)
pdf.showPage()
pdf.save()
