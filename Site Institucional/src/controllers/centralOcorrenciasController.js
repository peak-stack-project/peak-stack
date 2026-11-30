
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

    return { idEmpresa: idEmpresa, idOcorrencia: idOcorrencia };
}

function listar(req, res) {
    var ids = validarIds(req, res);
    if (!ids) return;

    var filtros = {
        prioridade: req.query.prioridade || "Todas",
        situacao: req.query.situacao || "Todas",
        maquina: req.query.maquina || ""
    };

    ocorrenciaModel.sincronizarOcorrencias(ids.idEmpresa)
        .then(function () {
            return Promise.all([
                ocorrenciaModel.resumo(ids.idEmpresa),
                ocorrenciaModel.listarOcorrencias(ids.idEmpresa, filtros),
                ocorrenciaModel.listarServidores(ids.idEmpresa)
            ]);
        })
        .then(function (resultado) {
            res.json({
                resumo: resultado[0][0],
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
                "Verificar tarefas em execução e avaliar a necessidade de distribuir a carga."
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
                "Avaliar a necessidade de encerrar processos desnecessários ou ampliar a memória."
            ]
        };
    }

    if (tipo.includes("rede") || tipo.includes("conex") || tipo.includes("pacote")) {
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
                "Arquivos temporários ou aplicações ocupando espaço excessivo."
            ],
            recomendacoes: [
                "Verificar o espaço disponível no armazenamento.",
                "Avaliar a limpeza de arquivos desnecessários ou a expansão do disco."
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

    ocorrenciaModel.buscarDetalhe(ids.idEmpresa, ids.idOcorrencia)
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(404).json({
                    mensagem: "Ocorrência não encontrada."
                });
            }

            var ocorrencia = resultado[0];

            return ocorrenciaModel.buscarHistorico(ids.idOcorrencia)
                .then(function (historico) {
                    var sugestoes = gerarSugestoes(ocorrencia.tipoComponente);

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
    var statusPermitidos = [
        "Pendente",
        "Em investigação",
        "Resolvida"
    ];

    if (!statusPermitidos.includes(status)) {
        return res.status(400).json({
            mensagem: "Status inválido."
        });
    }

    ocorrenciaModel.buscarOcorrencia(ids.idEmpresa, ids.idOcorrencia)
        .then(function (resultado) {
            if (resultado.length === 0) {
                return res.status(404).json({
                    mensagem: "Ocorrência não encontrada."
                });
            }

            var anterior = resultado[0].status;

            if (anterior === status) {
                return res.json({
                    mensagem: "A ocorrência já possui esse status."
                });
            }

            return ocorrenciaModel.atualizarStatus(
                ids.idEmpresa,
                ids.idOcorrencia,
                status
            ).then(function () {
                return ocorrenciaModel.registrarHistorico(
                    ids.idOcorrencia,
                    "STATUS",
                    anterior,
                    status,
                    "Status alterado de " + anterior + " para " + status + "."
                );
            }).then(function () {
                res.json({
                    mensagem: "Status atualizado com sucesso."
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

function alterarResponsavel(req, res) {
    var ids = validarIds(req, res);
    if (!ids) return;

    var idUsuario = req.body.idUsuario;

    if (idUsuario !== null && idUsuario !== "") {
        idUsuario = Number(idUsuario);

        if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
            return res.status(400).json({
                mensagem: "Responsável inválido."
            });
        }
    } else {
        idUsuario = null;
    }

    Promise.all([
        ocorrenciaModel.buscarOcorrencia(ids.idEmpresa, ids.idOcorrencia),
        ocorrenciaModel.listarUsuarios(ids.idEmpresa)
    ])
        .then(function (resultado) {
            var ocorrencia = resultado[0][0];
            var usuarios = resultado[1];

            if (!ocorrencia) {
                return res.status(404).json({
                    mensagem: "Ocorrência não encontrada."
                });
            }

            var responsavel = null;

            if (idUsuario !== null) {
                responsavel = usuarios.find(function (u) {
                    return Number(u.id) === idUsuario;
                });

                if (!responsavel) {
                    return res.status(400).json({
                        mensagem: "Usuário não pertence a esta empresa."
                    });
                }
            }

            return ocorrenciaModel.atualizarResponsavel(
                ids.idEmpresa,
                ids.idOcorrencia,
                idUsuario
            ).then(function () {
                var descricao = responsavel
                    ? "Responsável definido: " + responsavel.nome + "."
                    : "Responsável removido.";

                return ocorrenciaModel.registrarHistorico(
                    ids.idOcorrencia,
                    "RESPONSAVEL",
                    null,
                    null,
                    descricao
                );
            }).then(function () {
                res.json({
                    mensagem: "Responsável atualizado com sucesso."
                });
            });
        })
        .catch(function (erro) {
            console.log(erro);
            res.status(500).json({
                mensagem: "Erro ao atualizar responsável.",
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
                mensagem: "Erro ao buscar usuários."
            });
        });
}

module.exports = {
    listar,
    detalhe,
    alterarStatus,
    alterarResponsavel,
    usuarios
};
