-- Script idempotente para atualizar bancos já existentes (ex.: container na EC2)
-- 1) Corrige o componente Amazon Elastic Block Store para usar '/' em Linux em vez de 'C:/'
-- 2) Garante o cadastro dos componentes de latência (ms) e de segurança/rede ('interno')
-- 3) Associa automaticamente esses componentes de rede às máquinas já cadastradas

USE db_peakstack;

-- 1. Configuração de Disco Linux ('/') e correção do Amazon Elastic Block Store
INSERT INTO configuracao_comp (tipo, unidade_medida, biblioteca, codigo)
SELECT 'Disco', '%', 'psutil', 'disk_usage("/").percent' FROM DUAL
WHERE NOT EXISTS (
    SELECT 1 FROM configuracao_comp
    WHERE tipo = 'Disco' AND unidade_medida = '%' AND codigo = 'disk_usage("/").percent'
);

UPDATE componentes c
JOIN (
    SELECT id FROM configuracao_comp
    WHERE tipo = 'Disco' AND unidade_medida = '%' AND codigo = 'disk_usage("/").percent'
    LIMIT 1
) AS linux_disk
SET c.fk_configuracao_comp = linux_disk.id
WHERE c.nome = 'Amazon Elastic Block Store';

-- 2. Configuração e componente de Latência de rede (ms)
INSERT INTO configuracao_comp (tipo, unidade_medida, biblioteca, codigo)
SELECT 'Rede', 'ms', 'socket', '8.8.8.8:53' FROM DUAL
WHERE NOT EXISTS (
    SELECT 1 FROM configuracao_comp
    WHERE tipo = 'Rede' AND unidade_medida = 'ms' AND biblioteca = 'socket'
);

INSERT INTO componentes (nome, fk_configuracao_comp)
SELECT 'Latência de rede (ms)', cc.id
FROM configuracao_comp cc
WHERE cc.tipo = 'Rede' AND cc.unidade_medida = 'ms' AND cc.biblioteca = 'socket'
  AND NOT EXISTS (
      SELECT 1 FROM componentes c WHERE c.fk_configuracao_comp = cc.id
  )
LIMIT 1;

-- 3. Configurações e componentes internos de rede (conexões, portas, tráfego e pacotes)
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
);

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
  );

-- 4. Vincula latência (ms) e métricas internas de rede a todas as máquinas já cadastradas
INSERT INTO config_maq (fk_componentes, fk_maquina, status_config)
SELECT c.id, m.id, 'Ativo'
FROM componentes c
JOIN configuracao_comp cc ON cc.id = c.fk_configuracao_comp
CROSS JOIN maquina m
WHERE (cc.biblioteca = 'interno' OR (cc.tipo = 'Rede' AND cc.unidade_medida = 'ms'))
  AND NOT EXISTS (
      SELECT 1 FROM config_maq cm
      WHERE cm.fk_maquina = m.id AND cm.fk_componentes = c.id
  );
