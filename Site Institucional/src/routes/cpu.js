var express = require("express");
var router = express.Router();

var cpuController = require("../controllers/cpuController");

router.get("/boxplot/:fkEmpresa/:idMaquina/:horaInicial", function (req, res) {
    cpuController.buscarDadosBoxplot(req, res);
});

module.exports = router;