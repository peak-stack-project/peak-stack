var idEmpresa = sessionStorage.getItem("ID_EMPRESA") ||
    sessionStorage.getItem("idEmpresa") ||
    sessionStorage.ID_EMPRESA ||
    "1";

var ocorrenciaSelecionada = null;

var filtroPrioridade = "Todas";
var filtroSituacao = "Todas";
var filtroMaquina = "Todos";

var API = "/centralOcorrencias";

document.addEventListener("DOMContentLoaded", function () {
    if (!idEmpresa) {
        console.error("ID da empresa não encontrado na sessão.");
        document.getElementById("mensagem_vazia").textContent =
            "Não foi possível identificar a empresa.";
        document.getElementById("mensagem_vazia").hidden = false;
        return;
    }

    configurarFiltros();
    configurarAcoes();
    carregarResponsaveis();
    carregarOcorrencias();

    setInterval(carregarOcorrencias, 30000);
});

function requisicao(url, metodo, dados) {
    var configuracao = {
        method: metodo || "GET",
        headers: {
            "Content-Type": "application/json"
        }
    };

    if (dados) {
        configuracao.body = JSON.stringify(dados);
    }

    return fetch(url, configuracao).then(function (resposta) {
        return resposta.text().then(function (texto) {
            var dadosResposta = null;

            try {
                dadosResposta = texto ? JSON.parse(texto) : {};
            } catch (e) {
                throw new Error(
                    "Erro inesperado do servidor (HTTP " + resposta.status + ")."
                );
            }

            if (!resposta.ok) {
                throw new Error(
                    dadosResposta.mensagem || "Erro na comunicação com o servidor."
                );
            }

            return dadosResposta;
        });
    });
}

function configurarFiltros() {
    document.querySelectorAll("#filtro_prioridade .oc_filtro")
        .forEach(function (botao) {
            botao.addEventListener("click", function () {
                document.querySelectorAll("#filtro_prioridade .oc_filtro")
                    .forEach(function (item) {
                        item.classList.remove("ativo");
                        item.setAttribute("aria-pressed", "false");
                    });

                botao.classList.add("ativo");
                botao.setAttribute("aria-pressed", "true");

                filtroPrioridade = botao.dataset.value;
                carregarOcorrencias();
            });
        });

    document.getElementById("filtro_situacao")
        .addEventListener("change", function () {
            filtroSituacao = this.value;
            carregarOcorrencias();
        });

    document.getElementById("filtro_servidor")
        .addEventListener("change", function () {
            filtroMaquina = this.value;
            carregarOcorrencias();
        });
}

function carregarOcorrencias() {
    var parametros = new URLSearchParams();

    parametros.append("prioridade", filtroPrioridade);
    parametros.append("situacao", filtroSituacao);
    parametros.append(
        "maquina",
        filtroMaquina === "Todos" ? "" : filtroMaquina
    );

    requisicao(
        API + "/" + idEmpresa + "?" + parametros.toString(),
        "GET"
    )
        .then(function (dados) {
            atualizarIndicadores(dados.resumo);
            preencherServidores(dados.servidores);
            renderizarOcorrencias(dados.ocorrencias);

            document.getElementById("ultima_atualizacao").textContent = "agora";

            if (ocorrenciaSelecionada) {
                var aindaExiste = dados.ocorrencias.some(function (item) {
                    return Number(item.idOcorrencia) ===
                        Number(ocorrenciaSelecionada);
                });

                if (aindaExiste) {
                    carregarDetalhe(ocorrenciaSelecionada);
                } else {
                    ocorrenciaSelecionada = null;
                    limparDetalhes();
                }
            } else if (dados.ocorrencias.length > 0) {
                selecionarOcorrencia(dados.ocorrencias[0].idOcorrencia);
            } else {
                limparDetalhes();
            }
        })
        .catch(function (erro) {
            console.error(erro);
            document.getElementById("mensagem_vazia").textContent =
                erro.message;
            document.getElementById("mensagem_vazia").hidden = false;
        });
}

function atualizarIndicadores(resumo) {
    resumo = resumo || {};

    document.getElementById("total_abertas").textContent =
        resumo.abertas || 0;

    document.getElementById("total_criticas").textContent =
        resumo.criticas || 0;

    document.getElementById("total_investigacao").textContent =
        resumo.investigacao || 0;

    document.getElementById("total_resolvidas").textContent =
        resumo.resolvidas || 0;
}

function preencherServidores(servidores) {
    var select = document.getElementById("filtro_servidor");
    var valorAtual = select.value;

    select.innerHTML = '<option value="Todos">Todos os servidores</option>';

    servidores.forEach(function (servidor) {
        var option = document.createElement("option");

        option.value = servidor.id;
        option.textContent = servidor.nome;

        select.appendChild(option);
    });

    var existe = Array.from(select.options).some(function (option) {
        return option.value === valorAtual;
    });

    select.value = existe ? valorAtual : "Todos";

    if (!existe) {
        filtroMaquina = "Todos";
    }
}

function obterClassePrioridade(prioridade) {
    var p = String(prioridade || "P4").toLowerCase();
    if (p === "p1" || p === "p2" || p === "p3" || p === "p4") {
        return "prioridade-" + p;
    }
    return "prioridade-p4";
}

function renderizarOcorrencias(ocorrencias) {
    var tbody = document.getElementById("lista_ocorrencias");
    var mensagem = document.getElementById("mensagem_vazia");

    tbody.innerHTML = "";

    document.getElementById("contador_resultados").textContent =
        ocorrencias.length + (ocorrencias.length === 1
            ? " ocorrência"
            : " ocorrências");

    if (ocorrencias.length === 0) {
        mensagem.hidden = false;
        return;
    }

    mensagem.hidden = true;

    ocorrencias.forEach(function (item) {
        var linha = document.createElement("tr");

        linha.style.cursor = "pointer";

        if (Number(item.idOcorrencia) === Number(ocorrenciaSelecionada)) {
            linha.classList.add("selecionada");
        }

        var prioridade = document.createElement("td");
        var badge = document.createElement("span");

        badge.className = "oc_badge " + obterClassePrioridade(item.prioridade);
        badge.textContent = item.prioridade || "P4";
        prioridade.appendChild(badge);

        var servidor = document.createElement("td");
        servidor.textContent = item.servidor;

        var descricao = document.createElement("td");
        descricao.textContent = item.descricao || "Sem descrição";

        var situacao = document.createElement("td");
        situacao.textContent = item.situacao;

        var aberta = document.createElement("td");
        aberta.textContent = formatarData(item.aberta);

        linha.appendChild(prioridade);
        linha.appendChild(servidor);
        linha.appendChild(descricao);
        linha.appendChild(situacao);
        linha.appendChild(aberta);

        linha.addEventListener("click", function () {
            selecionarOcorrencia(item.idOcorrencia);
        });

        tbody.appendChild(linha);
    });
}

function selecionarOcorrencia(id) {
    ocorrenciaSelecionada = id;
    carregarOcorrenciasSemSelecao();
    carregarDetalhe(id);
}

function carregarOcorrenciasSemSelecao() {
    var parametros = new URLSearchParams();

    parametros.append("prioridade", filtroPrioridade);
    parametros.append("situacao", filtroSituacao);
    parametros.append(
        "maquina",
        filtroMaquina === "Todos" ? "" : filtroMaquina
    );

    requisicao(
        API + "/" + idEmpresa + "?" + parametros.toString(),
        "GET"
    ).then(function (dados) {
        renderizarOcorrencias(dados.ocorrencias);
    }).catch(function (erro) {
        console.error(erro);
    });
}

function carregarDetalhe(id) {
    requisicao(
        API + "/detalhe/" + idEmpresa + "/" + id,
        "GET"
    )
        .then(function (dados) {
            renderizarDetalhe(dados);
        })
        .catch(function (erro) {
            console.error(erro);
        });
}

function renderizarDetalhe(dados) {
    var o = dados.ocorrencia;
    var m = dados.metricas;

    document.getElementById("detalhe_servidor").textContent =
        o.servidor;

    var badge = document.getElementById("detalhe_prioridade");
    var prioDetalhe = o.prioridade ||
        (o.gravidade === "Crítico" ? "P1" : (o.gravidade === "Alerta" ? "P2" : "P3"));

    badge.textContent = prioDetalhe;
    badge.className = "oc_badge " + obterClassePrioridade(prioDetalhe);

    document.getElementById("detalhe_cpu").textContent =
        formatarMetrica(m.cpu, "%");

    document.getElementById("detalhe_ram").textContent =
        formatarMetrica(m.ram, "%");

    document.getElementById("detalhe_pacotes").textContent =
        formatarMetrica(m.pacotes, "");

    document.getElementById("detalhe_latencia").textContent =
        formatarMetrica(m.latencia, " ms");

    document.getElementById("detalhe_justificativa").textContent =
        o.descricao || "Sem justificativa cadastrada.";

    preencherLista("detalhe_causas", dados.causas);
    preencherLista("detalhe_recomendacoes", dados.recomendacoes);

    var historico = document.getElementById("detalhe_historico");
    if (historico) {
        if (dados.historico.length === 0) {
            historico.textContent = "Sem alterações registradas.";
        } else {
            historico.textContent = dados.historico.map(function (evento) {
                return formatarData(evento.dt_hr) + " — " + evento.descricao;
            }).join("\n");
        }
    }

    var selectResponsavel = document.getElementById("responsavel_ocorrencia");
    if (selectResponsavel) {
        var idResponsavel = "";
        if (o.responsavel) {
            var opcao = Array.from(selectResponsavel.options).find(function (item) {
                return item.textContent === o.responsavel;
            });
            if (opcao) idResponsavel = opcao.value;
        }
        selectResponsavel.value = idResponsavel;
    }
}

function preencherLista(id, itens) {
    var lista = document.getElementById(id);
    lista.innerHTML = "";
    itens.forEach(function (texto) {
        var item = document.createElement("li");
        item.textContent = texto;
        lista.appendChild(item);
    });
}

function limparDetalhes() {
    document.getElementById("detalhe_servidor").textContent = "Selecione uma ocorrência";
    document.getElementById("detalhe_prioridade").textContent = "--";
    document.getElementById("detalhe_prioridade").className = "oc_badge";

    ["detalhe_cpu", "detalhe_ram", "detalhe_pacotes", "detalhe_latencia"]
        .forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.textContent = "--";
        });

    document.getElementById("detalhe_justificativa").textContent =
        "Selecione uma linha da tabela para visualizar os detalhes.";
    document.getElementById("detalhe_causas").innerHTML = "";
    document.getElementById("detalhe_recomendacoes").innerHTML = "";

    var historico = document.getElementById("detalhe_historico");
    if (historico) historico.textContent = "Sem eventos registrados.";

    var selectResponsavel = document.getElementById("responsavel_ocorrencia");
    if (selectResponsavel) selectResponsavel.value = "";
}

function carregarResponsaveis() {
    var select = document.getElementById("responsavel_ocorrencia");
    if (!select) return;

    requisicao(API + "/usuarios/" + idEmpresa, "GET")
        .then(function (usuarios) {
            select.innerHTML = '<option value="">Responsável ▾</option>';
            usuarios.forEach(function (usuario) {
                var option = document.createElement("option");
                option.value = usuario.id;
                option.textContent = usuario.nome;
                select.appendChild(option);
            });
        })
        .catch(function (erro) {
            console.error(erro);
        });
}

function alterarStatus(status) {
    if (!ocorrenciaSelecionada) {
        mostrarFeedback("Selecione uma ocorrência primeiro.");
        return;
    }
    requisicao(API + "/status/" + idEmpresa + "/" + ocorrenciaSelecionada, "PUT", { status: status })
        .then(function (resposta) {
            mostrarFeedback(resposta.mensagem);
            carregarOcorrencias();
        })
        .catch(function (erro) {
            mostrarFeedback(erro.message);
        });
}

function alterarResponsavel(idUsuario) {
    if (!ocorrenciaSelecionada) {
        mostrarFeedback("Selecione uma ocorrência primeiro.");
        return;
    }
    requisicao(API + "/responsavel/" + idEmpresa + "/" + ocorrenciaSelecionada, "PUT", { idUsuario: idUsuario })
        .then(function (resposta) {
            mostrarFeedback(resposta.mensagem);
            carregarDetalhe(ocorrenciaSelecionada);
        })
        .catch(function (erro) {
            mostrarFeedback(erro.message);
        });
}

function mostrarFeedback(mensagem, isErro) {
    var feedback = document.getElementById("feedback_acao");
    if (!feedback) return;

    feedback.textContent = mensagem;
    feedback.classList.toggle("erro", Boolean(isErro));

    setTimeout(function () {
        feedback.textContent = "";
        feedback.classList.remove("erro");
    }, 5000);
}

function formatarMetrica(valor, unidade) {
    if (valor === null || valor === undefined) return "--";
    return Number(valor).toFixed(2) + unidade;
}

function formatarData(data) {
    if (!data) return "--";
    var dataTratada = String(data).replace(" ", "T");
    var dataObj = new Date(dataTratada);
    if (isNaN(dataObj.getTime())) return data;
    return dataObj.toLocaleString("pt-BR");
}
function configurarAcoes() {
    var btnInvestigar = document.getElementById("btn_investigar");
    if (btnInvestigar) {
        btnInvestigar.addEventListener("click", function () {
            alterarStatus("Em investigação");
        });
    }

    var btnResolver = document.getElementById("btn_resolver");
    if (btnResolver) {
        btnResolver.addEventListener("click", function () {
            alterarStatus("Resolvida");
        });
    }

    var selectResponsavel = document.getElementById("responsavel_ocorrencia");
    if (selectResponsavel) {
        selectResponsavel.addEventListener("change", function () {
            alterarResponsavel(this.value);
        });
    }

    var btnSlack = document.getElementById("btn_relatorio_slack");
    if (btnSlack) {
        btnSlack.addEventListener("click", function () {
            btnSlack.disabled = true;
            btnSlack.textContent = "Enviando...";

            requisicao(API + "/relatorio-slack/" + idEmpresa, "POST", {
                idOcorrencia: ocorrenciaSelecionada,
                idMaquina: filtroMaquina === "Todos" ? null : filtroMaquina,
                prioridade: filtroPrioridade,
                situacao: filtroSituacao
            })
                .then(function (resposta) {
                    mostrarFeedback(resposta.mensagem, false);
                })
                .catch(function (erro) {
                    mostrarFeedback(erro.message, true);
                })
                .finally(function () {
                    btnSlack.disabled = false;
                    btnSlack.textContent = "Enviar relatório Slack";
                });
        });
    }
}
