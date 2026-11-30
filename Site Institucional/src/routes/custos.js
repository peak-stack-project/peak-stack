const router = require("express").Router();
const controller = require("../controllers/custosController");

router.get("/monitoramento", controller.consultar);
router.get("/relatorio.pdf", controller.baixarRelatorio);

module.exports = router;
