var idEmpresa = sessionStorage.FKEMPRESA_USUARIO;

var COR_INTERNO = "#3f6df6";
var COR_EXTERNO = "#f59e0b";
var CORES_ESTADOS = ["#3b82f6", "#94a3b8", "#f59e0b", "#ef4444", "#cbd5e1"];
var LIMITE_SYN_ALERTA = 20;
var LIMITE_SYN_CRITICO = 50;
var carregando = false;

var ctxConexoes = document.getElementById("graficoConexoes").getContext("2d");
var gradiente = ctxConexoes.createLinearGradient(0, 0, 600, 0);
gradiente.addColorStop(0, "rgba(59, 130, 246, 0.4)");
gradiente.addColorStop(1, "rgba(168, 85, 247, 0.4)");

var grafConexoes = new Chart(ctxConexoes, {
    type: "line",
    data: {
        labels: [],
        datasets: [
            {
                label: "Conexões ativas", data: [], borderColor: "#16cf23",
                tension: 0.4, borderWidth: 2, pointRadius: 0,
                spanGaps: true, yAxisID: "y"
            },
            {
                label: "Novas conexões por minuto", data: [], borderColor: "#003dd7",
                fill: false, tension: 0.4, borderWidth: 2, pointRadius: 0, spanGaps: true, yAxisID: "y1"
            },
            {
                label: "Limite de anomalia", data: [], borderColor: "#c80000",
                fill: false, tension: 0, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, spanGaps: true, yAxisID: "y"
            }
        ]
    },
    options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        scales: {
            y: {
                beginAtZero: true, position: "left",
                title: { display: true, text: "Conexões", font: { family: "Inter", size: 12 } },
                ticks: { precision: 0, font: { family: "Inter", size: 11 } }, grid: { color: "#f3f4f6" }
            },
            y1: {
                beginAtZero: true, position: "right",
                title: { display: true, text: "Novas por minuto", font: { family: "Inter", size: 12 } },
                ticks: { precision: 0, font: { family: "Inter", size: 11 } }, grid: { drawOnChartArea: false }
            },
            x: { grid: { display: false }, ticks: { maxTicksLimit: 12, font: { family: "Inter", size: 11 } } }
        },
        plugins: { legend: { display: true, position: "top", labels: { font: { family: "Inter", size: 12 }, boxWidth: 12 } } }
    }
});

var grafEstados = new Chart(document.getElementById("graficoEstados").getContext("2d"), {
    type: "doughnut",
    data: {
        labels: ["ESTABLISHED", "TIME_WAIT", "CLOSE_WAIT", "SYN_RECV", "Outras"],
        datasets: [{
            data: [0, 0, 0, 0, 0],
            backgroundColor: CORES_ESTADOS,
            borderWidth: 0,
            hoverOffset: 4
        }]
    },
    options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "70%",
        layout: {
            padding: { right: 100 },
            padding: { left: 50}
        },
        plugins: {
            legend: {
                display: true,
                position: "right",
                align: "center",
                labels: {
                    usePointStyle: true,
                    pointStyle: "circle",
                    boxWidth: 5,
                    boxHeight: 5,
                    padding: 8,
                    color: "#52617d",
                    font: { family: "Inter", size: 10 }
                }
            }
        }
    }
});

var grafTrafego = new Chart(document.getElementById("graficoIps"), {
    type: "bar",
    data: {
        labels: [],
        datasets: [
            { label: "Download (Mbps)", data: [], backgroundColor: COR_INTERNO, borderRadius: 4, borderSkipped: false, barThickness: 10 },
            { label: "Upload (Mbps)", data: [], backgroundColor: COR_EXTERNO, borderRadius: 4, borderSkipped: false, barThickness: 10 }
        ]
    },
    options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { left: 10, right: 20 } },
        scales: {
            x: {
                beginAtZero: true,
                ticks: { font: { family: "Inter", size: 10 }, color: "#91a0bb" },
                grid: { color: "#f0f2f7" }, border: { display: false }
            },
            y: {
                afterFit: function (scale) { scale.width = 110; },
                ticks: { padding: 8, font: { family: "Inter", size: 10 }, color: "#52617d" },
                grid: { display: false }, border: { display: false }
            }
        },
        plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: function (c) { return " " + c.dataset.label + ": " + c.raw + " Mbps"; } } }
        }
    }
});

function escapar(texto) {
    return String(texto == null ? "" : texto)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function escrever(id, texto) {
    var elemento = document.getElementById(id);
    if (elemento) elemento.textContent = texto;
}

function numero(v) {
    return v == null ? "--" : Number(v).toLocaleString("pt-BR");
}

function textoVariacao(v) {
    if (v == null) return "Sem histórico para comparar";
    if (v > 0) return "+" + v + "% acima do normal";
    if (v < 0) return Math.abs(v) + "% abaixo do normal";
    return "Dentro do normal";
}

function textoSyn(v) {
    if (v == null) return "";
    if (v >= LIMITE_SYN_CRITICO) return "Possível SYN flood";
    if (v >= LIMITE_SYN_ALERTA) return "Acima do normal";
    return "Dentro do normal";
}

function classeSyn(v) {
    if (v == null) return "";
    return v >= LIMITE_SYN_CRITICO ? 'class="valor vermelho_texto"' : v >= LIMITE_SYN_ALERTA ? 'class="valor amarelo_texto"' : "";
}

function desenharRanking(servidores) {
    var posicao = { "Crítico": "vermelho", Alerta: "laranja", Normal: "cinza" };
    var classeStatus = { "Crítico": "offline", Alerta: "alerta", Normal: "online" };
    var rotulo = { "Crítico": "Crítico", Alerta: "Atenção", Normal: "Normal" };

    var html = document.querySelector("#tabela_ranking .cabecalho").outerHTML;
    servidores.forEach(function (s, i) {
        var status = posicao[s.status] ? s.status : "Normal";
        html += `
            <div class="linha_tabela">
                <span class="posicao ${posicao[status]}">${i + 1}</span>
                <span><a href="./visao_especifica.html?id=${escapar(s.idMaquina)}">${escapar(s.servidor)}</a></span>
                <span>${escapar(s.empresa)}</span>
                <span>${numero(s.conexoes)}</span>
                <span ${classeSyn(s.syn)}>${numero(s.syn)}</span>
                <span>${numero(s.portas)}</span>
                <span class="status ${classeStatus[status]}">${s.offline ? "Offline" : rotulo[status]}</span>
            </div>`;
    });
    document.getElementById("tabela_ranking").innerHTML = html;
}

function desenharEventos(eventos) {
    var lista = document.getElementById("lista_eventos");
    if (!lista) return;

    var cor = { "Crítico": "vermelho_texto", Alerta: "amarelo_texto" };
    var html = "";

    if (eventos.length == 0) {
        html = '<div class="evento">Nenhum evento de segurança nas últimas horas</div>';
    }

    eventos.forEach(function (e) {
        html += `
            <div class="evento">
                <span class="evento_hora">${escapar(e.hora)}</span>
                <span class="${cor[e.nivel] || ""}">${escapar(e.texto)}</span>
            </div>`;
    });
    lista.innerHTML = html;
}

function carregarDashboard() {
    if (!idEmpresa) { console.log("Sessão sem empresa (FKEMPRESA_USUARIO)."); return; }
    if (carregando) return;
    carregando = true;

    fetch(`/dashboard/seguranca/${idEmpresa}`)
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (d) {
            var serie = d.serie;
            var acimaDoLimite = serie.conexoes.map(function (v, i) {
                return serie.limite[i] != null && v > serie.limite[i] ? 4 : 0;
            });

            grafConexoes.data.labels = serie.rotulos;
            grafConexoes.data.datasets[0].data = serie.conexoes;
            grafConexoes.data.datasets[0].pointRadius = acimaDoLimite;
            grafConexoes.data.datasets[1].data = serie.novas;
            grafConexoes.data.datasets[2].data = serie.limite;
            grafConexoes.update("none");

            var e = d.estados;
            grafEstados.data.datasets[0].data = [e.established, e.timeWait, e.closeWait, e.synRecv, e.outras];
            grafEstados.update("none");

            var trafego = d.trafego || [];
            grafTrafego.data.labels = trafego.map(function (x) { return x.servidor; });
            grafTrafego.data.datasets[0].data = trafego.map(function (x) { return x.download; });
            grafTrafego.data.datasets[1].data = trafego.map(function (x) { return x.upload; });
            grafTrafego.update("none");

            var k = d.kpis;
            escrever("kpi_conexoes", numero(k.conexoes));
            escrever("kpi_conexoes_detalhe", textoVariacao(k.variacaoConexoes));
            escrever("kpi_novas", numero(k.novasPorMinuto));
            escrever("kpi_novas_detalhe", "Média: " + numero(k.mediaNovasPorMinuto) + " por minuto");
            escrever("kpi_syn", numero(k.syn));
            escrever("kpi_syn_detalhe", textoSyn(k.syn));
            escrever("kpi_portas", numero(k.portasAbertas));
            escrever("kpi_portas_detalhe", k.portasNovas > 0 ? k.portasNovas + " nova(s) na última hora" : "Nenhuma porta nova");

            desenharRanking(d.servidores);
            desenharEventos(d.eventos || []);
        })
        .catch(function (erro) { console.log("Erro ao carregar a dashboard:", erro); })
        .finally(function () { carregando = false; });
}

function capturarGraficoBase64(canvasId) {
    var canvas = document.getElementById(canvasId);
    if (!canvas || !canvas.width || !canvas.height) return null;

    var temp = document.createElement("canvas");
    temp.width = canvas.width;
    temp.height = canvas.height;
    var ctx = temp.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, temp.width, temp.height);
    ctx.drawImage(canvas, 0, 0);

    return {
        dataUrl: temp.toDataURL("image/png", 1.0),
        ratio: canvas.width / canvas.height
    };
}

function desenharImagemAjustada(doc, img, x, y, w, h) {
    if (!img) return;
    var imgW = w;
    var imgH = imgW / img.ratio;
    if (imgH > h) {
        imgH = h;
        imgW = imgH * img.ratio;
    }
    var offX = x + (w - imgW) / 2;
    var offY = y + (h - imgH) / 2;
    doc.addImage(img.dataUrl, "PNG", offX, offY, imgW, imgH);
}

function garantirEspacoPdf(doc, y, alturaNecessaria) {
    if (y + alturaNecessaria > 278) {
        doc.addPage();
        return 18;
    }
    return y;
}

function desenharTituloSecaoPdf(doc, titulo, y) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 31, 61);
    doc.text(titulo, 14, y);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.35);
    doc.line(14, y + 2, 196, y + 2);
    return y + 7;
}

function desenharCardKpiPdf(doc, x, y, w, h, corDestaque, rotulo, valor, detalhe) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, w, h, 2, 2, "FD");

    doc.setFillColor(corDestaque[0], corDestaque[1], corDestaque[2]);
    doc.rect(x, y, 2.2, h, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(rotulo, x + 5, y + 6);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(15, 31, 61);
    doc.text(String(valor), x + 5, y + 14.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(82, 97, 125);
    var linhasDet = doc.splitTextToSize(String(detalhe || ""), w - 7);
    doc.text(linhasDet[0] || "", x + 5, y + 20.5);
}

function montarDocumentoRelatorioPdf(dados) {
            var jsPDF = window.jspdf.jsPDF;
            var doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
            var resumo = dados.resumo || {};
            var servidores = dados.servidores || [];
            var eventos = dados.eventos || [];
            var anomalias = dados.anomalias || [];
            var diagnostico = dados.diagnostico || [];
            var agora = new Date();
            var dataEmissao = agora.toLocaleString("pt-BR", {
                day: "2-digit", month: "2-digit", year: "numeric",
                hour: "2-digit", minute: "2-digit"
            });
            var usuario = sessionStorage.NOME_USUARIO || "Analista";

            doc.setFillColor(15, 31, 61);
            doc.rect(0, 0, 210, 31, "F");

            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.setTextColor(96, 165, 250);
            doc.text("PEAKSTACK", 14, 9.5);

            doc.setFontSize(15.5);
            doc.setTextColor(255, 255, 255);
            doc.text("Relatório de Segurança de Rede", 14, 17.5);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(8.2);
            doc.setTextColor(203, 213, 225);
            doc.text("Monitoramento de Conexões, Anomalias e Prevenção de Ataques", 14, 24);

            doc.setFont("helvetica", "bold");
            doc.setFontSize(8.5);
            doc.setTextColor(255, 255, 255);
            doc.text("Empresa: " + (dados.empresa || "PeakStack"), 196, 9.5, { align: "right" });

            doc.setFont("helvetica", "normal");
            doc.setFontSize(7.8);
            doc.setTextColor(203, 213, 225);
            doc.text("Período: " + (dados.periodo || "Últimas 24 horas"), 196, 15, { align: "right" });
            doc.text("Emissão: " + dataEmissao, 196, 20, { align: "right" });
            doc.text("Gerado por: " + usuario, 196, 25, { align: "right" });

            var y = 39;
            y = desenharTituloSecaoPdf(doc, "1. Resumo Executivo (Últimas 24 horas)", y);

            var cardW = 43.25;
            var gap = 3;
            var corSyn = resumo.picoSyn >= LIMITE_SYN_CRITICO
                ? [239, 68, 68]
                : resumo.picoSyn >= LIMITE_SYN_ALERTA ? [245, 158, 11] : [22, 163, 74];

            desenharCardKpiPdf(
                doc, 14, y, cardW, 24, [43, 101, 202],
                "PICO CONEXÕES ATIVAS",
                numero(resumo.picoConexoes),
                "Média: " + numero(resumo.mediaConexoes) + (resumo.horaPicoConexoes ? " | " + resumo.horaPicoConexoes : "")
            );
            desenharCardKpiPdf(
                doc, 14 + (cardW + gap), y, cardW, 24, [22, 163, 74],
                "PICO NOVAS / MIN",
                numero(resumo.picoNovasPorMinuto),
                "Média: " + numero(resumo.mediaNovasPorMinuto) + " por min"
            );
            desenharCardKpiPdf(
                doc, 14 + (cardW + gap) * 2, y, cardW, 24, corSyn,
                "PICO SYN_RECV",
                numero(resumo.picoSyn),
                textoSyn(resumo.picoSyn) || "Dentro do normal"
            );
            desenharCardKpiPdf(
                doc, 14 + (cardW + gap) * 3, y, cardW, 24, [99, 102, 241],
                "PORTAS / ANOMALIAS",
                numero(resumo.portasAbertasAtuais) + " abertas",
                numero(resumo.portasNovas24h) + " nova(s) | " + numero(resumo.minutosAnomalos) + " anôm."
            );

            y += 27.5;
            doc.setFillColor(241, 245, 249);
            doc.roundedRect(14, y, 182, 8, 1.5, 1.5, "F");
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7.8);
            doc.setTextColor(51, 65, 85);
            var linhaResumo =
                "Servidores online: " + numero(resumo.servidoresOnline) + "/" + numero(resumo.totalServidores) +
                "   |   Alertas (24h): " + numero(resumo.totalAlertas) +
                "   |   Críticos (24h): " + numero(resumo.totalCriticos) +
                "   |   Erros de pacotes: " + numero(resumo.totalErrosPacotes) +
                "   |   Descartes: " + numero(resumo.totalDescartados);
            doc.text(linhaResumo, 105, y + 5.2, { align: "center" });

            y += 14;
            y = desenharTituloSecaoPdf(doc, "2. Diagnóstico Automático", y);

            doc.setFont("helvetica", "normal");
            doc.setFontSize(8.3);
            var blocosDiag = diagnostico.map(function (texto) {
                return doc.splitTextToSize("- " + texto, 173);
            });
            var totalLinhasDiag = blocosDiag.reduce(function (acc, l) { return acc + l.length; }, 0);
            var alturaDiag = Math.max(14, totalLinhasDiag * 4.3 + blocosDiag.length * 1.5 + 6);

            y = garantirEspacoPdf(doc, y, alturaDiag + 4);
            doc.setFillColor(240, 245, 255);
            doc.setDrawColor(219, 234, 254);
            doc.roundedRect(14, y, 182, alturaDiag, 2, 2, "FD");
            doc.setFillColor(43, 101, 202);
            doc.rect(14, y, 2.2, alturaDiag, "F");

            doc.setTextColor(30, 41, 59);
            var yDiag = y + 5.5;
            blocosDiag.forEach(function (linhas) {
                doc.text(linhas, 19, yDiag);
                yDiag += linhas.length * 4.3 + 1.5;
            });

            y += alturaDiag + 8;
            var imgConexoes = capturarGraficoBase64("graficoConexoes");
            var imgEstados = capturarGraficoBase64("graficoEstados");
            var imgTrafego = capturarGraficoBase64("graficoIps");

            if (imgConexoes || imgEstados || imgTrafego) {
                y = garantirEspacoPdf(doc, y, 66);
                y = desenharTituloSecaoPdf(doc, "3. Visão Gráfica da Dashboard", y);

                if (imgConexoes) {
                    doc.setFillColor(255, 255, 255);
                    doc.setDrawColor(226, 232, 240);
                    doc.roundedRect(14, y, 182, 54, 2, 2, "FD");
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.2);
                    doc.setTextColor(51, 65, 85);
                    doc.text("Conexões nos últimos 60 minutos (com limite de anomalia)", 18, y + 5.5);
                    desenharImagemAjustada(doc, imgConexoes, 17, y + 8, 176, 44);
                    y += 58;
                }

                if (imgEstados || imgTrafego) {
                    y = garantirEspacoPdf(doc, y, 54);
                    if (imgEstados) {
                        doc.setFillColor(255, 255, 255);
                        doc.setDrawColor(226, 232, 240);
                        doc.roundedRect(14, y, 89, 50, 2, 2, "FD");
                        doc.setFont("helvetica", "bold");
                        doc.setFontSize(8.2);
                        doc.setTextColor(51, 65, 85);
                        doc.text("Conexões por estado (Atual)", 18, y + 5.5);
                        desenharImagemAjustada(doc, imgEstados, 16, y + 8, 85, 40);
                    }
                    if (imgTrafego) {
                        doc.setFillColor(255, 255, 255);
                        doc.setDrawColor(226, 232, 240);
                        doc.roundedRect(107, y, 89, 50, 2, 2, "FD");
                        doc.setFont("helvetica", "bold");
                        doc.setFontSize(8.2);
                        doc.setTextColor(51, 65, 85);
                        doc.text("Tráfego por Servidor (Download / Upload Mbps)", 111, y + 5.5);
                        desenharImagemAjustada(doc, imgTrafego, 109, y + 8, 85, 40);
                    }
                    y += 56;
                }
            }

            y = garantirEspacoPdf(doc, y, 40);
            y = desenharTituloSecaoPdf(doc, "4. Resumo por Servidor (Últimas 24 horas)", y);

            if (servidores.length === 0) {
                doc.setFont("helvetica", "normal");
                doc.setFontSize(8.5);
                doc.setTextColor(100, 116, 139);
                doc.text("Nenhum servidor com leituras de rede nas últimas 24 horas.", 14, y + 3);
                y += 10;
            } else {
                doc.autoTable({
                    startY: y,
                    margin: { left: 14, right: 14 },
                    head: [[
                        "Servidor", "Status", "Média Conex.", "Pico Conex.",
                        "Pico SYN", "Portas (Novas)", "Down / Up (Mbps)", "Alertas / Crít."
                    ]],
                    body: servidores.map(function (s) {
                        var statusTxt = s.offline ? s.status + " (Off)" : s.status;
                        return [
                            s.servidor,
                            statusTxt,
                            numero(s.mediaConexoes),
                            numero(s.picoConexoes),
                            numero(s.picoSyn),
                            numero(s.portasAbertas) + " (+" + numero(s.portasNovas) + ")",
                            s.picoDownload + " / " + s.picoUpload,
                            s.qtdAlertas + " / " + s.qtdCriticos
                        ];
                    }),
                    styles: { font: "helvetica", fontSize: 7.8, cellPadding: 2.5, textColor: [30, 41, 59] },
                    headStyles: { fillColor: [15, 31, 61], textColor: [255, 255, 255], fontStyle: "bold" },
                    alternateRowStyles: { fillColor: [248, 250, 252] },
                    didParseCell: function (hook) {
                        if (hook.section === "body" && hook.column.index === 1) {
                            var txt = String(hook.cell.raw || "");
                            if (txt.indexOf("Crítico") === 0) {
                                hook.cell.styles.textColor = [220, 38, 38];
                                hook.cell.styles.fontStyle = "bold";
                            } else if (txt.indexOf("Alerta") === 0) {
                                hook.cell.styles.textColor = [217, 119, 6];
                                hook.cell.styles.fontStyle = "bold";
                            } else {
                                hook.cell.styles.textColor = [22, 163, 74];
                                hook.cell.styles.fontStyle = "bold";
                            }
                        }
                    }
                });
                y = doc.lastAutoTable.finalY + 10;
            }

            y = garantirEspacoPdf(doc, y, 36);
            y = desenharTituloSecaoPdf(doc, "5. Histórico de Eventos de Segurança (Últimas 24 horas)", y);

            if (eventos.length === 0) {
                doc.setFillColor(240, 253, 244);
                doc.setDrawColor(187, 247, 208);
                doc.roundedRect(14, y, 182, 10, 2, 2, "FD");
                doc.setFont("helvetica", "normal");
                doc.setFontSize(8.3);
                doc.setTextColor(21, 128, 61);
                doc.text("Nenhum evento de Alerta ou Crítico registrado nas últimas 24 horas.", 18, y + 6.3);
                y += 16;
            } else {
                doc.autoTable({
                    startY: y,
                    margin: { left: 14, right: 14 },
                    head: [["Data / Hora", "Servidor", "Métrica", "Nível", "Valor Pico", "Ocorrências"]],
                    body: eventos.map(function (ev) {
                        return [
                            ev.dataHora,
                            ev.servidor,
                            ev.componente,
                            ev.nivel,
                            numero(ev.pico),
                            numero(ev.ocorrencias)
                        ];
                    }),
                    styles: { font: "helvetica", fontSize: 7.8, cellPadding: 2.4, textColor: [30, 41, 59] },
                    headStyles: { fillColor: [15, 31, 61], textColor: [255, 255, 255], fontStyle: "bold" },
                    alternateRowStyles: { fillColor: [248, 250, 252] },
                    didParseCell: function (hook) {
                        if (hook.section === "body" && hook.column.index === 3) {
                            if (hook.cell.raw === "Crítico") {
                                hook.cell.styles.textColor = [220, 38, 38];
                                hook.cell.styles.fontStyle = "bold";
                            } else if (hook.cell.raw === "Alerta") {
                                hook.cell.styles.textColor = [217, 119, 6];
                                hook.cell.styles.fontStyle = "bold";
                            }
                        }
                    }
                });
                y = doc.lastAutoTable.finalY + 10;
            }

            if (anomalias.length > 0) {
                y = garantirEspacoPdf(doc, y, 36);
                y = desenharTituloSecaoPdf(doc, "6. Maiores Picos de Anomalia por Baseline (Top 10 - 24h)", y);
                doc.autoTable({
                    startY: y,
                    margin: { left: 14, right: 14 },
                    head: [["Data / Hora", "Conexões Registradas", "Limite (Média + 2 desvios)", "Acima do Limite"]],
                    body: anomalias.map(function (a) {
                        return [
                            a.dataHora,
                            numero(a.conexoes),
                            numero(a.limite),
                            "+" + a.excessoPercent + "%"
                        ];
                    }),
                    styles: { font: "helvetica", fontSize: 7.8, cellPadding: 2.4, textColor: [30, 41, 59] },
                    headStyles: { fillColor: [15, 31, 61], textColor: [255, 255, 255], fontStyle: "bold" },
                    alternateRowStyles: { fillColor: [248, 250, 252] }
                });
            }

            var totalPaginas = doc.internal.getNumberOfPages();
            for (var p = 1; p <= totalPaginas; p++) {
                doc.setPage(p);
                doc.setDrawColor(226, 232, 240);
                doc.setLineWidth(0.3);
                doc.line(14, 286, 196, 286);
                doc.setFont("helvetica", "normal");
                doc.setFontSize(7.5);
                doc.setTextColor(148, 163, 184);
                doc.text("PeakStack - Relatório de Segurança de Rede (Últimas 24 horas)", 14, 291);
                doc.text("Página " + p + " de " + totalPaginas, 196, 291, { align: "right" });
            }

            var pad = function (n) { return String(n).padStart(2, "0"); };
            var nomeArquivo = "relatorio_seguranca_rede_" +
                agora.getFullYear() + "-" + pad(agora.getMonth() + 1) + "-" + pad(agora.getDate()) +
                "_" + pad(agora.getHours()) + "h" + pad(agora.getMinutes()) + ".pdf";

            var comentarioSlack =
                "Relatório de Segurança de Rede — Últimas 24h (" + (dados.empresa || "PeakStack") + ")\n" +
                "• Pico de conexões: " + numero(resumo.picoConexoes) + " (média: " + numero(resumo.mediaConexoes) + ") | Pico SYN_RECV: " + numero(resumo.picoSyn) + "\n" +
                "• Portas abertas: " + numero(resumo.portasAbertasAtuais) + " (+" + numero(resumo.portasNovas24h) + " novas) | Alertas: " + numero(resumo.totalAlertas) + " | Críticos: " + numero(resumo.totalCriticos) + " | Anomalias: " + numero(resumo.minutosAnomalos) + " min";

            return {
                doc: doc,
                nomeArquivo: nomeArquivo,
                comentarioSlack: comentarioSlack
            };
}

function mostrarStatusSlack(texto, classe) {
    var el = document.getElementById("status_relatorio_slack");
    if (!el) return;
    el.textContent = texto || "";
    el.className = "status_relatorio_slack" + (classe ? " " + classe : "");
}

function validarPreCondicoesPdf() {
    if (!idEmpresa) {
        alert("Empresa não identificada na sessão. Faça login novamente.");
        return false;
    }
    if (!window.jspdf || !window.jspdf.jsPDF) {
        alert("Biblioteca de PDF não carregou. Recarregue a página e tente novamente.");
        return false;
    }
    return true;
}

function gerarRelatorioPdf() {
    if (!validarPreCondicoesPdf()) return;

    var btn = document.getElementById("btn_relatorio_pdf");
    var textoOriginal = btn ? btn.textContent : "Baixar PDF (24h)";
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Gerando PDF...";
    }

    fetch(`/dashboard/seguranca/${idEmpresa}/relatorio`)
        .then(function (r) {
            if (!r.ok) throw new Error("HTTP " + r.status);
            return r.json();
        })
        .then(function (dados) {
            var resultado = montarDocumentoRelatorioPdf(dados);
            resultado.doc.save(resultado.nomeArquivo);
        })
        .catch(function (erro) {
            console.log("Erro ao gerar relatório PDF:", erro);
            alert("Não foi possível gerar o relatório PDF. Verifique o console para mais detalhes.");
        })
        .finally(function () {
            if (btn) {
                btn.disabled = false;
                btn.textContent = textoOriginal;
            }
        });
}

function enviarRelatorioSlack() {
    if (!validarPreCondicoesPdf()) return;

    var btn = document.getElementById("btn_relatorio_slack");
    var textoOriginal = "Enviar relatório no Slack";
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Enviando...";
    }
    mostrarStatusSlack("", "");

    fetch(`/dashboard/seguranca/${idEmpresa}/relatorio`)
        .then(function (r) {
            if (!r.ok) throw new Error("HTTP " + r.status);
            return r.json();
        })
        .then(function (dados) {
            var resultado = montarDocumentoRelatorioPdf(dados);
            var pdfBlob = resultado.doc.output("blob");

            return fetch(`/dashboard/seguranca/${idEmpresa}/relatorio/slack`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/pdf",
                    "X-Relatorio-Arquivo": encodeURIComponent(resultado.nomeArquivo),
                    "X-Relatorio-Comentario": encodeURIComponent(resultado.comentarioSlack)
                },
                body: pdfBlob
            });
        })
        .then(function (resp) {
            return resp.json().catch(function () { return {}; }).then(function (json) {
                return { ok: resp.ok, json: json };
            });
        })
        .then(function (r) {
            if (r.ok) {
                if (btn) btn.textContent = "Enviado no Slack ✓";
                mostrarStatusSlack("Relatório enviado para o Slack!", "sucesso");
            } else {
                if (btn) btn.textContent = "Erro ao enviar";
                mostrarStatusSlack(r.json.mensagem || "Não foi possível enviar o relatório.", "erro");
            }
        })
        .catch(function (erro) {
            console.log("Erro ao enviar relatório para o Slack:", erro);
            if (btn) btn.textContent = "Erro ao enviar";
            mostrarStatusSlack("Erro ao enviar o relatório para o Slack.", "erro");
        })
        .finally(function () {
            setTimeout(function () {
                if (btn) {
                    btn.textContent = textoOriginal;
                    btn.disabled = false;
                }
            }, 3500);
        });
}

var btnRelatorioPdf = document.getElementById("btn_relatorio_pdf");
if (btnRelatorioPdf) {
    btnRelatorioPdf.addEventListener("click", gerarRelatorioPdf);
}

var btnRelatorioSlack = document.getElementById("btn_relatorio_slack");
if (btnRelatorioSlack) {
    btnRelatorioSlack.addEventListener("click", enviarRelatorioSlack);
}

carregarDashboard();
setInterval(carregarDashboard, 5000);