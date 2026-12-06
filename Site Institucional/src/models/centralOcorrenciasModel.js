var database = require("../database/config");

function resumo(idEmpresa) {
    var instrucaoSql = `
        SELECT
            COALESCE(SUM(CASE WHEN COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS abertas,
            COALESCE(SUM(CASE WHEN d.situacao = 'Crítico' AND COALESCE(d.consciente, 0) <> 2 THEN 1 ELSE 0 END), 0) AS criticas,
            COALESCE(SUM(CASE WHEN d.consciente = 1 THEN 1 ELSE 0 END), 0) AS investigacao,
            COALESCE(SUM(CASE WHEN d.consciente = 2 THEN 1 ELSE 0 END), 0) AS resolvidas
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

function listarOcorrencias(idEmpresa, filtros) {
    var where = "";

    // Filtro por prioridade real (P1, P2, P3, P4)
    if (filtros.prioridade === "P1") {
        where += " AND d.situacao = 'Crítico' ";
    } else if (filtros.prioridade === "P2") {
        where += " AND d.situacao = 'Alerta' ";
    } else if (filtros.prioridade === "P3") {
        where += " AND d.situacao IN ('Atenção', 'Normal') ";
    } else if (filtros.prioridade === "P4") {
        where += " AND d.situacao NOT IN ('Crítico', 'Alerta', 'Atenção', 'Normal') ";
    }

    if (filtros.situacao === "Pendente") {
        where += " AND (d.consciente = 0 OR d.consciente IS NULL) ";
    } else if (
        filtros.situacao === "Reconhecida" ||
        filtros.situacao === "Em investigação"
    ) {
        where += " AND d.consciente = 1 ";
    } else if (filtros.situacao === "Resolvida") {
        where += " AND d.consciente = 2 ";
    }

    if (
        filtros.maquina &&
        Number.isInteger(Number(filtros.maquina))
    ) {
        where += ` AND m.id = ${Number(filtros.maquina)} `;
    }

    var instrucaoSql = `
        SELECT
            d.id AS idOcorrencia,
            m.id AS idMaquina,
            m.nome AS servidor,

            CASE
                WHEN d.situacao = 'Crítico' THEN 'P1'
                WHEN d.situacao = 'Alerta' THEN 'P2'
                WHEN d.situacao IN ('Atenção', 'Normal') THEN 'P3'
                ELSE 'P4'
            END AS prioridade,

            COALESCE(
                NULLIF(d.descricao, ''),
                CONCAT(cc.tipo, ' em ', d.situacao)
            ) AS descricao,

            CASE
                WHEN d.consciente = 2 THEN 'Resolvida'
                WHEN d.consciente = 1 THEN 'Em investigação'
                ELSE 'Pendente'
            END AS situacao,

            l.dt_hr_leitura AS aberta,
            NULL AS responsavel,
            d.situacao AS gravidade,
            cc.tipo AS tipoComponente,
            d.consciente AS consciente

        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc
            ON c.fk_configuracao_comp = cc.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id

        WHERE m.fk_empresa = ${idEmpresa}
          AND d.situacao IN ('Crítico', 'Alerta')
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
          ${where}

        ORDER BY
            FIELD(d.situacao, 'Crítico', 'Alerta', 'Atenção', 'Normal'),
            COALESCE(d.consciente, 0) ASC,
            l.dt_hr_leitura DESC
        LIMIT 50;
    `;

    return database.executar(instrucaoSql);
}

function listarServidores(idEmpresa) {
    var instrucaoSql = `
        SELECT
            m.id,
            m.nome
        FROM maquina m
        WHERE m.fk_empresa = ${idEmpresa}
        ORDER BY m.nome ASC;
    `;

    return database.executar(instrucaoSql);
}

function buscarDetalhe(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            d.id AS idOcorrencia,
            m.id AS idMaquina,
            m.nome AS servidor,

            CASE
                WHEN d.situacao = 'Crítico' THEN 'P1'
                WHEN d.situacao = 'Alerta' THEN 'P2'
                WHEN d.situacao IN ('Atenção', 'Normal') THEN 'P3'
                ELSE 'P4'
            END AS prioridade,

            COALESCE(
                NULLIF(d.descricao, ''),
                CONCAT(cc.tipo, ' em ', d.situacao)
            ) AS descricao,

            CASE
                WHEN d.consciente = 2 THEN 'Resolvida'
                WHEN d.consciente = 1 THEN 'Em investigação'
                ELSE 'Pendente'
            END AS situacao,

            l.dt_hr_leitura AS aberta,
            NULL AS responsavel,
            d.situacao AS gravidade,
            cc.tipo AS tipoComponente,
            d.consciente AS consciente,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.tipo = 'CPU'
                  AND cc2.unidade_medida = '%'
                ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                LIMIT 1
            ) AS cpu,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.tipo = 'RAM'
                  AND cc2.unidade_medida = '%'
                ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                LIMIT 1
            ) AS ram,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.tipo = 'Rede'
                  AND cc2.unidade_medida = 'pacotes'
                ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                LIMIT 1
            ) AS pacotes,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2 ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2 ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2 ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.tipo = 'Rede'
                  AND cc2.unidade_medida = 'ms'
                ORDER BY l2.dt_hr_leitura DESC, l2.id DESC
                LIMIT 1
            ) AS latencia

        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id

        WHERE m.fk_empresa = ${idEmpresa}
          AND d.id = ${idOcorrencia}
        LIMIT 1;
    `;

    return database.executar(instrucaoSql);
}

function buscarHistorico(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            l.dt_hr_leitura AS dt_hr,
            COALESCE(
                NULLIF(d.descricao, ''),
                CONCAT(cc.tipo, ' em ', d.situacao, ' (', l.valor, ' ', cc.unidade_medida, ')')
            ) AS descricao
        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc ON c.fk_configuracao_comp = cc.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        WHERE m.fk_empresa = ${idEmpresa}
          AND m.id = (
              SELECT cm_ref.fk_maquina
              FROM discretizada d_ref
              INNER JOIN leitura l_ref ON d_ref.fk_leitura = l_ref.id
              INNER JOIN config_maq cm_ref ON l_ref.fk_config_maq = cm_ref.id
              WHERE d_ref.id = ${idOcorrencia}
              LIMIT 1
          )
          AND d.situacao IN ('Crítico', 'Alerta')
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR
        ORDER BY l.dt_hr_leitura DESC
        LIMIT 10;
    `;

    return database.executar(instrucaoSql);
}

function buscarOcorrencia(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            d.id,
            d.situacao,
            d.consciente
        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        WHERE m.fk_empresa = ${idEmpresa}
          AND d.id = ${idOcorrencia}
        LIMIT 1;
    `;

    return database.executar(instrucaoSql);
}

function atualizarReconhecimento(idEmpresa, idOcorrencia, consciente) {
    var instrucaoSql = `
        UPDATE discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id
        SET d.consciente = ${consciente}
        WHERE m.fk_empresa = ${idEmpresa}
          AND d.id = ${idOcorrencia};
    `;

    return database.executar(instrucaoSql);
}

function listarUsuarios(idEmpresa) {
    var instrucaoSql = `
        SELECT
            u.id,
            u.nome
        FROM usuario u
        WHERE u.fk_empresa = ${idEmpresa}
        ORDER BY u.nome ASC;
    `;

    return database.executar(instrucaoSql);
}

module.exports = {
    resumo,
    listarOcorrencias,
    listarServidores,
    buscarDetalhe,
    buscarHistorico,
    buscarOcorrencia,
    atualizarReconhecimento,
    listarUsuarios
};
