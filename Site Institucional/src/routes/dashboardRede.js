var express = require("express");
var router = express.Router();

var dashboardRedeController = require("../controllers/dashboardRedeController");

router.get("/seguranca/:idEmpresa", function (req, res) {
    dashboardRedeController.seguranca(req, res);
});

router.get("/seguranca/:idEmpresa/relatorio", function (req, res) {
    dashboardRedeController.relatorioSeguranca(req, res);
});

router.post(
    "/seguranca/:idEmpresa/relatorio/slack",
    express.raw({ type: "application/pdf", limit: "15mb" }),
    function (req, res) {
        dashboardRedeController.enviarRelatorioSlack(req, res);
    }
);

module.exports = router;