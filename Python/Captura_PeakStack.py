import psutil
import mysql.connector
from rich import print
import time as t
from datetime import datetime
import importlib
import socket
import os
from pathlib import Path
from dotenv import load_dotenv
from slack_sdk import WebClient
from slack_sdk.errors import SlackApiError

load_dotenv(Path(__file__).with_name(".env"), override=True)


def variavel_obrigatoria(nome):
    valor = os.getenv(nome)
    if not valor:
        raise RuntimeError(f"A variável {nome} não foi definida no arquivo .env")
    return valor

INTERVALO = 10

BIBLIOTECAS_PERMITIDAS = {"psutil", "socket"}

BYTES = {"B": 1, "KB": 1024, "MB": 1024**2, "GB": 1024**3, "TB": 1024**4}

NIVEIS = {1: ("Normal", "green"), 2: ("Alerta", "yellow"), 3: ("Crítico", "red")}

LIMITES_PADRAO = {
    "cpu":              ("maior",60, 60, "%"),
    "ram":              ("maior", 60, 80, "%"),
    "disco":            ("maior", 60, 71, "%"),
    "memória restante": ("menor", 40, 15, "%"),
    "pacotes perdidos": ("maior", 50, 500, None),
    "rede":             ("maior", 100, 200, "ms"),   # latência; só vale para Rede em ms
}

# Velocidade de rede: guarda o contador da captura anterior de cada componente
# (codigo no banco: 'delta bytes_recv (Mbps)' ou 'delta bytes_sent (Mbps)')
contador_anterior = {}

# Latência da rede: quantas conexões TCP por captura e quanto esperar cada uma
LATENCIA_TENTATIVAS = 3
LATENCIA_TIMEOUT = 1  # segundos

DB = dict(
    user=variavel_obrigatoria("DB_USER"),
    password=variavel_obrigatoria("DB_PASSWORD"),
    host=variavel_obrigatoria("DB_HOST"),
    port=int(variavel_obrigatoria("DB_PORT")),
    database=variavel_obrigatoria("DB_NAME"),
    use_pure=True,
    auth_plugin='mysql_native_password'
)


SLACK_TOKEN = variavel_obrigatoria("SLACK_BOT_TOKEN")
slack_client = WebClient(token=SLACK_TOKEN)

INTERVALO_ALERTAS_SEGUNDOS = 10 
ultimo_alerta = {}

conexoes_anteriores = set()
portas_anteriores = set()
rede_anterior = None
tempo_anterior = None


def coletar_conexoes():
    global conexoes_anteriores, portas_anteriores, rede_anterior, tempo_anterior

    conexoes = psutil.net_connections(kind="inet")

    estados = {}
    portas = set()
    atuais = set()

    for c in conexoes:
        estados[c.status] = estados.get(c.status, 0) + 1
        if c.status == "LISTEN":
            portas.add(c.laddr.port)
        if c.raddr:
            atuais.add((c.laddr.ip, c.laddr.port, c.raddr.ip, c.raddr.port))

    primeiro_ciclo = rede_anterior is None
    agora_t = t.monotonic()
    rede = psutil.net_io_counters()

    download = 0.0
    upload = 0.0
    novas_conexoes = 0
    portas_novas = 0

    if not primeiro_ciclo:
        segundos = max(agora_t - tempo_anterior, 0.001)
        download = max(0.0, (rede.bytes_recv - rede_anterior.bytes_recv) * 8 / 1_000_000 / segundos)
        upload = max(0.0, (rede.bytes_sent - rede_anterior.bytes_sent) * 8 / 1_000_000 / segundos)
        novas_conexoes = len(atuais - conexoes_anteriores)
        portas_novas = len(portas - portas_anteriores)

    conexoes_anteriores = atuais
    portas_anteriores = portas
    rede_anterior = rede
    tempo_anterior = agora_t

    return {
        "total": len(conexoes),
        "established": estados.get("ESTABLISHED", 0),
        "time_wait": estados.get("TIME_WAIT", 0),
        "close_wait": estados.get("CLOSE_WAIT", 0),
        "syn_recv": estados.get("SYN_RECV", 0),
        "novas_conexoes": novas_conexoes,
        "portas_abertas": len(portas),
        "portas_novas": portas_novas,
        "download_mbps": round(download, 2),
        "upload_mbps": round(upload, 2),
        "erros": rede.errin + rede.errout,
        "descartados": rede.dropin + rede.dropout,
    }



SQL_COMPONENTES = """
    SELECT cm.id AS cm_id,
           cm.fk_componentes,
           m.fk_empresa,
           c.nome,
           cc.tipo,
           cc.unidade_medida,
           cc.biblioteca,
           cc.codigo
    FROM maquina m
    JOIN config_maq cm    ON cm.fk_maquina = m.id
    JOIN componentes c          ON c.id = cm.fk_componentes
    JOIN configuracao_comp cc   ON cc.id = c.fk_configuracao_comp
    WHERE UPPER(m.mac_address) = %s
      AND cm.status_config = 'Ativo'
"""


def identificar_tipo(tipo, nome):
    """Usa o tipo cadastrado em configuracao_comp (CPU, RAM, Disco...); se vier vazio, tenta o nome."""
    return (tipo or nome or "").strip().lower()


def ajustar_codigo_ao_so(codigo):
    """O banco pode ter o disco cadastrado como disk_usage("C:/") (Windows).
    Em Linux esse caminho não existe, então troca pela raiz '/' (e vice-versa no Windows)."""
    if os.name == "nt":
        return codigo.replace('disk_usage("/")', 'disk_usage("C:/")').replace("disk_usage('/')", "disk_usage('C:/')")
    for caminho in ('"C:/"', "'C:/'", '"C:\\\\"', "'C:\\\\'", '"C:\\"', "'C:\\'"):
        codigo = codigo.replace(f"disk_usage({caminho})", 'disk_usage("/")')
    return codigo


def medir_latencia(codigo):
    """Latência em ms: média do tempo para abrir uma conexão TCP com 'host:porta' (ex.: 8.8.8.8:53).
    Usamos TCP em vez de ping (ICMP) porque o ping precisa de permissão de administrador."""
    host, porta = codigo.strip().rsplit(":", 1)
    tempos = []
    for _ in range(LATENCIA_TENTATIVAS):
        inicio = t.perf_counter()
        try:
            with socket.create_connection((host, int(porta)), timeout=LATENCIA_TIMEOUT):
                tempos.append((t.perf_counter() - inicio) * 1000)
        except OSError:
            pass  # tentativa perdida (timeout / sem rede)
    if not tempos and int(porta) != 443:
        for _ in range(LATENCIA_TENTATIVAS):
            inicio = t.perf_counter()
            try:
                with socket.create_connection((host, 443), timeout=LATENCIA_TIMEOUT):
                    tempos.append((t.perf_counter() - inicio) * 1000)
            except OSError:
                pass
    if not tempos:
        raise ConnectionError(f"sem resposta de {host}:{porta}")
    return sum(tempos) / len(tempos)


def medir_velocidade(cm_id, codigo, psutil):
    """Mbps = (bytes agora - bytes na captura anterior) * 8 / segundos / 1.000.000.
    Na primeira captura ainda não tem com o que comparar, então devolve None (não grava)."""
    contador = codigo.split()[1]  # 'bytes_recv' ou 'bytes_sent'
    agora_bytes = getattr(psutil.net_io_counters(), contador)
    agora_seg = t.monotonic()

    anterior = contador_anterior.get(cm_id)
    contador_anterior[cm_id] = (agora_bytes, agora_seg)
    if anterior is None or agora_seg <= anterior[1] or agora_bytes < anterior[0]:
        return None
    return (agora_bytes - anterior[0]) * 8 / (agora_seg - anterior[1]) / 1_000_000


def nivel_padrao(tipo, valor, unidade):
    """Classifica usando os limites padrão do código (1=Normal, 2=Alerta, 3=Crítico)."""
    regra = LIMITES_PADRAO.get(tipo)
    if regra is None:
        return None 

    sentido, atencao, critico, unidade_exigida = regra
    if unidade_exigida and unidade != unidade_exigida:
        return None  
    if sentido == "maior":
        if valor >= critico:
            return 3
        if valor >= atencao:
            return 2
    else: 
        if valor < critico:
            return 3
        if valor <= atencao:
            return 2
    return 1


def classificar(tipo, valor, unidade, faixas):
    """Usa os limites da empresa (banco); se não houver, cai no padrão do código."""
    if faixas:
        niveis = [
            f["nivel"] for f in faixas
            if (f["valor_min"] is None or valor >= float(f["valor_min"]))
            and (f["valor_max"] is None or valor <= float(f["valor_max"]))
        ]
        if niveis:
            return max(niveis)
    return nivel_padrao(tipo, valor, unidade)


def notificar_slack(cursor, fk_empresa, mac, cm_id, nome_comp, valor, unidade, nivel):
    """Busca o canal cadastrado na tabela slack pela fk_empresa, envia via SDK e grava o log."""
    agora_ts = t.time()
    chave = (cm_id, nivel)

    if agora_ts - ultimo_alerta.get(chave, 0) < INTERVALO_ALERTAS_SEGUNDOS:
        return

    cursor.execute(
        "SELECT canal FROM slack WHERE fk_empresa = %s AND canal IS NOT NULL LIMIT 1",
        (fk_empresa,),
    )
    config_slack = cursor.fetchone()
    if not config_slack or not config_slack.get("canal"):
        print(f"[yellow]Aviso: Empresa {fk_empresa} sem canal cadastrado na tabela slack.[/yellow]")
        return

    canal_id = config_slack["canal"]
    situacao = NIVEIS[nivel][0]
    emoji = "⚠️" if nivel == 2 else "🚨"

    titulo = f"{situacao}: {nome_comp}"
    descricao = f"Máquina {mac} atingiu {valor} {unidade} ({situacao})."

    try:

        slack_client.chat_postMessage(
                    channel=canal_id,
                    text=f"*{emoji} {titulo}*\n{descricao}"
                )
        
        cursor.execute(
                    "INSERT INTO slack (titulo, descricao, canal, fk_empresa) VALUES (%s, %s, %s, %s)",
                    (titulo[:45], descricao[:200], canal_id, fk_empresa),
        )

        ultimo_alerta[chave] = agora_ts
        print(f"[cyan]Notificação enviada ao Slack ({canal_id})[/cyan]")

    except SlackApiError as e:
        print(f"[red]Erro na API do Slack: {e.response['error']}[/red]")


def capturar():
    mac = variavel_obrigatoria("MAC_ADDRESS").upper().replace(":", "").replace("-", "")
    if not mac:
        raise RuntimeError("Não foi possível obter o MAC desta máquina")

    cnx = mysql.connector.connect(**DB)
    try:
        cursor = cnx.cursor(dictionary=True)

        cursor.execute(SQL_COMPONENTES, (mac,))
        componentes = cursor.fetchall()
        if not componentes:
            print(f"[yellow]Nenhum componente ativo para a máquina {mac}[/yellow]")
            return

        fk_empresa = componentes[0]["fk_empresa"]
        ids = list({c["fk_componentes"] for c in componentes})
        cursor.execute(
            "SELECT fk_componentes, nivel, valor_min, valor_max FROM limites "
            f"WHERE fk_empresa = %s AND fk_componentes IN ({','.join(['%s'] * len(ids))})",
            [fk_empresa, *ids],
        )
        limites = {}
        for l in cursor.fetchall():
            limites.setdefault(l["fk_componentes"], []).append(l)

        cursor.execute("SELECT NOW() AS agora")
        agora = cursor.fetchone()["agora"]
        leituras = []
        print(f"\n[blue]{agora:%H:%M:%S}[/blue]  máquina [bold]{mac}[/bold]")
        resumo_rede = coletar_conexoes() if any(c["biblioteca"] == "interno" for c in componentes) else None

        for c in componentes:
            try:
                if c["biblioteca"] == "interno":
                    bruto = resumo_rede[c["codigo"]]
                else:
                    if c["biblioteca"] not in BIBLIOTECAS_PERMITIDAS:
                        raise ValueError(f"biblioteca '{c['biblioteca']}' não permitida")

                    modulo = importlib.import_module(c["biblioteca"])
                    codigo = c["codigo"].strip()
                    if c["biblioteca"] == "socket":
                        bruto = medir_latencia(codigo)
                    elif codigo.startswith("delta "):
                        bruto = medir_velocidade(c["cm_id"], codigo, modulo)
                        if bruto is None:
                            print(f"{c['nome']}: [dim]aguardando a 2ª captura para calcular a velocidade[/dim]")
                            continue
                    else:
                        espaco = {**vars(modulo), modulo.__name__: modulo}
                        bruto = eval(ajustar_codigo_ao_so(codigo), {"__builtins__": {}}, espaco)

                unidade = (c["unidade_medida"] or "").strip()
                valor = round(float(bruto) / BYTES.get(unidade.upper(), 1), 2)

                tipo = identificar_tipo(c["tipo"], c["nome"])
                nivel = classificar(tipo, valor, unidade, limites.get(c["fk_componentes"]))
                situacao, cor = NIVEIS.get(nivel, ("Sem limite", "white"))

                leituras.append((valor, agora, c["cm_id"], nivel, c["nome"], unidade))
                print(f"{c['nome']}: [bold {cor}]{valor} {unidade}[/bold {cor}] ({situacao})")

            except Exception as erro:
                print(f"[red]Falha ao capturar '{c['nome']}': {erro}[/red]")

        if leituras:
            for valor, dt_hr, cm_id, nivel, nome_comp, unidade in leituras:
                cursor.execute(
                    "INSERT INTO leitura (valor, dt_hr_leitura, fk_config_maq) "
                    "VALUES (%s, %s, %s)",
                    (valor, dt_hr, cm_id),
                )
                if nivel is not None:
                    situacao = NIVEIS[nivel][0]
                    descricao = f"{nome_comp}: {valor} {unidade} ({situacao})."
                    cursor.execute(
                        "INSERT INTO discretizada "
                        "(fk_leitura, situacao, descricao, consciente) "
                        "VALUES (%s, %s, %s, %s)",
                        (cursor.lastrowid, situacao, descricao, False),
                    )

                    if nivel in (2, 3):
                        notificar_slack(
                            cursor, fk_empresa, mac, cm_id, nome_comp, valor, unidade, nivel
                        )
            cnx.commit()
    finally:
        cnx.close()


if __name__ == "__main__":
    while True:
        inicio_captura = t.monotonic()
        try:
            capturar()
        except mysql.connector.Error as erro:
            print(f"[red]Erro de banco: {erro}[/red]")
        t.sleep(max(0, INTERVALO - (t.monotonic() - inicio_captura)))
