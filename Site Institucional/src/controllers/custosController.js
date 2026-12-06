const { execFile } = require("node:child_process");
const path = require("node:path");
const model = require("../models/custos/custosModel");

async function consultarCotacao() {
    try {
        const url = "https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/1?formato=json";
        const resposta = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (!resposta.ok) return null;
        const cotacao = (await resposta.json())?.[0];
        const taxa = Number(cotacao?.valor);
        if (!Number.isFinite(taxa) || taxa <= 0 || !/^\d{2}\/\d{2}\/\d{4}$/.test(cotacao?.data)) return null;
        return { taxa, data: cotacao.data };
    } catch {
        return null;
    }
}

async function publicarPdfNoSlack(pdf, nome, token, canal) {
    const signal = AbortSignal.timeout(15000);
    async function chamarSlack(metodo, corpo) {
        const formulario = corpo instanceof URLSearchParams;
        const resposta = await fetch(`https://slack.com/api/${metodo}`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": formulario ? "application/x-www-form-urlencoded" : "application/json"
            },
            body: formulario ? corpo : JSON.stringify(corpo),
            signal
        });
        const resultado = await resposta.json();
        if (!resposta.ok || resultado.ok !== true) {
            throw new Error(`${metodo}: ${resultado.error || `HTTP ${resposta.status}`}`);
        }
        return resultado;
    }

    const parametros = new URLSearchParams({ filename: nome, length: String(pdf.length) });
    const arquivo = await chamarSlack("files.getUploadURLExternal", parametros);
    if (!arquivo.file_id || !arquivo.upload_url?.startsWith("https://")) throw new Error("upload_invalido");
    const upload = await fetch(arquivo.upload_url, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: pdf, signal
    });
    if (!upload.ok) throw new Error(`Falha no upload: HTTP ${upload.status}`);

    await chamarSlack("files.completeUploadExternal", {
        files: [{ id: arquivo.file_id, title: nome }],
        channel_id: canal,
        initial_comment: "Relatório de custos da infraestrutura PeakStack."
    });
}

function enviarRelatorio(res, dados, token, canal) {
    const arquivo = path.join(__dirname, "../../../Python/relatorio_custos.py");
    const python = process.platform === "win32" ? "python" : "python3";
    const processo = execFile(python, [arquivo], { encoding: "buffer", timeout: 10000 }, async (erro, pdf) => {
        if (erro || !pdf?.length) {
            console.error("[Custos] Falha ao gerar PDF:", erro?.message || "arquivo vazio");
            return res.status(503).json({ erro: "Não foi possível gerar o relatório PDF." });
        }
        try {
            await publicarPdfNoSlack(pdf, `relatorio-custos-${dados.custos.mes}.pdf`, token, canal);
            return res.json({ mensagem: "Relatório enviado ao Slack." });
        } catch (erroSlack) {
            console.error("[Custos] Falha ao enviar PDF ao Slack:", erroSlack.message);
            return res.status(502).json({ erro: "O Slack não confirmou o envio do relatório." });
        }
    });
    processo.stdin.on("error", erro => console.error("[Custos] Falha ao enviar dados ao gerador:", erro.code));
    processo.stdin.end(JSON.stringify(dados));
}

function enviarRelatorioSlack(req, res) {
    return consultar(req, res, true);
}

async function consultar(req, res, publicarPdf = false) {
    const enviarPdf = publicarPdf === true;
    try {
        const empresas = await model.empresasPeakstack();
        if (empresas.length !== 1) {
            return res.status(409).json({ erro: "O banco precisa ter exatamente uma empresa com nome fantasia PeakStack." });
        }

        const empresa = empresas[0].id;
        const token = process.env.SLACK_BOT_TOKEN?.trim();
        let canal;
        if (enviarPdf) {
            if (!token) {
                return res.status(503).json({ erro: "Configure o token do bot Slack no site." });
            }
            canal = await model.canalSlackDaEmpresa(empresa);
            if (!/^[CG][A-Z0-9]+$/.test(canal || "")) {
                return res.status(503).json({ erro: "Cadastre um canal de alertas válido para a PeakStack." });
            }
        }
        const instanciasEc2 = await model.listarInstanciasEc2(empresa);
        if (!instanciasEc2.length) {
            const mensagem = "Aguardando registros do Captura_EC2 no banco.";
            return enviarPdf ? res.status(409).json({ erro: mensagem }) : res.json({ estado: "aguardando", mensagem });
        }
        if (instanciasEc2.length > 1) return res.status(409).json({ erro: "O painel espera uma única EC2 registrada para a PeakStack." });

        const instanciaEc2 = instanciasEc2[0];

        const [capturas, periodos, leituras] = await Promise.all([
            model.ultimaCaptura(empresa, instanciaEc2),
            model.periodo(empresa, instanciaEc2),
            model.metricas(empresa, instanciaEc2.fk_maquina)
        ]);
        
        if (!capturas.length) {
            const mensagem = "Aguardando captura da EC2.";
            return enviarPdf ? res.status(409).json({ erro: mensagem }) : res.json({ estado: "aguardando", mensagem });
        }
        
        const linha = capturas[0];
        const dados = typeof linha.dados === "string" ? JSON.parse(linha.dados) : linha.dados;
        
        if (!dados || dados.instancia_id !== instanciaEc2.instancia_id || dados.identidade?.regiao !== instanciaEc2.regiao) {
            throw new Error("Snapshot EC2 inválido.");
        }
        
        const metricas = {};
        for (const leitura of leituras) {
            const tipo = leitura.tipo.toLowerCase();
            const valor = leitura.valor === null ? NaN : Number(leitura.valor);
            const idadeLeitura = Number(leitura.idade_segundos);
            if (!metricas[tipo] && Number.isFinite(valor)) metricas[tipo] = {
                valor, capturado_em_local: leitura.capturado_em_local,
                desatualizada: leitura.idade_segundos === null || !Number.isFinite(idadeLeitura) || idadeLeitura > 60 || idadeLeitura < -5
            };
        }
        const idade = Date.now() - Date.parse(linha.capturado_em);
        const idadeInventario = Date.now() - Date.parse(linha.inventario_consultado_em);
        const [custos, cotacao] = await Promise.all([
            model.obterPainel(empresa, instanciaEc2),
            !enviarPdf && req.query.cotacao === "1" ? consultarCotacao() : undefined
        ]);
        const painel = {
            estado: "disponivel", atualizado_em: new Date().toISOString(),
            maquina: { id: instanciaEc2.fk_maquina, nome: linha.maquina },
            identidade: dados.identidade, inventario: dados.inventario ?? null,
            estado_inventario: linha.estado_inventario === "atualizado" && (!Number.isFinite(idadeInventario) || idadeInventario > 360000 || idadeInventario < -5000)
                ? "desatualizado" : linha.estado_inventario,
            erro_inventario: dados.erro_inventario?.mensagem || null,
            capturado_em: linha.capturado_em,
            captura_desatualizada: !Number.isFinite(idade) || idade > 60000 || idade < -5000,
            periodo: periodos[0], metricas, custos
        };
        if (enviarPdf) {
            if (!custos.mes) return res.status(503).json({ erro: custos.mensagem });
            return enviarRelatorio(res, painel, token, canal);
        }
        return res.json({ ...painel, cotacao });
    } catch (erro) {
        console.error("[Custos] Falha na leitura do banco:", erro.code || erro.message);
        return res.status(503).json({ erro: "Não foi possível carregar as capturas. Verifique a conexão e a tabela ec2_captura no banco usado pelo Node." });
    }
}

module.exports = { consultar, enviarRelatorioSlack };
