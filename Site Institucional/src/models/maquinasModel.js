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
function listarMaquinas (fk){
 var instrucaoSql = `
select maquina.id as id, maquina.nome as nome, mac_address as mac, so.nome as sistema_operacional, nome_fantasia,
       count(config_maq.id) as totalComponentes,
       coalesce(sum(config_maq.status_config = 'Ativo'), 0) as componentesAtivos
from maquina join so on fk_so = so.id join empresa on fk_empresa = empresa.id
left join config_maq on config_maq.fk_maquina = maquina.id
where empresa.id = '${fk}'
group by maquina.id, maquina.nome, mac_address, so.nome, nome_fantasia
order by maquina.id desc;`;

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
    var instrucaoSql = `select config_maq.id as idConfigMaq, config_maq.fk_componentes as idComponente,
            componentes.nome as nomeComponente, tipo, unidade_medida, status_config as status
        from config_maq
        join componentes on componentes.id = config_maq.fk_componentes
        join configuracao_comp on configuracao_comp.id = componentes.fk_configuracao_comp
        where config_maq.fk_maquina = '${idMaquina}'
        order by config_maq.fk_componentes;`;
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

// Garante que os componentes padrão de latência (ms) e segurança de rede (biblioteca 'interno')
// existam no banco mesmo quando o volume foi criado com uma versão antiga do script SQL.
function garantirCatalogoRede() {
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

    return database.executar(sqlConfigLatencia)
        .then(function () { return database.executar(sqlCompLatencia); })
        .then(function () { return database.executar(sqlConfigInterno); })
        .then(function () { return database.executar(sqlCompInterno); });
}

// Catálogo de todos os componentes cadastrados no banco (usado nos selects da tela de Máquinas).
// Assim o front não depende de ids fixos, que mudam de um banco para outro.
function listarCatalogoComponentes() {
    var instrucaoSql = `
        SELECT c.id AS idComponente, c.nome AS nomeComponente,
               cc.tipo, cc.unidade_medida, cc.biblioteca, cc.codigo
        FROM componentes c
        JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
        ORDER BY CASE
                     WHEN cc.biblioteca = 'interno' THEN 2
                     WHEN cc.tipo = 'Rede' THEN 1
                     ELSE 0
                 END,
                 cc.tipo, c.id;`;
    return garantirCatalogoRede().then(function () {
        return database.executar(instrucaoSql);
    });
}

module.exports = { cadastrarMaquina, cadastrarComponente, listar, listarMaquinas, buscarMaquinaPorId, atualizarMaquina,
    buscarDadosMaquina, listarComponentesMaquina, atualizarDadosMaquina, atualizarStatusComponente, listarCatalogoComponentes };