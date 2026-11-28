var cpuModel = require("../models/cpuModel");

function idValido(valor) {
    return Number.isInteger(valor) && valor > 0;
}

function buscarDadosBoxplot(req, res) {
    var fkEmpresa = Number(req.params.fkEmpresa);
    var idMaquina = Number(req.params.idMaquina);
    var horaInicial = Number(req.params.horaInicial);

    if (!idValido(fkEmpresa)) {
        return res.status(400).send("fkEmpresa inválido!");
    }
    if (!idValido(idMaquina)) {
        return res.status(400).send("idMaquina inválido!");
    }
    if (![0, 6, 12, 18].includes(horaInicial)) {
        return res.status(400).send("Faixa horária inválida!");
    }

    cpuModel.buscarDadosBoxplot(fkEmpresa, idMaquina, horaInicial)
        .then(function (resultado) {
            var dados = {};
            for (var i = 0; i < 6; i++) {
                dados[horaInicial + i] = [];
            }

            resultado.forEach(function (linha) {
                dados[linha.hora].push(Number(linha.valor));
            });

            res.status(200).json(dados);
        })
        .catch(function (erro) {
            console.log("Erro ao buscar dados do boxplot: ", erro.sqlMessage);
            res.status(500).json(erro.sqlMessage);
        });
}

module.exports = {
    buscarDadosBoxplot
}