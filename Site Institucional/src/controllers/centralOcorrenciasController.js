var ocorrenciaModel = require("../models/centralOcorrenciasModel");

function validarIds(req, res) {
    var idEmpresa = Number(req.params.idEmpresa);
    var idOcorrencia = req.params.idOcorrencia
        ? Number(req.params.idOcorrencia)
        : null;

    if (!Number.isInteger(idEmpresa) || idEmpresa <= 0) {
        res.status(400).json({ mensagem: "Empresa inválida." });
        return null;
    }

    if (
        idOcorrencia !== null &&
        (!Number.isInteger(idOcorrencia) || idOcorrencia <= 0)
    ) {
        res.status(400).json({ mensagem: "Ocorrência inválida." });
        return null;
    }

    return {
        idEmpresa: idEmpresa,
        idOcorrencia: idOcorrencia
    };
}

function listar(req, res) {
    var ids = validarIds(req, res);

    if (!ids) return;

    var filtros = {
        prioridade: req.query.prioridade || "Todas",
        situacao: req.query.situacao || "Todas",
        maquina: req.query.maquina || ""
    };

    Promise.all([
        ocorrenciaModel.resumo(ids.idEmpresa),
        ocorrenciaModel.listarOcorrencias(ids.idEmpresa, filtros),
        ocorrenciaModel.listarServidores(ids.idEmpresa)
    ])
        .then(function (resultado) {
            res.json({
                resumo: resultado[0][0] || {
                    abertas: 0,
                    criticas: 0,
                    investigacao: 0,
                    resolvidas: 0
                },
                ocorrencias: resultado[1],
                servidores: resultado[2]
            });
        })
        .catch(function (erro) {
            console.log(erro);

            res.status(500).json({
                mensagem: "Erro ao carregar ocorrências.",
                erro: erro.sqlMessage || String(erro)
            });
        });
}

function gerarSugestoes(tipo) {
    tipo = String(tipo || "").toLowerCase();

    if (tipo.includes("cpu")) {
        return {
            causas: [
                "Processos consumindo muitos recursos do processador.",
                "Picos de processamento ou excesso de tarefas simultâneas."
            ],
            recomendacoes: [
                "Identificar os processos com maior consumo de CPU.",
                "Verificar tarefas em execução e avaliar a distribuição da carga."
            ]
        };
    }

    if (tipo.includes("ram")) {
        return {
            causas: [
                "Aplicações utilizando grande quantidade de memória.",
                "Possível acúmulo de processos ou consumo excessivo de RAM."
            ],
            recomendacoes: [
                "Verificar os processos com maior consumo de memória.",
                "Avaliar a necessidade de encerrar processos desnecessários."
            ]
        };
    }

    if (
        tipo.includes("rede") ||
        tipo.includes("conex") ||
        tipo.includes("pacote")
    ) {
        return {
            causas: [
                "Instabilidade na comunicação de rede.",
                "Possível congestionamento ou perda de pacotes."
            ],
            recomendacoes: [
                "Verificar a conectividade e a estabilidade da rede.",
                "Analisar erros, pacotes descartados e conexões simultâneas."
            ]
        };
    }

    if (tipo.includes("disco")) {
        return {
            causas: [
                "Armazenamento próximo da capacidade máxima.",
                "Arquivos ou aplicações ocupando espaço excessivo."
            ],
            recomendacoes: [
                "Verificar o espaço disponível no armazenamento.",
                "Avaliar a limpeza de arquivos desnecessários."
            ]
        };
    }

    return {
        causas: [
            "O componente monitorado apresentou um valor fora do limite configurado.",
            "Pode existir uma alteração temporária ou persistente no comportamento do servidor."
        ],
        recomendacoes: [
            "Verificar as últimas leituras do componente.",
            "Acompanhar o comportamento do servidor e investigar a origem do alerta."
        ]
    };
}

function detalhe(req, res) {
    var ids = validarIds(req, res);

    if (!ids) return;

    ocorrenciaModel.buscarDetalhe(
        ids.idEmpresa,
        ids.idOcorrencia
    )
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(404).json({
                    mensagem: "Ocorrência não encontrada."
                });
            }

            var ocorrencia = resultado[0];

            return ocorrenciaModel.buscarHistorico(
                ids.idEmpresa,
                ids.idOcorrencia
            ).then(function (historico) {
                var sugestoes = gerarSugestoes(
                    ocorrencia.tipoComponente
                );

                res.json({
                    ocorrencia: ocorrencia,

                    metricas: {
                        cpu: ocorrencia.cpu,
                        ram: ocorrencia.ram,
                        pacotes: ocorrencia.pacotes,
                        latencia: ocorrencia.latencia,
                        reqs: null,
                        sla: null
                    },

                    causas: sugestoes.causas,
                    recomendacoes: sugestoes.recomendacoes,
                    historico: historico
                });
            });
        })
        .catch(function (erro) {
            console.log(erro);

            res.status(500).json({
                mensagem: "Erro ao carregar detalhes.",
                erro: erro.sqlMessage || String(erro)
            });
        });
}

function alterarStatus(req, res) {
    var ids = validarIds(req, res);

    if (!ids) return;

    var status = req.body.status;
    var consciente;

    if (status === "Pendente") {
        consciente = 0;
    } else if (
        status === "Reconhecida" ||
        status === "Em investigação"
    ) {
        consciente = 1;
    } else if (status === "Resolvida") {
        consciente = 2;
    } else {
        return res.status(400).json({
            mensagem: "Status inválido. Utilize Pendente, Em investigação ou Resolvida."
        });
    }

    ocorrenciaModel.buscarOcorrencia(
        ids.idEmpresa,
        ids.idOcorrencia
    )
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(404).json({
                    mensagem: "Ocorrência não encontrada."
                });
            }

            return ocorrenciaModel.atualizarReconhecimento(
                ids.idEmpresa,
                ids.idOcorrencia,
                consciente
            ).then(function () {
                res.json({
                    mensagem: "Status atualizado para " + status + ".",
                    consciente: consciente
                });
            });
        })
        .catch(function (erro) {
            console.log(erro);

            res.status(500).json({
                mensagem: "Erro ao atualizar o status.",
                erro: erro.sqlMessage || String(erro)
            });
        });
}

function usuarios(req, res) {
    var ids = validarIds(req, res);

    if (!ids) return;

    ocorrenciaModel.listarUsuarios(ids.idEmpresa)
        .then(function (resultado) {
            res.json(resultado);
        })
        .catch(function (erro) {
            console.log(erro);

            res.status(500).json({
                mensagem: "Erro ao listar usuários.",
                erro: erro.sqlMessage || String(erro)
            });
        });
}

function alterarResponsavel(req, res) {
    var ids = validarIds(req, res);

    if (!ids) return;

    ocorrenciaModel.atualizarReconhecimento(
        ids.idEmpresa,
        ids.idOcorrencia,
        1
    )
        .then(function () {
            res.json({
                mensagem: "Responsável atribuído e ocorrência colocada em investigação."
            });
        })
        .catch(function (erro) {
            console.log(erro);

            res.status(500).json({
                mensagem: "Erro ao atribuir responsável.",
                erro: erro.sqlMessage || String(erro)
            });
        });
}

module.exports = {
    listar,
    detalhe,
    alterarStatus,
    usuarios,
    alterarResponsavel
};
