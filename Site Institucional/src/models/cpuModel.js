var mysql = require("mysql2");
var database = require("../database/config")

function buscarDadosBoxplot(fkEmpresa, idMaquina, horaInicial) {
    var horas = [];
    for (var i = 0; i < 6; i++) {
        horas.push(horaInicial + i);
    }

    var instrucao = `
        SELECT
            HOUR(l.dt_hr_leitura) AS hora,
            l.valor
        FROM leitura l
        INNER JOIN config_maq cm
            ON cm.id = l.fk_config_maq
        INNER JOIN maquina m
            ON m.id = cm.fk_maquina
        INNER JOIN componentes c
            ON c.id = cm.fk_componentes
        INNER JOIN configuracao_comp cc
            ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaquina}
          AND m.fk_empresa = ${fkEmpresa}
          AND cm.status_config = 'Ativo'
          AND cc.tipo = 'CPU'
          AND cc.unidade_medida = '%'
          AND HOUR(l.dt_hr_leitura) IN (${horas.join(", ")})
          AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
        ORDER BY hora, l.dt_hr_leitura;
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);
    return database.executar(instrucao);
}

function buscarMaiorPico(fkEmpresa, idMaquina) {
    var instrucao = `
        SELECT
            HOUR(l.dt_hr_leitura) AS hora_pico,
            l.valor AS maior_utilizacao,
            DATE_FORMAT(l.dt_hr_leitura, '%d/%m/%Y %H:%i') AS momento_exato
        FROM leitura l
        INNER JOIN config_maq cm
            ON cm.id = l.fk_config_maq
        INNER JOIN maquina m
            ON m.id = cm.fk_maquina
        INNER JOIN componentes c
            ON c.id = cm.fk_componentes
        INNER JOIN configuracao_comp cc
            ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaquina}
          AND m.fk_empresa = ${fkEmpresa}
          AND cm.status_config = 'Ativo'
          AND cc.tipo = 'CPU'
          AND cc.unidade_medida = '%'
          AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
        ORDER BY l.valor DESC, l.dt_hr_leitura DESC
        LIMIT 1;
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);
    return database.executar(instrucao);
}

function buscarFaixaMaisEstavel(fkEmpresa, idMaquina) {
    var instrucao = `
        SELECT
            HOUR(l.dt_hr_leitura)                AS hora,
            COUNT(*)                             AS qtd_leituras,
            ROUND(AVG(l.valor), 2)               AS media,
            ROUND(STDDEV_SAMP(l.valor), 2)       AS desvio_padrao,
            ROUND(STDDEV_SAMP(l.valor) / NULLIF(AVG(l.valor), 0) * 100, 2) AS coef_variacao_pct
        FROM leitura l
        INNER JOIN config_maq cm
            ON cm.id = l.fk_config_maq
        INNER JOIN maquina m
            ON m.id = cm.fk_maquina
        INNER JOIN componentes c
            ON c.id = cm.fk_componentes
        INNER JOIN configuracao_comp cc
            ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaquina}
          AND m.fk_empresa = ${fkEmpresa}
          AND cm.status_config = 'Ativo'
          AND cc.tipo = 'CPU'
          AND cc.unidade_medida = '%'
          AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
        GROUP BY HOUR(l.dt_hr_leitura)
        HAVING COUNT(*) > 1
        ORDER BY desvio_padrao ASC, coef_variacao_pct ASC
        LIMIT 1;
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);
    return database.executar(instrucao);
}

function buscarRankingCpuElevada(fkEmpresa, idMaquina) {
    var instrucao = `
        SELECT
            HOUR(l.dt_hr_leitura) AS hora,
            COUNT(*)              AS qtd_elevadas
        FROM leitura l
        INNER JOIN config_maq cm
            ON cm.id = l.fk_config_maq
        INNER JOIN maquina m
            ON m.id = cm.fk_maquina
        INNER JOIN componentes c
            ON c.id = cm.fk_componentes
        INNER JOIN configuracao_comp cc
            ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaquina}
          AND m.fk_empresa = ${fkEmpresa}
          AND cm.status_config = 'Ativo'
          AND cc.tipo = 'CPU'
          AND cc.unidade_medida = '%'
          AND l.valor >= 85
          AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
        GROUP BY HOUR(l.dt_hr_leitura)
        ORDER BY qtd_elevadas DESC, hora ASC
        LIMIT 6;
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);
    return database.executar(instrucao);
}

function buscarMediasPorHora(fkEmpresa, idMaquina) {
    var instrucao = `
        SELECT
            DATE_FORMAT(l.dt_hr_leitura, '%Y-%m-%d') AS dia,
            HOUR(l.dt_hr_leitura) AS hora,
            ROUND(AVG(l.valor), 2) AS media_cpu
        FROM leitura l
        INNER JOIN config_maq cm
            ON cm.id = l.fk_config_maq
        INNER JOIN maquina m
            ON m.id = cm.fk_maquina
        INNER JOIN componentes c
            ON c.id = cm.fk_componentes
        INNER JOIN configuracao_comp cc
            ON cc.id = c.fk_configuracao_comp
        WHERE m.id = ${idMaquina}
          AND m.fk_empresa = ${fkEmpresa}
          AND cm.status_config = 'Ativo'
          AND cc.tipo = 'CPU'
          AND cc.unidade_medida = '%'
          AND l.dt_hr_leitura >= NOW() - INTERVAL 30 DAY
        GROUP BY dia, hora
        ORDER BY dia, hora;
    `;

    console.log("Executando a instrução SQL: \n" + instrucao);
    return database.executar(instrucao);
}

module.exports = {
buscarDadosBoxplot,
buscarMaiorPico,
buscarFaixaMaisEstavel,
buscarRankingCpuElevada,
buscarMediasPorHora
};