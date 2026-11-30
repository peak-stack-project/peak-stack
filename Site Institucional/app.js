// var ambiente_processo = 'producao';
var ambiente_processo = 'desenvolvimento';

var caminho_env = ambiente_processo === 'producao' ? '.env' : '.env.dev';
// Acima, temos o uso do operador ternário para definir o caminho do arquivo .env
// A sintaxe do operador ternário é: condição ? valor_se_verdadeiro : valor_se_falso

require("dotenv").config({ path: caminho_env });

var express = require("express");
var cors = require("cors");
var path = require("path");
var PORTA_APP = process.env.APP_PORT;
var HOST_APP = process.env.APP_HOST;

var app = express();

var indexRouter = require("./src/routes/index");
var usuarioRouter = require("./src/routes/usuarios");
var cpuRouter = require("./src/routes/cpu");
var empresaRouter = require("./src/routes/empresas");
var avisosRouter = require("./src/routes/avisos");
var medidasRouter = require("./src/routes/medidas");
var vitrineRouter = require("./src/routes/vitrine");
var recuperacaoRoutes = require("./src/routes/recuperacaoRoutes");
var maquinasRoutes = require("./src/routes/maquinas");
var alertaRoutes = require("./src/routes/alerta");
var ramRouter = require("./src/routes/ram");
var dashboardRoutes = require("./src/routes/dashboard");
var dashboardRedeRoutes = require("./src/routes/dashboardRede");
var custosRouter = require("./src/routes/custos");
var custosAcumulados = require("./src/models/custos/custosModel");
var previsaoSaturacaoRouter = require("./src/routes/previsao");
var centralOcorrencias = require("./src/routes/centralOcorrencias");


app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

app.use(cors());

app.use("/", indexRouter);
app.use("/usuarios", usuarioRouter);
app.use("/cpu", cpuRouter);
app.use("/empresas", empresaRouter);
app.use("/avisos", avisosRouter);
app.use("/medidas", medidasRouter);
app.use("/vitrine", vitrineRouter);
app.use("/recuperacao", recuperacaoRoutes);
app.use("/maquinas", maquinasRoutes);
app.use("/alerta", alertaRoutes);
app.use("/ram", ramRouter);
app.use("/dashboard", dashboardRoutes);
app.use("/custos", custosRouter);
app.use("/dashboard", dashboardRedeRoutes);
app.use("/previsao", previsaoSaturacaoRouter);
app.use("/centralOcorrencias", centralOcorrencias);


app.listen(PORTA_APP, function () {
    custosAcumulados.iniciar();
    console.log(`
    ##   ##  ######   #####             ####       ##     ######     ##              ##  ##    ####    ######  
    ##   ##  ##       ##  ##            ## ##     ####      ##      ####             ##  ##     ##         ##  
    ##   ##  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##        ##   
    ## # ##  ####     #####    ######   ##  ##   ######     ##     ######   ######   ##  ##     ##       ##    
    #######  ##       ##  ##            ##  ##   ##  ##     ##     ##  ##            ##  ##     ##      ##     
    ### ###  ##       ##  ##            ## ##    ##  ##     ##     ##  ##             ####      ##     ##      
    ##   ##  ######   #####             ####     ##  ##     ##     ##  ##              ##      ####    ######  
    \n\n\n                                                                                                 
    Servidor do seu site já está rodando! Acesse o caminho a seguir para visualizar .: http://${HOST_APP}:${PORTA_APP} :. \n\n
    Você está rodando sua aplicação em ambiente de .:${process.env.AMBIENTE_PROCESSO}:. \n\n
    \tSe .:desenvolvimento:. você está se conectando ao banco local. \n
    \tSe .:producao:. você está se conectando ao banco remoto. \n\n
    \t\tPara alterar o ambiente, comente ou descomente as linhas 1 ou 2 no arquivo 'app.js'\n\n`);
});
