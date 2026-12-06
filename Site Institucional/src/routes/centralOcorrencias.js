
var express = require("express");
var router = express.Router();

var centralOcorrenciasController =
    require("../controllers/centralOcorrenciasController");

router.get("/detalhe/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.detalhe(req, res);
});

router.get("/usuarios/:idEmpresa", function (req, res) {
    centralOcorrenciasController.usuarios(req, res);
});

router.get("/:idEmpresa", function (req, res) {
    centralOcorrenciasController.listar(req, res);
});

router.post("/relatorio-slack/:idEmpresa", function (req, res) {
    centralOcorrenciasController.enviarRelatorioSlack(req, res);
});

router.put("/status/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.alterarStatus(req, res);
});

router.put("/responsavel/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.alterarResponsavel(req, res);
});

module.exports = router;
