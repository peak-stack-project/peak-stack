var express = require("express");
var router = express.Router();

var previsaoController = require("../controllers/previsaoController");

// GET /previsao/disco/:idEmpresa?dias=30
router.get("/disco/:idEmpresa", function (req, res) {
    previsaoController.listarDisco(req, res);
});

// POST /previsao/disco/:idEmpresa/relatorio  { dias: 30 }  -> gera o PDF e envia no Slack
router.post("/disco/:idEmpresa/relatorio", function (req, res) {
    previsaoController.enviarRelatorioDisco(req, res);
});

module.exports = router;
