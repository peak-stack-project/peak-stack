var express = require("express");
var router = express.Router();

var cpuController = require("../controllers/cpuController");

router.get("/boxplot/:fkEmpresa/:idMaquina/:horaInicial", function (req, res) {
    cpuController.buscarDadosBoxplot(req, res);
});

router.get("/kpi/maior-pico/:fkEmpresa/:idMaquina", function (req, res) {
    cpuController.buscarMaiorPico(req, res);
});

router.get("/kpi/mais-estavel/:fkEmpresa/:idMaquina", function (req, res) {
    cpuController.buscarFaixaMaisEstavel(req, res);
});

router.get("/ranking/cpu-elevada/:fkEmpresa/:idMaquina", function (req, res) {
    cpuController.buscarRankingCpuElevada(req, res);
});

router.get("/previsao/:fkEmpresa/:idMaquina", function (req, res) {
    cpuController.buscarMediasPorHora(req, res);
});

router.post("/relatorio/enviar/:fkEmpresa", function (req, res) {
    cpuController.enviarRelatorio(req, res);
});

module.exports = router;