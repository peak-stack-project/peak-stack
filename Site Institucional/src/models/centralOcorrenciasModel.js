
var database = require("../database/config");

function sincronizarOcorrencias(idEmpresa) {
    var instrucaoSql = `
        INSERT IGNORE INTO ocorrencia (fk_discretizada, fk_empresa)
        SELECT
            d.id,
            m.fk_empresa
        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        WHERE m.fk_empresa = ${idEmpresa}
          AND d.situacao IN ('Crítico', 'Alerta')
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR;
    `;

    return database.executar(instrucaoSql);
}

function resumo(idEmpresa) {
    var instrucaoSql = `
        SELECT
            COUNT(CASE
                WHEN o.status <> 'Resolvida' THEN 1
            END) AS abertas,

            COUNT(CASE
                WHEN d.situacao = 'Crítico'
                 AND o.status <> 'Resolvida' THEN 1
            END) AS criticas,

            COUNT(CASE
                WHEN o.status = 'Em investigação' THEN 1
            END) AS investigacao,

            COUNT(CASE
                WHEN o.status = 'Resolvida' THEN 1
            END) AS resolvidas

        FROM ocorrencia o
        INNER JOIN discretizada d ON o.fk_discretizada = d.id
        INNER JOIN leitura l ON d.fk_leitura = l.id
        WHERE o.fk_empresa = ${idEmpresa}
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR;
    `;

    return database.executar(instrucaoSql);
}

function listarOcorrencias(idEmpresa, filtros) {
    var where = "";

    if (filtros.prioridade === "P1") {
        where += " AND d.situacao = 'Crítico' ";
    } else if (filtros.prioridade === "P2") {
        where += " AND d.situacao = 'Alerta' ";
    }

    if (
        filtros.situacao === "Pendente" ||
        filtros.situacao === "Em investigação" ||
        filtros.situacao === "Resolvida"
    ) {
        where += ` AND o.status = '${filtros.situacao}' `;
    }

    if (filtros.maquina && Number.isInteger(Number(filtros.maquina))) {
        where += ` AND m.id = ${Number(filtros.maquina)} `;
    }

    var instrucaoSql = `
        SELECT
            o.id AS idOcorrencia,
            m.id AS idMaquina,
            m.nome AS servidor,

            CASE
                WHEN d.situacao = 'Crítico' THEN 'P1'
                ELSE 'P2'
            END AS prioridade,

            COALESCE(
                NULLIF(d.descricao, ''),
                CONCAT(cc.tipo, ' em ', d.situacao)
            ) AS descricao,

            o.status AS situacao,
            l.dt_hr_leitura AS aberta,
            u.nome AS responsavel,
            d.situacao AS gravidade,
            cc.tipo AS tipoComponente

        FROM ocorrencia o
        INNER JOIN discretizada d ON o.fk_discretizada = d.id
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        LEFT JOIN usuario u ON o.fk_usuario_responsavel = u.id

        WHERE o.fk_empresa = ${idEmpresa}
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
          ${where}

        ORDER BY
            FIELD(d.situacao, 'Crítico', 'Alerta'),
            FIELD(o.status, 'Pendente', 'Em investigação', 'Resolvida'),
            l.dt_hr_leitura DESC;
    `;

    return database.executar(instrucaoSql);
}

function listarServidores(idEmpresa) {
    var instrucaoSql = `
        SELECT DISTINCT
            m.id,
            m.nome
        FROM ocorrencia o
        INNER JOIN discretizada d ON o.fk_discretizada = d.id
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        WHERE o.fk_empresa = ${idEmpresa}
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
        ORDER BY m.nome;
    `;

    return database.executar(instrucaoSql);
}

function buscarDetalhe(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            o.id AS idOcorrencia,
            o.status AS situacao,
            o.criado_em,
            d.situacao AS gravidade,
            d.descricao,
            l.dt_hr_leitura AS aberta,
            m.id AS idMaquina,
            m.nome AS servidor,
            cc.tipo AS tipoComponente,
            u.nome AS responsavel,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2
                    ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND UPPER(cc2.tipo) = 'CPU'
                  AND cc2.unidade_medida = '%'
                ORDER BY l2.dt_hr_leitura DESC
                LIMIT 1
            ) AS cpu,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2
                    ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND UPPER(cc2.tipo) = 'RAM'
                  AND cc2.unidade_medida = '%'
                ORDER BY l2.dt_hr_leitura DESC
                LIMIT 1
            ) AS ram,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2
                    ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.codigo IN ('erros', 'descartados')
                ORDER BY l2.dt_hr_leitura DESC
                LIMIT 1
            ) AS pacotes,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2
                    ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.unidade_medida = 'ms'
                ORDER BY l2.dt_hr_leitura DESC
                LIMIT 1
            ) AS latencia

        FROM ocorrencia o
        INNER JOIN discretizada d ON o.fk_discretizada = d.id
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        LEFT JOIN usuario u ON o.fk_usuario_responsavel = u.id

        WHERE o.fk_empresa = ${idEmpresa}
          AND o.id = ${idOcorrencia}
        LIMIT 1;
    `;

    return database.executar(instrucaoSql);
}

function buscarHistorico(idOcorrencia) {
    var instrucaoSql = `
        SELECT
            h.acao,
            h.status_anterior,
            h.status_novo,
            h.descricao,
            h.dt_hr,
            u.nome AS usuario
        FROM ocorrencia_historico h
        LEFT JOIN usuario u ON h.fk_usuario = u.id
        WHERE h.fk_ocorrencia = ${idOcorrencia}
        ORDER BY h.dt_hr DESC
        LIMIT 10;
    `;

    return database.executar(instrucaoSql);
}

function listarUsuarios(idEmpresa) {
    var instrucaoSql = `
        SELECT id, nome
        FROM usuario
        WHERE fk_empresa = ${idEmpresa}
        ORDER BY nome;
    `;

    return database.executar(instrucaoSql);
}

function atualizarStatus(idEmpresa, idOcorrencia, status) {
    var instrucaoSql = `
        UPDATE ocorrencia
        SET status = '${status}'
        WHERE id = ${idOcorrencia}
          AND fk_empresa = ${idEmpresa};
    `;

    return database.executar(instrucaoSql);
}

function atualizarResponsavel(idEmpresa, idOcorrencia, idUsuario) {
    var instrucaoSql = `
        UPDATE ocorrencia
        SET fk_usuario_responsavel = ${idUsuario === null ? "NULL" : idUsuario}
        WHERE id = ${idOcorrencia}
          AND fk_empresa = ${idEmpresa};
    `;

    return database.executar(instrucaoSql);
}

function registrarHistorico(
    idOcorrencia,
    acao,
    statusAnterior,
    statusNovo,
    descricao
) {
    var texto = descricao.replace(/'/g, "''");

    var instrucaoSql = `
        INSERT INTO ocorrencia_historico
            (fk_ocorrencia, acao, status_anterior, status_novo, descricao)
        VALUES (
            ${idOcorrencia},
            '${acao}',
            ${statusAnterior ? `'${statusAnterior}'` : "NULL"},
            ${statusNovo ? `'${statusNovo}'` : "NULL"},
            '${texto}'
        );
    `;

    return database.executar(instrucaoSql);
}

function buscarOcorrencia(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT id, status, fk_usuario_responsavel
        FROM ocorrencia
        WHERE id = ${idOcorrencia}
          AND fk_empresa = ${idEmpresa};
    `;

    return database.executar(instrucaoSql);
}

module.exports = {
    sincronizarOcorrencias,
    resumo,
    listarOcorrencias,
    listarServidores,
    buscarDetalhe,
    buscarHistorico,
    listarUsuarios,
    atualizarStatus,
    atualizarResponsavel,
    registrarHistorico,
    buscarOcorrencia
};