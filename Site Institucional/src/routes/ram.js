var express = require("express");
var router = express.Router();
var { execFile } = require("child_process");
var fs = require("fs");
var path = require("path");

var ramController = require("../controllers/ramController");

router.get("/servidores/:idEmpresa", function (req, res) {
    ramController.listarServidores(req, res);
});

router.get("/kpis/:idMaquina", function (req, res) {
    ramController.buscarKPIs(req, res);
});

router.get("/historico/:idMaquina", function (req, res) {
    ramController.buscarHistoricoRam(req, res);
});

router.get("/vazamento/:idMaquina", function (req, res) {
    ramController.buscarSerieVazamento(req, res);
});

router.get("/dispersao/:idMaquina", function (req, res) {
    ramController.buscarDispersaoRede(req, res);
});

router.post("/relatorio/enviar", function (req, res) {
    var scriptPath = path.join(__dirname, "../../../Python/relatorio_ram.py");
    var candidatos = [
        path.join(__dirname, "../../../Python/venv/Scripts/python.exe"),
        path.join(__dirname, "../../../Python/venv/bin/python3"),
        path.join(__dirname, "../../../Python/venv/bin/python")
    ];
    var pythonBin = candidatos.find(function (p) { return fs.existsSync(p); }) || (process.platform === "win32" ? "python" : "python3");

    execFile(pythonBin, [scriptPath], { env: { ...process.env, PYTHONIOENCODING: "utf-8" } }, function (erro, stdout, stderr) {
        if (erro) {
            console.error("Erro ao executar relatório RAM:", stderr || erro.message);
            return res.status(500).json({ mensagem: "Erro ao enviar relatório.", detalhe: stderr || erro.message });
        }
        console.log(stdout);
        res.status(200).json({ mensagem: "Relatório enviado com sucesso!" });
    });
});

module.exports = router;