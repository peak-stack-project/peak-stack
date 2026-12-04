
var database = require("../database/config");

function resumo(idEmpresa) {
    var instrucaoSql = `
        SELECT
            COUNT(CASE
                WHEN d.consciente = 0 THEN 1
            END) AS abertas,

            COUNT(CASE
                WHEN d.situacao = 'Crítico'
                 AND d.consciente = 0 THEN 1
            END) AS criticas,

            COUNT(CASE
                WHEN d.consciente = 1 THEN 1
            END) AS investigacao,

            COUNT(CASE WHEN d.consciente = 2 THEN 1 END) AS resolvidas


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

    if (filtros.prioridade === "P1") {
        where += " AND d.situacao = 'Crítico' ";
    } else if (filtros.prioridade === "P2") {
        where += " AND d.situacao = 'Alerta' ";
    }

    if (filtros.situacao === "Pendente") {
        where += " AND d.consciente = 0 ";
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
                ELSE 'P2'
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
            FIELD(d.situacao, 'Crítico', 'Alerta'),
            d.consciente ASC,
            l.dt_hr_leitura DESC;
    `;

    return database.executar(instrucaoSql);
}


function listarServidores(idEmpresa) {
    var instrucaoSql = `
        SELECT DISTINCT
            m.id,
            m.nome
        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id

        WHERE m.fk_empresa = ${idEmpresa}
          AND d.situacao IN ('Crítico', 'Alerta')
          AND l.dt_hr_leitura >= NOW() - INTERVAL 24 HOUR

        ORDER BY m.nome;
    `;

    return database.executar(instrucaoSql);
}

function buscarDetalhe(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            d.id AS idOcorrencia,
            CASE
                WHEN d.consciente = 2 THEN 'Resolvida'
                WHEN d.consciente = 1 THEN 'Em investigação'
                ELSE 'Pendente'
            END AS situacao,

            d.consciente,
            d.situacao AS gravidade,
            d.descricao,
            l.dt_hr_leitura AS aberta,

            m.id AS idMaquina,
            m.nome AS servidor,
            cc.tipo AS tipoComponente,

            (
                SELECT l2.valor
                FROM leitura l2
                INNER JOIN config_maq cm2
                    ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2
                    ON cm2.fk_componentes = c2.id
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
                INNER JOIN config_maq cm2
                    ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2
                    ON cm2.fk_componentes = c2.id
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
                INNER JOIN config_maq cm2
                    ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2
                    ON cm2.fk_componentes = c2.id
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
                INNER JOIN config_maq cm2
                    ON l2.fk_config_maq = cm2.id
                INNER JOIN componentes c2
                    ON cm2.fk_componentes = c2.id
                INNER JOIN configuracao_comp cc2
                    ON c2.fk_configuracao_comp = cc2.id
                WHERE cm2.fk_maquina = m.id
                  AND cc2.unidade_medida = 'ms'
                ORDER BY l2.dt_hr_leitura DESC
                LIMIT 1
            ) AS latencia

        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN componentes c ON cm.fk_componentes = c.id
        INNER JOIN configuracao_comp cc
            ON c.fk_configuracao_comp = cc.id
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
            l2.valor,
            l2.dt_hr_leitura AS dt_hr,
            cc2.tipo AS componente,
            cc2.unidade_medida,
            d2.situacao,
            d2.descricao

        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id

        INNER JOIN config_maq cm2
            ON cm2.fk_maquina = cm.fk_maquina
           AND cm2.fk_componentes = cm.fk_componentes

        INNER JOIN leitura l2
            ON l2.fk_config_maq = cm2.id

        INNER JOIN componentes c2
            ON cm2.fk_componentes = c2.id

        INNER JOIN configuracao_comp cc2
            ON c2.fk_configuracao_comp = cc2.id

        LEFT JOIN discretizada d2
            ON d2.fk_leitura = l2.id

        WHERE m.fk_empresa = ${idEmpresa}
          AND d.id = ${idOcorrencia}

        ORDER BY l2.dt_hr_leitura DESC
        LIMIT 10;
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

        WHERE d.id = ${idOcorrencia}
          AND m.fk_empresa = ${idEmpresa};
    `;

    return database.executar(instrucaoSql);
}

function buscarOcorrencia(idEmpresa, idOcorrencia) {
    var instrucaoSql = `
        SELECT
            d.id,
            d.consciente,
            d.situacao
        FROM discretizada d
        INNER JOIN leitura l ON d.fk_leitura = l.id
        INNER JOIN config_maq cm ON l.fk_config_maq = cm.id
        INNER JOIN maquina m ON cm.fk_maquina = m.id

        WHERE d.id = ${idOcorrencia}
          AND m.fk_empresa = ${idEmpresa};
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

module.exports = {
    resumo,
    listarOcorrencias,
    listarServidores,
    buscarDetalhe,
    buscarHistorico,
    atualizarReconhecimento,
    buscarOcorrencia,
    listarUsuarios
};
