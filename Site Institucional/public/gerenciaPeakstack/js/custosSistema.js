const texto = (id, valor) => {
    const elemento = document.getElementById(id);
    if (elemento) elemento.textContent = valor ?? '—';
};
const camposInstancia = {
    tipoInstancia: 'tipo', regiaoInstancia: 'regiao', zonaInstancia: 'zona_disponibilidade',
    imagemInstancia: 'imagem_id', arquiteturaInstancia: 'arquitetura',
    plataformaInstancia: 'plataforma', estadoInstancia: 'estado', tenancyInstancia: 'tenancy',
    cicloVidaInstancia: 'ciclo_vida', operacaoInstancia: 'operacao_uso'
};
let encerrado = false;
let emAndamento = false;
let temporizador;
let requisicao;
let graficoBarras;
let graficoPrevisao;
let cotacao;
let proximaConsultaCotacao = 0;
const formatoDolar = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
const formatoReal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 6 });

function moeda(valor, duasCasas = false) {
    if (valor == null || !Number.isFinite(valor)) return '—';
    const formato = cotacao ? formatoReal : formatoDolar;
    const valorFormatado = duasCasas
        ? valor.toLocaleString('pt-BR', {
            style: 'currency', currency: cotacao ? 'BRL' : 'USD',
            minimumFractionDigits: 2, maximumFractionDigits: 2
        })
        : formato.format(valor);
    return `~${valorFormatado}`;
}

function converterValor(valor) {
    if (valor == null) return null;
    const convertido = Number(valor) * (cotacao?.taxa ?? 1);
    return Number.isFinite(convertido) ? convertido : null;
}
function duracao(valor) {
    const segundos = Math.max(0, Number(valor) || 0);
    if (segundos > 0 && segundos < 3600) return 'Menos de 1 h';
    const horas = Math.floor(segundos / 3600);
    const dias = Math.floor(horas / 24);
    return `${dias} ${dias === 1 ? 'dia' : 'dias'} e ${horas % 24} h`;
}

function prepararGraficos() {
    if (typeof Chart !== 'function') return false;
    const opcoes = {
        responsive: true, maintainAspectRatio: false,
        plugins: { tooltip: { callbacks: { label: contexto => `${contexto.dataset.label}: ${moeda(contexto.raw)}` } } },
        scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { callback: valor => moeda(valor) } } }
    };
    if (!graficoBarras) graficoBarras = new Chart(document.getElementById('graficoComponentes'), {
        type: 'bar', data: { labels: ['Rede'], datasets: [{ label: 'Acumulado observado', data: [null],
            backgroundColor: ['#3977d4', '#f2ad19', '#21836e'], borderRadius: 4, maxBarThickness: 54 }] },
        options: { ...opcoes, plugins: { ...opcoes.plugins, legend: { display: false } } }
    });
    if (!graficoPrevisao) graficoPrevisao = new Chart(document.getElementById('graficoPrevisao'), {
        type: 'line', data: { labels: [], datasets: [
            { label: 'Histórico de dias encerrados', data: [], borderColor: '#3977d4', pointRadius: 2, spanGaps: false },
            { label: 'Previsão', data: [], borderColor: '#f2ad19', borderDash: [6, 4], pointRadius: 2, spanGaps: false }
        ] }, options: opcoes
    });
    return true;
}

function limparCustos() {
    for (const id of ['custoAcumulado', 'tempoExecucao', 'previsaoProximoMes', 'tendenciaCustos']) texto(id, null);
    texto('mesPrevisto', 'Aguardando histórico diário suficiente');
    texto('comparacaoPrevisao', 'Aguardando histórico para estimar a tendência');
    texto('statusGraficoComponentes', 'Aguardando custos.');
    texto('statusPrevisao', 'Aguardando previsão.');
    texto('metodoPrevisao', 'Projeção de custos');
    for (const grafico of [graficoBarras, graficoPrevisao]) {
        if (!grafico) continue;
        grafico.data.labels = grafico === graficoBarras ? ['Rede'] : [];
        for (const dataset of grafico.data.datasets) dataset.data = grafico === graficoBarras ? [null] : [];
        grafico.update('none');
    }
}

function renderizarCustos(custos) {
    limparCustos();
    const calculoIndisponivel = custos?.estado === 'indisponivel';
    if (!custos || (calculoIndisponivel && custos.total == null && !custos.diario?.length)) {
        texto('statusGraficoComponentes', 'Custos indisponíveis.');
        return;
    }
    const componentes = custos.componentes || [];
    const custoRede = componentes.find(componente => componente.servico === 'Rede')?.valor;
    const servicos = custoRede == null ? 'EC2 + EBS' : 'EC2 + EBS + Rede';
    texto('mesCustos', `${custos.mes} · ${servicos} · mês UTC · estimativa parcial`);
    texto('custoAcumulado', moeda(converterValor(custos.total), true));
    texto('tempoExecucao', custos.total == null ? null : duracao(custos.segundos_ec2));
    const statusCustos = custos.total == null ? 'Aguardando custos.' : 'Custos atualizados.';
    texto('statusGraficoComponentes', calculoIndisponivel ? 'Atualização falhou. Exibindo custos salvos.' : statusCustos);
    const previsao = custos.previsao;
    const projecaoConstante = previsao?.metodo === 'custo_diario_constante';
    if (previsao?.estado === 'disponivel') {
        texto('previsaoProximoMes', moeda(converterValor(previsao.total), true));
        texto('mesPrevisto', `${previsao.mes} · mês completo previsto (UTC)`);
        texto('tendenciaCustos', previsao.tendencia);
        texto('comparacaoPrevisao', previsao.comparacao);
        texto('baseComparacaoPrevisao', previsao.comparacao);
        texto('metodoPrevisao', projecaoConstante ? 'Projeção constante' : 'Regressão linear');
        texto('statusPrevisao', projecaoConstante ? 'Projeção baseada em um dia válido.' : 'Previsão calculada.');
    } else {
        texto('statusPrevisao', 'Histórico insuficiente para previsão.');
    }
    if (!prepararGraficos()) {
        texto('statusGraficoComponentes', 'Gráfico indisponível.');
        return;
    }
    if (componentes.length) {
        graficoBarras.data.labels = componentes.map(componente => componente.servico);
        graficoBarras.data.datasets[0].data = componentes.map(componente => converterValor(componente.valor));
    }
    graficoBarras.update('none');
    const hojeUtc = new Date().toISOString().slice(0, 10);
    const diasEncerrados = (custos.diario || []).filter(diaRegistrado => diaRegistrado.dia < hojeUtc);
    const historico = new Map(diasEncerrados.map(diaRegistrado => [diaRegistrado.dia, converterValor(diaRegistrado.total)]));
    const projecao = [...(previsao?.serie_antes_do_mes || []), ...(previsao?.serie || [])];
    const futuro = new Map(projecao.map(diaPrevisto => [diaPrevisto.dia, converterValor(diaPrevisto.valor)]));
    const datas = [...historico.keys(), ...futuro.keys()].sort();
    const labels = [];
    // Preenche as datas ausentes com null: lacunas não são desenhadas como custo zero.
    if (datas.length) {
        for (let instante = Date.parse(`${datas[0]}T00:00:00Z`), fim = Date.parse(`${datas.at(-1)}T00:00:00Z`); instante <= fim; instante += 86400000) {
            labels.push(new Date(instante).toISOString().slice(0, 10));
        }
    }
    graficoPrevisao.data.labels = labels;
    graficoPrevisao.data.datasets[1].label = projecaoConstante ? 'Projeção constante' :
        previsao?.estado === 'disponivel' ? 'Previsão por regressão linear' : 'Previsão';
    graficoPrevisao.data.datasets[0].data = labels.map(dia => historico.get(dia) ?? null);
    graficoPrevisao.data.datasets[1].data = labels.map(dia => futuro.get(dia) ?? null);
    graficoPrevisao.update('none');
}

function renderizarVolumes(inventario) {
    const corpo = document.getElementById('volumesEbs');
    corpo.replaceChildren();
    const volumes = inventario?.volumes_ebs;
    if (!Array.isArray(volumes) || !volumes.length) {
        const celula = corpo.insertRow().insertCell();
        celula.colSpan = 4;
        celula.textContent = Array.isArray(volumes) ? 'Nenhum volume anexado na última consulta.' : 'Inventário dos volumes indisponível.';
    } else {
        for (const volume of volumes) {
            const linha = corpo.insertRow();
            for (const campo of ['id', 'tipo', 'capacidade_gib', 'estado']) {
                linha.insertCell().textContent = volume[campo] ?? '—';
            }
        }
    }
    const capacidades = volumes?.map(volume => Number(volume.capacidade_gib));
    texto('capacidadeEbs', capacidades && capacidades.every(Number.isFinite)
        ? capacidades.reduce((total, valor) => total + valor, 0).toLocaleString('pt-BR') : null);
    texto('statusVolumes', inventario ? 'Configuração na data da consulta do inventário AWS.' : 'Aguardando consulta EC2/EBS com as permissões do laboratório.');
}

function renderizarMetricas(metricas = {}) {
    for (const [tipo, sufixo] of [['cpu', 'Cpu'], ['ram', 'Ram'], ['disco', 'Disco']]) {
        const leitura = metricas[tipo];
        texto(`utilizacao${sufixo}`, leitura ? `${Number(leitura.valor).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : null);
        texto(`captura${sufixo}`, leitura ? `${leitura.capturado_em_local}${leitura.desatualizada ? ' · leitura antiga' : ''}` : 'Sem leitura cadastrada em %');
        document.getElementById(`utilizacao${sufixo}`).classList.toggle('dado_antigo', Boolean(leitura?.desatualizada));
    }
}

function limpar() {
    limparCustos();
    for (const id of [...Object.keys(camposInstancia), 'nomeMaquina', 'idInstancia']) texto(id, null);
    texto('statusInventario', 'Inventário indisponível.');
    renderizarMetricas();
    renderizarVolumes(null);
}

function renderizar(dados) {
    const instancia = { ...dados.identidade, ...dados.inventario?.instancia };
    texto('nomeMaquina', dados.maquina.nome);
    texto('idInstancia', dados.identidade.id);
    for (const [id, campo] of Object.entries(camposInstancia)) texto(id, instancia[campo]);
    const estados = {
        atualizado: 'Inventário AWS disponível.',
        desatualizado: 'Inventário antigo: a configuração exibida pode ter mudado.',
        indisponivel: 'Inventário AWS indisponível; exibindo apenas a identidade da EC2.',
        nao_consultado: 'Modo somente metadados: configuração EC2/EBS não consultada.'
    };
    const statusInventario = estados[dados.estado_inventario] || 'Estado do inventário desconhecido.';
    const avisoCaptura = dados.captura_desatualizada ? ' Registros da EC2 desatualizados.' : '';
    texto('statusInventario', `${statusInventario}${avisoCaptura} ${dados.erro_inventario || ''}`.trim());
    renderizarMetricas(dados.metricas);
    renderizarVolumes(dados.inventario);
    renderizarCustos(dados.custos);
}

async function atualizar() {
    if (encerrado || emAndamento || document.hidden) return;
    if (sessionStorage.getItem('FKCARGO_USUARIO') !== '4') {
        encerrado = true;
        window.location.replace('/login.html');
        return;
    }
    const inicioConsulta = Date.now();
    emAndamento = true;
    requisicao = new AbortController();
    const limite = setTimeout(() => requisicao.abort(), 15000);
    try {
        const pedirCotacao = inicioConsulta >= proximaConsultaCotacao;
        const url = pedirCotacao ? '/custos/monitoramento?cotacao=1' : '/custos/monitoramento';
        const resposta = await fetch(url, { signal: requisicao.signal });
        const dados = await resposta.json();
        if (!resposta.ok) throw new Error(dados.erro || 'Falha ao consultar as capturas.');
        if (dados.estado === 'aguardando') {
            limpar();
            texto('statusInventario', dados.mensagem);
            texto('statusGraficoComponentes', dados.mensagem);
            return;
        }
        if (pedirCotacao) {
            cotacao = dados.cotacao ?? null;
            proximaConsultaCotacao = Date.now() + (cotacao ? 3600000 : 60000);
        }
        renderizar(dados);
    } catch (erro) {
        limpar();
        const mensagem = erro.name === 'AbortError' ? 'A consulta ao banco demorou demais. Uma nova tentativa será feita.' : erro.message;
        texto('statusInventario', mensagem);
        texto('statusGraficoComponentes', mensagem);
    } finally {
        clearTimeout(limite);
        emAndamento = false;
        if (!encerrado && !document.hidden) temporizador = setTimeout(atualizar, Math.max(0, 10000 - (Date.now() - inicioConsulta)));
    }
}

function atualizarAoVoltarParaAba() {
    clearTimeout(temporizador);
    if (!document.hidden) atualizar();
}

function pausarAoSairDaPagina() {
    encerrado = true;
    clearTimeout(temporizador);
    requisicao?.abort();
}

function retomarAoVoltarParaPagina(evento) {
    if (!evento.persisted) return;
    encerrado = false;
    atualizar();
}

function sair() {
    pausarAoSairDaPagina();
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = '/login.html';
}

async function enviarRelatorioSlack(evento) {
    const botao = evento.currentTarget;
    if (botao.disabled) return;
    const rotulo = botao.textContent;
    botao.disabled = true;
    botao.textContent = 'Enviando relatório…';
    try {
        const resposta = await fetch('/custos/relatorio/slack', { method: 'POST' });
        const dados = await resposta.json();
        if (!resposta.ok) throw new Error(dados.erro || 'Não foi possível enviar o relatório.');
        alert(dados.mensagem);
    } catch (erro) {
        alert(erro.message);
    } finally {
        botao.textContent = rotulo;
        botao.disabled = false;
    }
}

document.addEventListener('visibilitychange', atualizarAoVoltarParaAba);
window.addEventListener('pagehide', pausarAoSairDaPagina);
window.addEventListener('pageshow', retomarAoVoltarParaPagina);
document.getElementById('btn_logout').addEventListener('click', sair);
document.getElementById('enviarRelatorioSlack').addEventListener('click', enviarRelatorioSlack);
document.getElementById('abrirDetalhesInstancia').addEventListener('click', () => {
    document.getElementById('detalhesInstancia').showModal();
});
atualizar();
