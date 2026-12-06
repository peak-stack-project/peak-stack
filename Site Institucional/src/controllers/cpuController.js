var cpuModel = require("../models/cpuModel");

function idValido(valor) {
    return Number.isInteger(valor) && valor > 0;
}

function buscarDadosBoxplot(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);
    var horaInicial = Number(req.params.horaInicial);

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }
    if (![0, 6, 12, 18].includes(horaInicial)) {
        return res.status(400).send("Faixa horária inválida!");
    }

    cpuModel.buscarDadosBoxplot(fkEmpresa, idMaquina, horaInicial)
        .then(function (resultado) {
            var dados = {};
            for (var i = 0; i < 6; i++) {
                dados[horaInicial + i] = [];
            }

            resultado.forEach(function (linha) {
                dados[linha.hora].push(Number(linha.valor));
            });

            res.status(200).json(dados);
        })
        .catch(function (erro) {
            console.log("Erro ao buscar dados do boxplot: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

function buscarMaiorPico(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }

    cpuModel.buscarMaiorPico(fkEmpresa, idMaquina)
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(200).json(null);
            }

            res.status(200).json({
                hora_pico: Number(resultado[0].hora_pico),
                maior_utilizacao: Number(resultado[0].maior_utilizacao),
                momento_exato: resultado[0].momento_exato
            });
        })
        .catch(function (erro) {
            console.log("Erro ao buscar maior pico: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

function buscarFaixaMaisEstavel(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }

    cpuModel.buscarFaixaMaisEstavel(fkEmpresa, idMaquina)
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(200).json(null);
            }

            res.status(200).json({
                hora: Number(resultado[0].hora),
                media: Number(resultado[0].media),
                desvio_padrao: Number(resultado[0].desvio_padrao)
            });
        })
        .catch(function (erro) {
            console.log("Erro ao buscar faixa mais estável: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

function buscarRankingCpuElevada(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }

    cpuModel.buscarRankingCpuElevada(fkEmpresa, idMaquina)
        .then(function (resultado) {
            var ranking = resultado.map(function (linha) {
                return {
                    hora: Number(linha.hora),
                    qtd_elevadas: Number(linha.qtd_elevadas)
                };
            });

            res.status(200).json(ranking);
        })
        .catch(function (erro) {
            console.log("Erro ao buscar ranking de CPU elevada: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

function buscarMediasPorHora(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);
    

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }

    cpuModel.buscarMediasPorHora(fkEmpresa, idMaquina)
        .then(function (resultado) {
            var medias = resultado.map(function (linha) {
                return {
                    dia: linha.dia,
                    hora: Number(linha.hora),
                    media_cpu: Number(linha.media_cpu),
                    desvio_hora: Number(linha.desvio_hora)
                };
            });

            res.status(200).json(medias);
        })
        .catch(function (erro) {
            console.log("Erro ao buscar médias por hora: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

const { execFile } = require("child_process");
const path = require("path");

function enviarRelatorio(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);

    if (!idValido(fkEmpresa)) {
        return res.status(400).json({ detalhe: "fkEmpresa inválido!" });
    }
     var script = path.join(__dirname, "../../Python/relatorio_cpu.py");
    var python = process.platform === "win32" ? "python" : "python3";

    execFile(python, [script, "--empresa", String(fkEmpresa)], { timeout: 120000 }, function (erro, stdout, stderr) {
        if (erro) {
            console.log("Erro ao gerar o relatório de CPU: ", stderr || erro.message);
            return res.status(500).json({ detalhe: stderr || erro.message });
        }

        console.log(stdout);
        res.status(200).json({ ok: true });
    });
}

module.exports = {
    buscarDadosBoxplot,
    buscarMaiorPico,
    buscarFaixaMaisEstavel,
    buscarRankingCpuElevada,
    buscarMediasPorHora,
    enviarRelatorio
}