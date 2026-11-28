import json
import sys
from datetime import datetime
from decimal import Decimal

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


def moeda(valor):
    if valor is None:
        return "Indisponível"
    inteiro, decimais = f"{Decimal(str(valor)):,.6f}".split(".")
    return f"US$ {inteiro.replace(',', '.')},{decimais.rstrip('0').ljust(2, '0')}"


custos = json.load(sys.stdin.buffer)
pdf = canvas.Canvas(sys.stdout.buffer, pagesize=A4)
pdf.setTitle("PeakStack - Relatório de custos AWS")
pdf.setFillColor(HexColor("#172b4d"))
pdf.setFont("Helvetica-Bold", 22)
pdf.drawString(48, 781, "Relatório de custos AWS")
pdf.setFont("Helvetica", 11)
pdf.drawString(48, 756, f"PeakStack  |  Mês de referência: {custos['mes']} (UTC)")

ultimo_intervalo = custos.get("acompanhado_ate")
if ultimo_intervalo:
    data = datetime.fromisoformat(ultimo_intervalo.replace("Z", "+00:00"))
    pdf.drawString(48, 735, f"Custos observados até {data:%d/%m/%Y às %H:%M} UTC")
else:
    pdf.drawString(48, 735, "Nenhum intervalo de custo processado.")

pdf.setFont("Helvetica-Bold", 14)
pdf.drawString(48, 686, "Resumo do período")
pdf.setFont("Helvetica", 11)
pdf.drawString(48, 660, f"Custo acumulado parcial: {moeda(custos.get('total'))}")
horas = int(custos.get("segundos_ec2") or 0) // 3600
dias, horas_restantes = divmod(horas, 24)
tempo = f"{dias} {'dia' if dias == 1 else 'dias'} e {horas_restantes} h"
if custos.get("total") is None:
    tempo = "Indisponível"
pdf.drawString(48, 638, f"Tempo observado de execução: {tempo}")

pdf.setFont("Helvetica-Bold", 14)
pdf.drawString(48, 590, "Custos por serviço")
pdf.setFont("Helvetica", 11)
componentes = {item["servico"]: item["valor"] for item in custos.get("componentes", [])}
pdf.setStrokeColor(HexColor("#e2e8f0"))
for linha, servico in enumerate(("EC2", "EBS", "Rede")):
    posicao = 562 - linha * 26
    pdf.drawString(48, posicao, servico)
    pdf.drawRightString(547, posicao, moeda(componentes.get(servico)))
    pdf.line(48, posicao - 9, 547, posicao - 9)

previsao = custos.get("previsao") or {}
pdf.setFont("Helvetica-Bold", 14)
pdf.drawString(48, 453, "Previsão para o próximo mês")
pdf.setFont("Helvetica", 11)
if previsao.get("estado") == "disponivel":
    pdf.drawString(48, 427, f"Total previsto para {previsao['mes']}: {moeda(previsao['total'])}")
    pdf.drawString(48, 405, f"Tendência: {previsao['tendencia']}")
else:
    pdf.drawString(48, 427, "Previsão indisponível.")
pdf.drawString(48, 383, f"Dias válidos no histórico: {previsao.get('dias_validos', 0)} (mínimo de 7)")

pdf.setFillColor(HexColor("#475569"))
pdf.setFont("Helvetica", 10)
if custos.get("estado") == "indisponivel":
    pdf.drawString(48, 329, "Atualização indisponível. O relatório exibe os últimos dados salvos.")
pdf.drawString(48, 306, "Estimativas em dólar dos intervalos observados, sem desconto de créditos AWS.")
pdf.drawString(48, 290, "Períodos sem coleta não representam custo zero.")
pdf.showPage()
pdf.save()
