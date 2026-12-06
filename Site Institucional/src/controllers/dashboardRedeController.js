var fs = require("fs");
var path = require("path");
var dashboardModel = require("../models/dashboardRedeModel");
var maquinasModel = require("../models/maquinasModel");

var LIMITE_OFFLINE_SEG = 60;
var PESO = { Normal: 0, Alerta: 1, "Crítico": 2 };

// Transforma as linhas do banco em { idMaquina: {cpu, ram, disco, status, offline...} }
function agruparPorMaquina(linhas) {
    var mapa = {};
    linhas.forEach(function (l) {
        var s = mapa[l.idMaquina] || (mapa[l.idMaquina] = {
            idMaquina: l.idMaquina, servidor: l.servidor, empresa: l.empresa,
            cpu: null, ram: null, disco: null,
            status: "Normal", segundos: Number(l.segundos), pior: null
        });
        var tipo = String(l.tipo).toLowerCase();
        if (tipo === "cpu" || tipo === "ram" || tipo === "disco") s[tipo] = Number(l.valor);

        s.segundos = Math.min(s.segundos, Number(l.segundos));
        var sit = l.situacao || "Normal";
        if (PESO[sit] >= PESO[s.status] && sit !== "Normal") {
            s.status = sit;
            s.pior = { tipo: l.tipo, valor: Number(l.valor) };
        }
    });
    return Object.values(mapa).map(function (s) {
        s.offline = s.segundos > LIMITE_OFFLINE_SEG;
        return s;
    });
}

// Quantos minutos o histórico em tempo real mostra (a captura grava a cada 5s)
var JANELA_MINUTOS = 5;

function pivotarTempoReal(linhas) {
    var labels = [], cpu = {}, ram = {};
    linhas.forEach(function (r) {
        if (labels.indexOf(r.hora) === -1) labels.push(r.hora);
        (r.tipo === "CPU" ? cpu : ram)[r.hora] = Number(r.valor);
    });
    return {
        labels: labels,
        cpu: labels.map(function (h) { return h in cpu ? cpu[h] : null; }),
        ram: labels.map(function (h) { return h in ram ? ram[h] : null; })
    };
}

function pivotarSerie(linhas) {
    var labels = [], cpu = {}, ram = {};
    linhas.forEach(function (r) {
        if (labels.indexOf(r.minuto) === -1) labels.push(r.minuto);
        (r.tipo === "CPU" ? cpu : ram)[r.minuto] = Number(r.media);
    });
    return {
        labels: labels,
        cpu: labels.map(function (m) { return m in cpu ? cpu[m] : null; }),
        ram: labels.map(function (m) { return m in ram ? ram[m] : null; })
    };
}

function visaoGeral(req, res) {
    var idEmpresa = req.params.idEmpresa;
    if (idEmpresa == undefined) {
        return res.status(400).send("O idEmpresa está indefinido!");
    }

    Promise.all([
        dashboardModel.ultimasLeituras(idEmpresa),
        dashboardModel.serieRecente(idEmpresa)
    ]).then(function (r) {
        var servidores = agruparPorMaquina(r[0]);
        servidores.sort(function (a, b) {
            return ((b.cpu || 0) + (b.ram || 0) + (b.disco || 0)) -
                   ((a.cpu || 0) + (a.ram || 0) + (a.disco || 0));
        });

        var status = { Normal: 0, Alerta: 0, "Crítico": 0 };
        servidores.forEach(function (s) { status[s.status]++; });

        var respondendo = servidores.filter(function (s) { return !s.offline; }).length;
        var critica = servidores.find(function (s) { return s.status === "Crítico"; }) || null;

        res.json({
            servidores: servidores,
            status: status,
            disponibilidade: servidores.length ? Math.round(1000 * respondendo / servidores.length) / 10 : null,
            maquinaCritica: critica,
            serie: pivotarSerie(r[1])
        });
    }).catch(function (erro) {
        console.log(erro);
        res.status(500).json(erro.sqlMessage || String(erro));
    });
}

function detalheMaquina(req, res) {
    var idEmpresa = req.params.idEmpresa;
    var idMaquina = req.params.idMaquina;

    Promise.all([
        maquinasModel.buscarMaquinaPorId(idMaquina),  
        dashboardModel.ultimasLeituras(idEmpresa, idMaquina),
        dashboardModel.historicoTempoReal(idEmpresa, idMaquina, JANELA_MINUTOS),
        dashboardModel.eventosRecentes(idEmpresa, idMaquina)
    ]).then(function (r) {
        if (r[0].length === 0) return res.status(404).send("Máquina não encontrada");

        var cadastro = r[0][0];
        var atual = agruparPorMaquina(r[1])[0] || { cpu: 0, ram: 0, disco: 0, status: "Normal", offline: true };

        // maquinas_comum.js só conhece online / atencao / offline
        var status = atual.offline ? "offline" : (atual.status === "Normal" ? "online" : "atencao");

        res.json({
            id: Number(idMaquina),
            nome: cadastro.nome,
            mac: cadastro.mac,
            so: cadastro.sistema_operacional,
            empresa: cadastro.nome_fantasia,
            status: status,
            cpu: atual.cpu || 0, ram: atual.ram || 0, disco: atual.disco || 0,
            historico: pivotarTempoReal(r[2]),
            eventos: r[3].map(function (e) {
                return {
                    hora: e.hora,
                    tipo: e.situacao === "Crítico" ? "critico" : "alerta",
                    texto: e.tipo + " em " + e.situacao + " (pico de " + Number(e.pico) + "%)"
                };
            })
        });
    }).catch(function (erro) {
        console.log(erro);
        res.status(500).json(erro.sqlMessage || String(erro));
    });
}

var LIMITE_SYN_ALERTA = 20;
var LIMITE_SYN_CRITICO = 50;

function agruparRedePorMaquina(linhas) {
    var mapa = {};
    linhas.forEach(function (l) {
        var s = mapa[l.idMaquina] || (mapa[l.idMaquina] = {
            idMaquina: l.idMaquina,
            servidor: l.servidor,
            empresa: l.empresa,
            conexoes: 0,
            established: 0,
            timeWait: 0,
            closeWait: 0,
            syn: 0,
            portas: 0,
            download: 0,
            upload: 0,
            status: "Normal",
            segundos: Number(l.segundos)
        });

        var val = Number(l.valor) || 0;
        if (l.codigo === "total") s.conexoes = val;
        else if (l.codigo === "established") s.established = val;
        else if (l.codigo === "time_wait") s.timeWait = val;
        else if (l.codigo === "close_wait") s.closeWait = val;
        else if (l.codigo === "syn_recv") s.syn = val;
        else if (l.codigo === "portas_abertas") s.portas = val;
        else if (l.codigo === "download_mbps") s.download = val;
        else if (l.codigo === "upload_mbps") s.upload = val;

        s.segundos = Math.min(s.segundos, Number(l.segundos));

        var sit = l.situacao || "Normal";
        if (PESO[sit] > PESO[s.status]) {
            s.status = sit;
        }
    });

    return Object.values(mapa).map(function (s) {
        if (s.syn >= LIMITE_SYN_CRITICO) s.status = "Crítico";
        else if (s.syn >= LIMITE_SYN_ALERTA && PESO[s.status] < PESO.Alerta) s.status = "Alerta";

        s.offline = s.segundos > LIMITE_OFFLINE_SEG;
        return s;
    });
}

function montarBaseline(linhas) {
    var base = { total: {}, novas_conexoes: {} };
    linhas.forEach(function (r) {
        if (base[r.codigo]) {
            base[r.codigo][Number(r.hora)] = {
                media: Number(r.media) || 0,
                desvio: Number(r.desvio) || 0
            };
        }
    });
    return base;
}

function pivotarSerieRede(linhas, baselineTotal) {
    var rotulos = [];
    var horaPorMinuto = {};
    var conexoes = {};
    var novas = {};

    linhas.forEach(function (r) {
        if (rotulos.indexOf(r.minuto) === -1) {
            rotulos.push(r.minuto);
            horaPorMinuto[r.minuto] = Number(r.hora);
        }
        if (r.codigo === "total") conexoes[r.minuto] = Number(r.valor);
        if (r.codigo === "novas_conexoes") novas[r.minuto] = Number(r.valor);
    });

    return {
        rotulos: rotulos,
        conexoes: rotulos.map(function (m) { return m in conexoes ? conexoes[m] : null; }),
        novas: rotulos.map(function (m) { return m in novas ? novas[m] : null; }),
        limite: rotulos.map(function (m) {
            var b = baselineTotal[horaPorMinuto[m]];
            return b ? Math.round(b.media + 2 * b.desvio) : null;
        })
    };
}

function seguranca(req, res) {
    var idEmpresa = Number(req.params.idEmpresa);
    if (!idEmpresa || isNaN(idEmpresa)) {
        return res.status(400).send("O idEmpresa está inválido!");
    }

    Promise.all([
        dashboardModel.ultimasLeiturasRede(idEmpresa),
        dashboardModel.serieRedeRecente(idEmpresa),
        dashboardModel.baselineRedePorHora(idEmpresa),
        dashboardModel.portasNovasUltimaHora(idEmpresa),
        dashboardModel.eventosRedeRecentes(idEmpresa)
    ]).then(function (r) {
        var servidores = agruparRedePorMaquina(r[0]);
        servidores.sort(function (a, b) {
            return (PESO[b.status] - PESO[a.status]) ||
                   (b.syn - a.syn) ||
                   (b.conexoes - a.conexoes);
        });

        var baseline = montarBaseline(r[2]);
        var serie = pivotarSerieRede(r[1], baseline.total);

        var totalConexoes = 0;
        var totalSyn = 0;
        var totalPortas = 0;
        var estados = { established: 0, timeWait: 0, closeWait: 0, synRecv: 0, outras: 0 };

        servidores.forEach(function (s) {
            totalConexoes += s.conexoes;
            totalSyn += s.syn;
            totalPortas += s.portas;
            estados.established += s.established;
            estados.timeWait += s.timeWait;
            estados.closeWait += s.closeWait;
            estados.synRecv += s.syn;
        });

        var somaEstados = estados.established + estados.timeWait + estados.closeWait + estados.synRecv;
        estados.outras = Math.max(0, totalConexoes - somaEstados);

        var ultimaLinhaSerie = r[1].length ? r[1][r[1].length - 1] : null;
        var horaAtual = ultimaLinhaSerie ? Number(ultimaLinhaSerie.hora) : new Date().getHours();
        var baseTotalAtual = baseline.total[horaAtual];
        var baseNovasAtual = baseline.novas_conexoes[horaAtual];

        var variacaoConexoes = null;
        if (servidores.length > 0 && baseTotalAtual && baseTotalAtual.media > 0) {
            variacaoConexoes = Math.round(((totalConexoes - baseTotalAtual.media) / baseTotalAtual.media) * 100);
        }

        var novasPorMinuto = null;
        for (var i = serie.novas.length - 1; i >= 0; i--) {
            if (serie.novas[i] != null) {
                novasPorMinuto = serie.novas[i];
                break;
            }
        }

        var trafego = servidores
            .slice()
            .sort(function (a, b) { return (b.download + b.upload) - (a.download + a.upload); })
            .slice(0, 10)
            .map(function (s) {
                return { servidor: s.servidor, download: s.download, upload: s.upload };
            });

        var portasNovas = r[3].length ? Number(r[3][0].portasNovas) : 0;

        res.json({
            kpis: {
                conexoes: servidores.length ? totalConexoes : null,
                variacaoConexoes: variacaoConexoes,
                novasPorMinuto: novasPorMinuto,
                mediaNovasPorMinuto: baseNovasAtual ? Math.round(baseNovasAtual.media) : null,
                syn: servidores.length ? totalSyn : null,
                portasAbertas: servidores.length ? totalPortas : null,
                portasNovas: portasNovas
            },
            serie: serie,
            estados: estados,
            trafego: trafego,
            servidores: servidores.map(function (s) {
                return {
                    idMaquina: s.idMaquina,
                    servidor: s.servidor,
                    empresa: s.empresa,
                    conexoes: s.conexoes,
                    syn: s.syn,
                    portas: s.portas,
                    status: s.status,
                    offline: s.offline
                };
            }),
            eventos: r[4].map(function (e) {
                return {
                    hora: e.hora,
                    nivel: e.situacao,
                    texto: e.componente + " em " + e.situacao + " (" + e.servidor + ": " + Number(e.pico) + ")"
                };
            })
        });
    }).catch(function (erro) {
        console.log(erro);
        res.status(500).json(erro.sqlMessage || String(erro));
    });
}

function montarDiagnostico24h(resumo, servidores) {
    var notas = [];

    if (servidores.length === 0) {
        notas.push("Nenhuma leitura de segurança de rede foi registrada nas últimas 24 horas.");
        return notas;
    }

    if (resumo.picoSyn >= LIMITE_SYN_CRITICO) {
        notas.push(
            "Alerta crítico: o pico de conexões SYN_RECV atingiu " + resumo.picoSyn +
            (resumo.horaPicoSyn ? " em " + resumo.horaPicoSyn : "") +
            ", indício de possível tentativa de SYN flood. Recomenda-se revisar firewall e aplicar rate-limit."
        );
    } else if (resumo.picoSyn >= LIMITE_SYN_ALERTA) {
        notas.push(
            "Atenção: o pico de conexões SYN_RECV chegou a " + resumo.picoSyn +
            (resumo.horaPicoSyn ? " em " + resumo.horaPicoSyn : "") +
            " (acima do limite de alerta de " + LIMITE_SYN_ALERTA + "). Recomenda-se acompanhar a evolução."
        );
    } else {
        notas.push(
            "Conexões SYN_RECV mantiveram-se dentro do padrão normal nas últimas 24h (pico de " +
            resumo.picoSyn + "), sem indícios de SYN flood."
        );
    }

    if (resumo.minutosAnomalos > 0) {
        notas.push(
            "Foram identificados " + resumo.minutosAnomalos +
            " minuto(s) com volume de conexões acima do limite de anomalia (média + 2 desvios padrão)" +
            (resumo.picoConexoes != null
                ? ", chegando ao pico de " + resumo.picoConexoes + " conexões" +
                  (resumo.horaPicoConexoes ? " em " + resumo.horaPicoConexoes : "")
                : "") + "."
        );
    } else {
        notas.push("O volume total de conexões permaneceu dentro da faixa normal do baseline histórico.");
    }

    if (resumo.portasNovas24h > 0) {
        notas.push(
            "Foram detectadas " + resumo.portasNovas24h +
            " abertura(s) de novas portas em escuta (LISTEN) nas últimas 24h. Valide se correspondem a serviços autorizados."
        );
    } else {
        notas.push("Nenhuma nova porta em escuta (LISTEN) foi detectada nas últimas 24 horas.");
    }

    var maisExposto = servidores.find(function (s) { return s.status !== "Normal"; });
    if (maisExposto) {
        notas.push(
            "Servidor mais exposto no período: " + maisExposto.servidor +
            " (Status: " + maisExposto.status + ", pico de " + maisExposto.picoSyn +
            " SYN_RECV e " + (maisExposto.qtdAlertas + maisExposto.qtdCriticos) + " ocorrência(s) de alerta/crítico)."
        );
    }

    var uploadSuspeito = servidores.find(function (s) {
        return s.picoUpload >= 1 && s.picoUpload > s.picoDownload * 2;
    });
    if (uploadSuspeito) {
        notas.push(
            "Tráfego de saída elevado em " + uploadSuspeito.servidor +
            " (pico de upload de " + uploadSuspeito.picoUpload + " Mbps contra " +
            uploadSuspeito.picoDownload + " Mbps de download): vale verificar possível transferência atípica de dados."
        );
    }

    if (resumo.totalErrosPacotes > 0 || resumo.totalDescartados > 0) {
        notas.push(
            "Interfaces de rede contabilizaram " + resumo.totalErrosPacotes +
            " erro(s) e " + resumo.totalDescartados + " pacote(s) descartado(s) no período."
        );
    }

    return notas;
}

function relatorioSeguranca(req, res) {
    var idEmpresa = Number(req.params.idEmpresa);
    if (!idEmpresa || isNaN(idEmpresa)) {
        return res.status(400).send("O idEmpresa está inválido!");
    }

    Promise.all([
        dashboardModel.ultimasLeiturasRede(idEmpresa),
        dashboardModel.resumoServidoresRede24h(idEmpresa),
        dashboardModel.resumoPorMinutoRede24h(idEmpresa),
        dashboardModel.baselineRedePorHora(idEmpresa),
        dashboardModel.eventosRede24h(idEmpresa)
    ]).then(function (r) {
        var atuais = agruparRedePorMaquina(r[0]);
        var mapaAtual = {};
        atuais.forEach(function (a) { mapaAtual[a.idMaquina] = a; });

        var estadosAtuais = { established: 0, timeWait: 0, closeWait: 0, synRecv: 0, outras: 0 };
        var totalConexoesAtuais = 0;
        var portasAbertasAtuais = 0;
        atuais.forEach(function (s) {
            totalConexoesAtuais += s.conexoes;
            portasAbertasAtuais += s.portas;
            estadosAtuais.established += s.established;
            estadosAtuais.timeWait += s.timeWait;
            estadosAtuais.closeWait += s.closeWait;
            estadosAtuais.synRecv += s.syn;
        });
        var somaEstados = estadosAtuais.established + estadosAtuais.timeWait + estadosAtuais.closeWait + estadosAtuais.synRecv;
        estadosAtuais.outras = Math.max(0, totalConexoesAtuais - somaEstados);

        var mapaServ = {};
        var nomeEmpresa = atuais.length ? atuais[0].empresa : "PeakStack";

        r[1].forEach(function (l) {
            nomeEmpresa = l.empresa || nomeEmpresa;
            var atual = mapaAtual[l.idMaquina];
            var s = mapaServ[l.idMaquina] || (mapaServ[l.idMaquina] = {
                idMaquina: l.idMaquina,
                servidor: l.servidor,
                empresa: l.empresa,
                mediaConexoes: 0,
                picoConexoes: 0,
                picoSyn: 0,
                portasAbertas: atual ? atual.portas : 0,
                portasNovas: 0,
                picoDownload: 0,
                picoUpload: 0,
                errosPacotes: 0,
                descartados: 0,
                qtdAlertas: 0,
                qtdCriticos: 0,
                piorNivel: 0,
                offline: atual ? atual.offline : true
            });

            var media = Number(l.media) || 0;
            var pico = Number(l.pico) || 0;
            var minimo = Number(l.minimo) || 0;
            var soma = Number(l.soma) || 0;
            var delta = Math.max(0, Math.round(pico - minimo));

            if (l.codigo === "total") {
                s.mediaConexoes = Math.round(media);
                s.picoConexoes = Math.round(pico);
            } else if (l.codigo === "syn_recv") {
                s.picoSyn = Math.round(pico);
            } else if (l.codigo === "portas_abertas" && !atual) {
                s.portasAbertas = Math.round(pico);
            } else if (l.codigo === "portas_novas") {
                s.portasNovas = Math.round(soma);
            } else if (l.codigo === "download_mbps") {
                s.picoDownload = Number(pico.toFixed(2));
            } else if (l.codigo === "upload_mbps") {
                s.picoUpload = Number(pico.toFixed(2));
            } else if (l.codigo === "erros") {
                s.errosPacotes = delta;
            } else if (l.codigo === "descartados") {
                s.descartados = delta;
            }

            s.piorNivel = Math.max(s.piorNivel, Number(l.piorNivel) || 0);
            s.qtdAlertas += Number(l.qtdAlertas) || 0;
            s.qtdCriticos += Number(l.qtdCriticos) || 0;
        });

        var servidores = Object.values(mapaServ).map(function (s) {
            if (s.piorNivel >= 2 || s.picoSyn >= LIMITE_SYN_CRITICO) s.status = "Crítico";
            else if (s.piorNivel >= 1 || s.picoSyn >= LIMITE_SYN_ALERTA) s.status = "Alerta";
            else s.status = "Normal";
            return s;
        });

        servidores.sort(function (a, b) {
            return (PESO[b.status] - PESO[a.status]) ||
                   (b.picoSyn - a.picoSyn) ||
                   (b.picoConexoes - a.picoConexoes);
        });

        var baseline = montarBaseline(r[3]);
        var somaTotal = 0;
        var qtdTotal = 0;
        var picoConexoes = null;
        var horaPicoConexoes = null;

        var somaNovas = 0;
        var qtdNovas = 0;
        var picoNovas = null;
        var horaPicoNovas = null;

        var picoSyn = 0;
        var horaPicoSyn = null;
        var portasNovas24h = 0;
        var anomalias = [];

        r[2].forEach(function (row) {
            var val = Number(row.valor) || 0;
            var pico = Number(row.pico) || 0;
            var horaNum = Number(row.hora);

            if (row.codigo === "total") {
                var valArred = Math.round(val);
                somaTotal += valArred;
                qtdTotal++;
                if (picoConexoes === null || valArred > picoConexoes) {
                    picoConexoes = valArred;
                    horaPicoConexoes = row.data_hora;
                }
                var b = baseline.total[horaNum];
                if (b && b.media > 0) {
                    var limite = Math.round(b.media + 2 * b.desvio);
                    if (valArred > limite && limite > 0) {
                        anomalias.push({
                            dataHora: row.data_hora,
                            conexoes: valArred,
                            limite: limite,
                            excessoPercent: Math.round(((valArred - limite) / limite) * 100)
                        });
                    }
                }
            } else if (row.codigo === "novas_conexoes") {
                var novasArred = Math.round(val);
                somaNovas += novasArred;
                qtdNovas++;
                if (picoNovas === null || novasArred > picoNovas) {
                    picoNovas = novasArred;
                    horaPicoNovas = row.data_hora;
                }
            } else if (row.codigo === "syn_recv") {
                var synArred = Math.round(pico);
                if (synArred > picoSyn) {
                    picoSyn = synArred;
                    horaPicoSyn = row.data_hora;
                }
            } else if (row.codigo === "portas_novas") {
                portasNovas24h += Math.round(val);
            }
        });

        var minutosAnomalos = anomalias.length;
        anomalias.sort(function (a, b) { return b.excessoPercent - a.excessoPercent; });
        var topAnomalias = anomalias.slice(0, 10);

        var totalAlertas = 0;
        var totalCriticos = 0;
        var totalErrosPacotes = 0;
        var totalDescartados = 0;
        var servidoresOnline = 0;

        servidores.forEach(function (s) {
            totalAlertas += s.qtdAlertas;
            totalCriticos += s.qtdCriticos;
            totalErrosPacotes += s.errosPacotes;
            totalDescartados += s.descartados;
            if (!s.offline) servidoresOnline++;
        });

        var resumo = {
            totalServidores: servidores.length,
            servidoresOnline: servidoresOnline,
            mediaConexoes: qtdTotal > 0 ? Math.round(somaTotal / qtdTotal) : null,
            picoConexoes: picoConexoes,
            horaPicoConexoes: horaPicoConexoes,
            mediaNovasPorMinuto: qtdNovas > 0 ? Math.round(somaNovas / qtdNovas) : null,
            picoNovasPorMinuto: picoNovas,
            horaPicoNovas: horaPicoNovas,
            picoSyn: picoSyn,
            horaPicoSyn: horaPicoSyn,
            portasAbertasAtuais: portasAbertasAtuais,
            portasNovas24h: portasNovas24h,
            minutosAnomalos: minutosAnomalos,
            totalAlertas: totalAlertas,
            totalCriticos: totalCriticos,
            totalErrosPacotes: totalErrosPacotes,
            totalDescartados: totalDescartados
        };

        var eventos = r[4].map(function (e) {
            return {
                dataHora: e.dataHora,
                servidor: e.servidor,
                componente: e.componente,
                nivel: e.situacao,
                pico: Number(e.pico),
                ocorrencias: Number(e.ocorrencias)
            };
        });

        res.json({
            empresa: nomeEmpresa,
            periodo: "Últimas 24 horas",
            resumo: resumo,
            estadosAtuais: estadosAtuais,
            servidores: servidores,
            eventos: eventos,
            anomalias: topAnomalias,
            diagnostico: montarDiagnostico24h(resumo, servidores)
        });
    }).catch(function (erro) {
        console.log(erro);
        res.status(500).json(erro.sqlMessage || String(erro));
    });
}

function lerEnvPythonFallback() {
    var valores = {};
    try {
        var caminho = path.join(__dirname, "../../../Python/.env");
        if (!fs.existsSync(caminho)) return valores;
        var conteudo = fs.readFileSync(caminho, "utf8");
        conteudo.split(/\r?\n/).forEach(function (linha) {
            var limpa = linha.trim();
            if (!limpa || limpa.startsWith("#")) return;
            var idx = limpa.indexOf("=");
            if (idx === -1) return;
            var chave = limpa.slice(0, idx).trim();
            var valor = limpa.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
            valores[chave] = valor;
        });
    } catch (e) {
        console.log("[Rede] Não foi possível ler Python/.env:", e.message);
    }
    return valores;
}

function obterConfigSlackEnv() {
    var fallback = lerEnvPythonFallback();
    var token = (process.env.SLACK_BOT_TOKEN || process.env.SLACK_TOKEN || fallback.SLACK_BOT_TOKEN || fallback.SLACK_TOKEN || "").trim();
    var canal = (process.env.SLACK_CHANNEL || fallback.SLACK_CHANNEL || "").trim();
    return { token: token, canal: canal };
}

async function resolverCanalSlack(canalBruto, token, signal) {
    var limpo = String(canalBruto || "").trim();
    if (!limpo) return null;
    if (/^[CG][A-Z0-9]+$/.test(limpo)) return limpo;

    var alvo = limpo.replace(/^#/, "").toLowerCase();
    var resposta = await fetch(
        "https://slack.com/api/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=200",
        {
            method: "GET",
            headers: { Authorization: "Bearer " + token },
            signal: signal
        }
    );
    var dados = await resposta.json();
    if (!resposta.ok || dados.ok !== true) {
        throw new Error(dados.error || ("HTTP " + resposta.status));
    }

    var encontrado = (dados.channels || []).find(function (c) {
        return String(c.name || "").toLowerCase() === alvo;
    });
    return encontrado ? encontrado.id : null;
}

async function publicarPdfRedeNoSlack(pdfBuffer, nomeArquivo, comentario, token, canalBruto) {
    var signal = AbortSignal.timeout(20000);
    var canalId = await resolverCanalSlack(canalBruto, token, signal);
    if (!canalId) {
        throw new Error("canal_nao_encontrado");
    }

    var respUploadUrl = await fetch("https://slack.com/api/files.getUploadURLExternal", {
        method: "POST",
        headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
            filename: nomeArquivo,
            length: String(pdfBuffer.length)
        }),
        signal: signal
    });
    var arquivo = await respUploadUrl.json();
    if (!respUploadUrl.ok || arquivo.ok !== true) {
        throw new Error(arquivo.error || ("HTTP " + respUploadUrl.status));
    }
    if (!arquivo.file_id || !arquivo.upload_url || !arquivo.upload_url.startsWith("https://")) {
        throw new Error("upload_url_invalida");
    }

    var respBinario = await fetch(arquivo.upload_url, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: pdfBuffer,
        signal: signal
    });
    if (!respBinario.ok) {
        throw new Error("falha_upload_binario_HTTP_" + respBinario.status);
    }

    var respComplete = await fetch("https://slack.com/api/files.completeUploadExternal", {
        method: "POST",
        headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            files: [{ id: arquivo.file_id, title: nomeArquivo }],
            channel_id: canalId,
            initial_comment: comentario
        }),
        signal: signal
    });
    var resultado = await respComplete.json();
    if (!respComplete.ok || resultado.ok !== true) {
        throw new Error(resultado.error || ("HTTP " + respComplete.status));
    }
    return resultado;
}

async function enviarRelatorioSlack(req, res) {
    var idEmpresa = Number(req.params.idEmpresa);
    if (!idEmpresa || isNaN(idEmpresa)) {
        return res.status(400).json({ mensagem: "O idEmpresa está inválido!" });
    }

    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ mensagem: "Arquivo PDF vazio ou inválido." });
    }

    var configEnv = obterConfigSlackEnv();
    var token = configEnv.token;
    if (!token) {
        return res.status(503).json({ mensagem: "Configure SLACK_BOT_TOKEN nas variáveis de ambiente do servidor." });
    }

    var nomeBruto = req.headers["x-relatorio-arquivo"]
        ? decodeURIComponent(String(req.headers["x-relatorio-arquivo"]))
        : "relatorio_seguranca_rede_24h.pdf";
    var nomeArquivo = nomeBruto.replace(/[^a-zA-Z0-9._-]/g, "_");
    if (!nomeArquivo.toLowerCase().endsWith(".pdf")) nomeArquivo += ".pdf";

    var comentario = req.headers["x-relatorio-comentario"]
        ? decodeURIComponent(String(req.headers["x-relatorio-comentario"]))
        : "Relatório de Segurança de Rede — Últimas 24 horas (PeakStack).";

    try {
        var linhasCanal = await dashboardModel.canalSlackDaEmpresa(idEmpresa);
        var canalDb = linhasCanal && linhasCanal.length ? String(linhasCanal[0].canal || "").trim() : "";
        var canal = canalDb || configEnv.canal;

        if (!canal) {
            return res.status(503).json({ mensagem: "Cadastre um canal do Slack para a empresa na tabela slack ou defina SLACK_CHANNEL." });
        }

        await publicarPdfRedeNoSlack(req.body, nomeArquivo, comentario, token, canal);
        return res.status(200).json({ mensagem: "Relatório enviado para o Slack!" });
    } catch (erro) {
        console.error("[Rede] Falha ao enviar relatório ao Slack:", erro.message || erro);
        var msg = erro.message === "canal_nao_encontrado"
            ? "Canal do Slack não encontrado. Verifique se o bot foi adicionado ao canal."
            : "Não foi possível enviar o relatório para o Slack (" + (erro.message || "erro interno") + ").";
        return res.status(502).json({ mensagem: msg });
    }
}

module.exports = { visaoGeral, detalheMaquina, seguranca, relatorioSeguranca, enviarRelatorioSlack };