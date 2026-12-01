
var express = require("express");
var router = express.Router();

var centralOcorrenciasController =
    require("../controllers/centralOcorrenciasController");

router.get("/:idEmpresa", function (req, res) {
    centralOcorrenciasController.listar(req, res);
});

router.get("/detalhe/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.detalhe(req, res);
});

router.get("/usuarios/:idEmpresa", function (req, res) {
    centralOcorrenciasController.usuarios(req, res);
});

router.put("/status/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.alterarStatus(req, res);
});

router.put("/responsavel/:idEmpresa/:idOcorrencia", function (req, res) {
    centralOcorrenciasController.alterarResponsavel(req, res);
});

module.exports = router;
