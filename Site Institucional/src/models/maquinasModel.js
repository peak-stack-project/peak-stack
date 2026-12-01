var database = require("../database/config");

function cadastrarMaquina(nome,mac, nomeUsuario, so, idEmpresa) {
  var instrucaoSql =  `INSERT INTO maquina (nome, mac_address, updated_by ,fk_so, fk_empresa) VALUES ('${nome}','${mac}', '${nomeUsuario}','${so}', '${idEmpresa}')`;

  return database.executar(instrucaoSql);
}

function cadastrarComponente( componente,idMaquina, status) {
  var instrucaoSql = `INSERT INTO config_maq (fk_componentes, fk_maquina, status_config) VALUES ('${componente}','${idMaquina}', '${status}')`;

  return database.executar(instrucaoSql);
}

function listar(email, senha) {
    console.log("ACESSEI O USUARIO MODEL \n \n\t\t >> Se aqui der erro de 'Error: connect ECONNREFUSED',\n \t\t >> verifique suas credenciais de acesso ao banco\n \t\t >> e se o servidor de seu BD está rodando corretamente. \n\n function entrar(): ", email, senha)
    var instrucaoSql = `
        SELECT id FROM maquina ORDER BY id DESC LIMIT 1;
    `;
    console.log("Executando a instrução SQL: \n" + instrucaoSql);
    return database.executar(instrucaoSql);
}

// Uma linha por máquina, com quantos componentes ela tem e quantos estão ativos
// Obs.: agrupa os 12 itens de 'interno' como 1 componente lógico ("Segurança de rede")
function listarMaquinas(fk) {
    var instrucaoSql = `
        SELECT m.id AS id, m.nome AS nome, m.mac_address AS mac,
               so.nome AS sistema_operacional, e.nome_fantasia,
               COUNT(DISTINCT CASE
                   WHEN cm.id IS NULL THEN NULL
                   WHEN cc.biblioteca = 'interno' THEN 'seguranca_rede'
                   ELSE CAST(cm.id AS CHAR)
               END) AS totalComponentes,
               COUNT(DISTINCT CASE
                   WHEN cm.status_config <> 'Ativo' OR cm.id IS NULL THEN NULL
                   WHEN cc.biblioteca = 'interno' THEN 'seguranca_rede'
                   ELSE CAST(cm.id AS CHAR)
               END) AS componentesAtivos
        FROM maquina m
        JOIN so ON m.fk_so = so.id
        JOIN empresa e ON m.fk_empresa = e.id
        LEFT JOIN config_maq cm ON cm.fk_maquina = m.id
        LEFT JOIN componentes c ON c.id = cm.fk_componentes
        LEFT JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        WHERE e.id = '${fk}'
        GROUP BY m.id, m.nome, m.mac_address, so.nome, e.nome_fantasia
        ORDER BY m.id DESC;`;

    return database.executar(instrucaoSql);
}

function buscarMaquinaPorId(idConfigMaq) {
    var instrucaoSql = `select maquina.nome as nome, mac_address as mac, maquina.fk_so as fk_so, so.nome as sistema_operacional, nome_fantasia, status_config as 'status' from maquina join so on fk_so = so.id join empresa on fk_empresa = empresa.id 
join config_maq on fk_maquina = maquina.id join componentes on fk_componentes = componentes.id where config_maq.id = '${idConfigMaq}';`;

    return database.executar(instrucaoSql);
}

function atualizarMaquina(id, idConfigMaq, nome, mac, fk_so, status) {
      var instrucaoSql = `UPDATE maquina SET nome = '${nome}', mac_address = '${mac}', fk_so = '${fk_so}' WHERE id = '${id}';`;
      var instrucaoSql2 = `UPDATE config_maq SET status_config = '${status}' WHERE id = '${idConfigMaq}';`;

    return database.executar(instrucaoSql)
        .then(function () {
            return database.executar(instrucaoSql2);
        });
    }

// ----- edição da máquina com os componentes dela -----

// Dados da máquina pelo id da MÁQUINA
function buscarDadosMaquina(idMaquina) {
    var instrucaoSql = `select maquina.id, maquina.nome, mac_address as mac, fk_so, so.nome as sistema_operacional
        from maquina join so on fk_so = so.id where maquina.id = '${idMaquina}';`;
    return database.executar(instrucaoSql);
}

// Componentes (config_maq) de uma máquina
function listarComponentesMaquina(idMaquina) {
    var instrucaoSql = `
        SELECT cm.id AS idConfigMaq, cm.fk_componentes AS idComponente,
               c.nome AS nomeComponente, cc.tipo, cc.unidade_medida,
               cc.biblioteca, cc.codigo, cm.status_config AS status
        FROM config_maq cm
        JOIN componentes c ON c.id = cm.fk_componentes
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        WHERE cm.fk_maquina = '${Number(idMaquina)}'
        ORDER BY cm.fk_componentes;`;
    return database.executar(instrucaoSql);
}

// Só os dados da máquina (nome, MAC e SO)
function atualizarDadosMaquina(id, nome, mac, fk_so) {
    var instrucaoSql = `UPDATE maquina SET nome = '${nome}', mac_address = '${mac}', fk_so = '${fk_so}' WHERE id = '${id}';`;
    return database.executar(instrucaoSql);
}

// Status de um componente da máquina (confere que o config_maq é dessa máquina)
function atualizarStatusComponente(idMaquina, idConfigMaq, status) {
    var instrucaoSql = `UPDATE config_maq SET status_config = '${status}' WHERE id = '${idConfigMaq}' AND fk_maquina = '${idMaquina}';`;
    return database.executar(instrucaoSql);
}

// Atualiza em lote uma lista de config_maq para um mesmo status em 1 única query
function atualizarStatusEmLote(idMaquina, idsConfigMaq, status) {
    if (!idsConfigMaq || !idsConfigMaq.length) return Promise.resolve({ affectedRows: 0 });
    var listaIds = idsConfigMaq.map(Number).filter(Boolean).join(",");
    if (!listaIds) return Promise.resolve({ affectedRows: 0 });
    var instrucaoSql = `
        UPDATE config_maq
        SET status_config = '${status}'
        WHERE fk_maquina = ${Number(idMaquina)} AND id IN (${listaIds});`;
    return database.executar(instrucaoSql);
}

var promessaCatalogoRede = null;

// Garante UMA única vez por execução do servidor que latência (ms) e métricas 'interno' existam no banco
function garantirCatalogoRede() {
    if (promessaCatalogoRede) return promessaCatalogoRede;

    var sqlConfigLatencia = `
        INSERT INTO configuracao_comp (tipo, unidade_medida, biblioteca, codigo)
        SELECT 'Rede', 'ms', 'socket', '8.8.8.8:53' FROM DUAL
        WHERE NOT EXISTS (
            SELECT 1 FROM configuracao_comp
            WHERE tipo = 'Rede' AND unidade_medida = 'ms' AND biblioteca = 'socket'
        );`;

    var sqlCompLatencia = `
        INSERT INTO componentes (nome, fk_configuracao_comp)
        SELECT 'Latência de rede (ms)', cc.id
        FROM configuracao_comp cc
        WHERE cc.tipo = 'Rede' AND cc.unidade_medida = 'ms' AND cc.biblioteca = 'socket'
          AND NOT EXISTS (
              SELECT 1 FROM componentes c WHERE c.fk_configuracao_comp = cc.id
          )
        LIMIT 1;`;

    var sqlConfigInterno = `
        INSERT INTO configuracao_comp (tipo, unidade_medida, biblioteca, codigo)
        SELECT v.tipo, v.unidade_medida, 'interno', v.codigo
        FROM (
            SELECT 'Conexões' AS tipo, 'conexões' AS unidade_medida, 'total' AS codigo
            UNION ALL SELECT 'Conexões', 'conexões', 'established'
            UNION ALL SELECT 'Conexões', 'conexões', 'time_wait'
            UNION ALL SELECT 'Conexões', 'conexões', 'close_wait'
            UNION ALL SELECT 'Conexões', 'conexões', 'syn_recv'
            UNION ALL SELECT 'Conexões', 'conexões', 'novas_conexoes'
            UNION ALL SELECT 'Portas',   'portas',   'portas_abertas'
            UNION ALL SELECT 'Portas',   'portas',   'portas_novas'
            UNION ALL SELECT 'Rede',     'Mbps',     'download_mbps'
            UNION ALL SELECT 'Rede',     'Mbps',     'upload_mbps'
            UNION ALL SELECT 'Rede',     'pacotes',  'erros'
            UNION ALL SELECT 'Rede',     'pacotes',  'descartados'
        ) AS v
        WHERE NOT EXISTS (
            SELECT 1 FROM configuracao_comp cc
            WHERE cc.biblioteca = 'interno' AND cc.codigo = v.codigo
        );`;

    var sqlCompInterno = `
        INSERT INTO componentes (nome, fk_configuracao_comp)
        SELECT CASE cc.codigo
                 WHEN 'total'          THEN 'Conexões ativas'
                 WHEN 'established'    THEN 'Conexões estabelecidas'
                 WHEN 'time_wait'      THEN 'Conexões em TIME_WAIT'
                 WHEN 'close_wait'     THEN 'Conexões em CLOSE_WAIT'
                 WHEN 'syn_recv'       THEN 'Conexões em SYN_RECV'
                 WHEN 'novas_conexoes' THEN 'Novas conexões'
                 WHEN 'portas_abertas' THEN 'Portas abertas'
                 WHEN 'portas_novas'   THEN 'Portas novas'
                 WHEN 'download_mbps'  THEN 'Download da rede'
                 WHEN 'upload_mbps'    THEN 'Upload da rede'
                 WHEN 'erros'          THEN 'Erros de pacotes'
                 ELSE 'Pacotes descartados'
               END,
               cc.id
        FROM configuracao_comp cc
        WHERE cc.biblioteca = 'interno'
          AND NOT EXISTS (
              SELECT 1 FROM componentes c WHERE c.fk_configuracao_comp = cc.id
          );`;

    promessaCatalogoRede = database.executar(sqlConfigLatencia)
        .then(function () { return database.executar(sqlCompLatencia); })
        .then(function () { return database.executar(sqlConfigInterno); })
        .then(function () { return database.executar(sqlCompInterno); })
        .catch(function (erro) {
            promessaCatalogoRede = null;
            throw erro;
        });

    return promessaCatalogoRede;
}

// Vincula todos os 12 componentes de Segurança de Rede ('interno') de uma só vez e ajusta o status deles
function salvarSegurancaRede(idMaquina, status) {
    var idMaq = Number(idMaquina);
    var sqlInserirFaltantes = `
        INSERT INTO config_maq (fk_componentes, fk_maquina, status_config)
        SELECT c.id, ${idMaq}, '${status}'
        FROM componentes c
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        WHERE cc.biblioteca = 'interno'
          AND NOT EXISTS (
              SELECT 1 FROM config_maq cm
              WHERE cm.fk_maquina = ${idMaq} AND cm.fk_componentes = c.id
          );`;

    var sqlAtualizarStatus = `
        UPDATE config_maq cm
        JOIN componentes c ON c.id = cm.fk_componentes
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        SET cm.status_config = '${status}'
        WHERE cm.fk_maquina = ${idMaq} AND cc.biblioteca = 'interno';`;

    return garantirCatalogoRede()
        .then(function () { return database.executar(sqlInserirFaltantes); })
        .then(function () { return database.executar(sqlAtualizarStatus); });
}

// Atualiza apenas o status de todos os componentes 'interno' já vinculados à máquina (desativar/ativar em bloco)
function atualizarStatusSegurancaRede(idMaquina, status) {
    if (status === "Ativo") return salvarSegurancaRede(idMaquina, "Ativo");
    var instrucaoSql = `
        UPDATE config_maq cm
        JOIN componentes c ON c.id = cm.fk_componentes
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        SET cm.status_config = '${status}'
        WHERE cm.fk_maquina = ${Number(idMaquina)} AND cc.biblioteca = 'interno';`;
    return database.executar(instrucaoSql);
}

// Cadastra 1 componente padrão pela chave semântica (ex.: 'cpu_pct', 'rede_ms'), sem depender de id fixo
var FILTROS_CHAVE = {
    cpu_pct:      "cc.tipo = 'CPU' AND cc.unidade_medida = '%'",
    cpu_mh:       "cc.tipo = 'CPU' AND cc.unidade_medida = 'MH'",
    ram_pct:      "cc.tipo = 'RAM' AND cc.unidade_medida = '%'",
    ram_gb:       "cc.tipo = 'RAM' AND cc.unidade_medida = 'GB'",
    disco_pct:    "cc.tipo = 'Disco' AND cc.unidade_medida = '%'",
    rede_mb_down: "cc.tipo = 'Rede' AND cc.unidade_medida = 'MB' AND cc.codigo LIKE '%bytes_recv%'",
    rede_mb_up:   "cc.tipo = 'Rede' AND cc.unidade_medida = 'MB' AND cc.codigo LIKE '%bytes_sent%'",
    rede_mbps:    "cc.tipo = 'Rede' AND cc.unidade_medida = 'Mbps' AND cc.biblioteca <> 'interno'",
    rede_ms:      "cc.tipo = 'Rede' AND cc.unidade_medida = 'ms' AND cc.biblioteca = 'socket'"
};

function cadastrarComponentePorChave(idMaquina, chave, status) {
    var condicao = FILTROS_CHAVE[chave];
    if (!condicao) return Promise.reject(new Error("Tipo de componente inválido: " + chave));

    var idMaq = Number(idMaquina);
    var ordemDisco = chave === "disco_pct"
        ? "CASE WHEN (m.fk_so = 2 AND cc.codigo LIKE '%\"/\"%') OR (m.fk_so <> 2 AND cc.codigo LIKE '%C:/%') THEN 0 ELSE 1 END, "
        : "";

    var instrucaoSql = `
        INSERT INTO config_maq (fk_componentes, fk_maquina, status_config)
        SELECT c.id, m.id, '${status}'
        FROM maquina m
        JOIN componentes c ON 1 = 1
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaq}
          AND (${condicao})
          AND NOT EXISTS (
              SELECT 1 FROM config_maq cm
              JOIN componentes c2 ON c2.id = cm.fk_componentes
              JOIN configuracao_comp cc2 ON cc2.id = c2.fk_configuracao_comp
              WHERE cm.fk_maquina = m.id AND (${condicao.replace(/cc\./g, "cc2.")})
          )
        ORDER BY ${ordemDisco} c.id DESC
        LIMIT 1;`;

    var preparo = chave === "rede_ms" ? garantirCatalogoRede() : Promise.resolve();
    return preparo.then(function () { return database.executar(instrucaoSql); });
}

// Catálogo de todos os componentes cadastrados no banco
function listarCatalogoComponentes() {
    var instrucaoSql = `
        SELECT c.id AS idComponente, c.nome AS nomeComponente,
               cc.tipo, cc.unidade_medida, cc.biblioteca, cc.codigo
        FROM componentes c
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        ORDER BY c.id;`;
    return garantirCatalogoRede().then(function () {
        return database.executar(instrucaoSql);
    });
}

module.exports = {
    cadastrarMaquina, cadastrarComponente, listar, listarMaquinas, buscarMaquinaPorId, atualizarMaquina,
    buscarDadosMaquina, listarComponentesMaquina, atualizarDadosMaquina, atualizarStatusComponente,
    atualizarStatusEmLote, salvarSegurancaRede, atualizarStatusSegurancaRede, cadastrarComponentePorChave,
    listarCatalogoComponentes
};