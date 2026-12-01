var previsaoModel = require("../models/previsaoModel");
var { execFile } = require("child_process");
var fs = require("fs");
var path = require("path");
var { analisarServidor, ordenarPorUrgencia } = require("../routes/saturacaoService");

var PERIODOS_VALIDOS = [7, 15, 30, 60, 90];

function listarDisco(req, res) {
    var idEmpresa = parseInt(req.params.idEmpresa, 10);
    var dias = parseInt(req.query.dias, 10);

    if (!Number.isInteger(idEmpresa) || idEmpresa <= 0) {
        return res.status(400).json("O idEmpresa está indefinido ou é inválido!");
    }
    if (PERIODOS_VALIDOS.indexOf(dias) === -1) dias = 30;

    previsaoModel.buscarMediaDiariaDisco(idEmpresa, dias)
        .then(function (linhas) {
            // agrupa as linhas (uma por máquina/dia) por máquina
            var porMaquina = {};
            var ordem = [];
            linhas.forEach(function (l) {
                if (!porMaquina[l.idMaquina]) {
                    porMaquina[l.idMaquina] = { id: l.idMaquina, nome: l.nomeMaquina, linhas: [] };
                    ordem.push(l.idMaquina);
                }
                if (l.dia) porMaquina[l.idMaquina].linhas.push({ dia: l.dia, uso: l.uso });
            });

            var servidores = ordenarPorUrgencia(ordem.map(function (id) {
                return analisarServidor(porMaquina[id], dias);
            }));

            res.status(200).json({ periodo: dias, geradoEm: new Date().toISOString(), servidores: servidores });
        })
        .catch(function (erro) {
            console.log("Erro ao calcular a previsão de saturação:", erro.sqlMessage || erro);
            res.status(500).json(erro.sqlMessage || String(erro));
        });
}

// POST /previsao/disco/:idEmpresa/relatorio  body: { dias }
// Roda o Python/relatorio_disco.py, que gera o PDF e envia para o Slack.
// No Slack o PDF chega com pré-visualização; quem recebe decide se baixa.
function enviarRelatorioDisco(req, res) {
    var idEmpresa = parseInt(req.params.idEmpresa, 10);
    var dias = parseInt(req.body && req.body.dias, 10);

    if (!Number.isInteger(idEmpresa) || idEmpresa <= 0) {
        return res.status(400).json({ mensagem: "O idEmpresa está indefinido ou é inválido!" });
    }
    if (PERIODOS_VALIDOS.indexOf(dias) === -1) dias = 30;

    var pastaPython = path.join(__dirname, "../../../Python");
    var script = path.join(pastaPython, "relatorio_disco.py");
    var candidatos = [
        path.join(pastaPython, "venv/Scripts/python.exe"),
        path.join(pastaPython, "venv/bin/python3"),
        path.join(pastaPython, "venv/bin/python")
    ];
    var python = candidatos.find(function (p) { return fs.existsSync(p); }) ||
        (process.platform === "win32" ? "python" : "python3");

    // argumentos em lista (sem montar string de comando) e já validados acima
    execFile(python, [script, "--empresa", String(idEmpresa), "--dias", String(dias)],
        { env: { ...process.env, PYTHONIOENCODING: "utf-8" }, timeout: 60000 },
        function (erro, stdout, stderr) {
            if (erro) {
                console.log("Erro ao gerar/enviar o relatório de disco:", stderr || erro.message);
                var semMaquinas = erro.code === 2;
                return res.status(semMaquinas ? 404 : 500).json({
                    mensagem: semMaquinas
                        ? "Nenhuma máquina com disco ativo para gerar o relatório."
                        : "Não foi possível enviar o relatório para o Slack."
                });
            }
            console.log(stdout);
            res.status(200).json({ mensagem: "Relatório enviado para o Slack!" });
        });
}

module.exports = { listarDisco, enviarRelatorioDisco };