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
            d.consciente ASC,
            l.dt_hr_leitura DESC
        LIMIT 50;
    `;

    return database.executar(instrucaoSql);
}
