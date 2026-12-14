"""Invariantes do AGENTS.md conferidas no código-fonte (backend e Electron).

Complementa test_invariants.py (agente e API em execução). Se um destes testes falhar, a mudança
quebrou uma regra de segurança do projeto: reveja a mudança, não o teste.
"""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
BACKEND = RAIZ / "backend"
DESKTOP = RAIZ / "desktop"
CHAVE = "gsk_ChaveDeTesteMuitoSecreta123"


def _python_do_app() -> list[Path]:
    return sorted([*(BACKEND / "app").rglob("*.py"), *(BACKEND / "cleanchain_mcp").rglob("*.py")])


def _ts_do_electron() -> list[Path]:
    return sorted([*(DESKTOP / "main").glob("*.ts"), *(DESKTOP / "preload").glob("*.ts")])


def _rel(p: Path) -> str:
    return p.relative_to(RAIZ).as_posix()


# ------------------------------------------------------------------ 2/4. só a Lixeira, só no cleanup

# Chamadas que apagam/movem arquivos. Métodos (Path.unlink…) contam pelo nome; os de nome comum
# (remove, rename, replace, move) só quando chamados em os/shutil, para não pegar list.remove etc.
_SEMPRE = {"send2trash", "unlink", "rmdir", "rmtree", "removedirs", "truncate"}
_EM_OS_SHUTIL = {"remove", "rename", "replace", "move"}
# Únicas exceções: a exclusão aprovada (Lixeira) e os arquivos do próprio app (scans antigos e a
# troca atômica do JSON do scan).
PERMITIDAS = {
    ("backend/app/tools/cleanup.py", "send2trash"),
    ("backend/app/storage.py", "f.unlink"),
    ("backend/app/storage.py", "os.replace"),
}


def _chamadas_que_alteram_o_disco() -> set[tuple[str, str]]:
    achadas: set[tuple[str, str]] = set()
    for arquivo in _python_do_app():
        for no in ast.walk(ast.parse(arquivo.read_text(encoding="utf-8"))):
            if not isinstance(no, ast.Call):
                continue
            f = no.func
            nome = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
            base = f.value.id if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) else None
            if nome in _SEMPRE or (nome in _EM_OS_SHUTIL and base in {"os", "shutil"}):
                achadas.add((_rel(arquivo), ast.unparse(f)))
    return achadas


def test_so_o_cleanup_manda_para_a_lixeira_e_nada_mais_apaga():
    assert _chamadas_que_alteram_o_disco() <= PERMITIDAS


def test_a_exclusao_continua_indo_para_a_lixeira():
    assert ("backend/app/tools/cleanup.py", "send2trash") in _chamadas_que_alteram_o_disco()


# ------------------------------------------------------------------ 9. sessão


def test_so_health_e_bootstrap_dispensam_a_sessao():
    from app import sessao

    assert sessao.LIVRES == frozenset({"/health", "/bootstrap"})


# ------------------------------------------------------------------ 10. Electron endurecido


def test_preferencias_da_janela_continuam_endurecidas():
    texto = (DESKTOP / "main" / "seguranca.ts").read_text(encoding="utf-8")
    for exigido in (
        "contextIsolation: true",
        "sandbox: true",
        "nodeIntegration: false",
        "nodeIntegrationInWorker: false",
        "nodeIntegrationInSubFrames: false",
        "webSecurity: true",
        "allowRunningInsecureContent: false",
    ):
        assert exigido in texto, f"seguranca.ts perdeu {exigido!r}"


@pytest.mark.parametrize(
    "proibido",
    [
        r"nodeIntegration(InWorker|InSubFrames)?\s*:\s*true",
        r"contextIsolation\s*:\s*false",
        r"sandbox\s*:\s*false",
        r"webSecurity\s*:\s*false",
        r"allowRunningInsecureContent\s*:\s*true",
        r"enableRemoteModule",
        r"experimentalFeatures\s*:\s*true",
    ],
)
def test_nenhum_arquivo_do_electron_afrouxa_a_janela(proibido):
    achados = [_rel(p) for p in _ts_do_electron() if re.search(proibido, p.read_text(encoding="utf-8"))]
    assert not achados, achados


def test_toda_janela_usa_as_preferencias_seguras():
    for p in _ts_do_electron():
        for linha in p.read_text(encoding="utf-8").splitlines():
            if "webPreferences:" in linha:
                assert "preferenciasSeguras(" in linha, f"{_rel(p)}: {linha.strip()}"


def test_preload_expoe_so_a_ponte_e_nao_o_ipc_cru():
    texto = (DESKTOP / "preload" / "preload.ts").read_text(encoding="utf-8")
    assert re.findall(r"exposeInMainWorld\(\s*'([^']+)'", texto) == ["cleanchain"]
    # ipcRenderer só pode aparecer chamando invoke/on/removeListener, nunca entregue inteiro.
    codigo = "\n".join(lin for lin in texto.splitlines() if not lin.lstrip().startswith("import "))
    assert not re.search(r"[:{,(]\s*ipcRenderer\s*[,})]", codigo)


def test_fuses_continuam_ligados():
    yml = (DESKTOP / "electron-builder.yml").read_text(encoding="utf-8")
    bloco = yml.split("electronFuses:", 1)[1].split("\n\n", 1)[0]
    fuses = dict(re.findall(r"^\s+(\w+):\s*(\w+)", bloco, flags=re.M))
    assert fuses == {
        "runAsNode": "false",
        "enableCookieEncryption": "true",
        "enableNodeOptionsEnvironmentVariable": "false",
        "enableNodeCliInspectArguments": "false",
        "enableEmbeddedAsarIntegrityValidation": "true",
        "onlyLoadAppFromAsar": "true",
        "grantFileProtocolExtraPrivileges": "false",
        "loadBrowserProcessSpecificV8Snapshot": "false",
    }


def test_csp_do_electron_e_do_backend_sao_iguais():
    from app.interface import CSP

    ts = (DESKTOP / "main" / "seguranca.ts").read_text(encoding="utf-8")
    bloco = ts.split("export const CSP = [", 1)[1].split("].join", 1)[0]
    assert "; ".join(re.findall(r'"([^"]+)"', bloco)) == CSP


# ------------------------------------------------------------------ 14. camada de plataforma

_SISTEMA_PY = re.compile(r"\bsys\.platform\b|\bplatform\.(system|mac_ver|win32_ver)\(|\bos\.name\b")
_SISTEMA_TS = re.compile(r"\bprocess\.platform\b|\bos\.platform\(|\bos\.type\(")


def test_nada_de_if_de_sistema_fora_da_plataforma_no_backend():
    plataforma = BACKEND / "app" / "plataforma"
    achados = [
        _rel(p)
        for p in _python_do_app()
        if plataforma not in p.parents and _SISTEMA_PY.search(p.read_text(encoding="utf-8"))
    ]
    assert not achados, achados


def test_nada_de_if_de_sistema_fora_da_plataforma_no_electron():
    achados = []
    for p in _ts_do_electron():
        if p.name == "plataforma.ts":
            continue
        for linha in p.read_text(encoding="utf-8").splitlines():
            # Única exceção: o preload (sandbox, não importa módulos locais) entrega o nome do
            # sistema à interface como dado, sem decidir nada (vira a classe is-mac no main.jsx).
            if p.name == "preload.ts" and linha.strip() == "sistema: process.platform,":
                continue
            if _SISTEMA_TS.search(linha):
                achados.append(f"{_rel(p)}: {linha.strip()}")
    assert not achados, achados


# ------------------------------------------------------------------ 15. MCP só lê e propõe


def test_mcp_tem_so_as_ferramentas_de_leitura_e_proposta():
    import asyncio

    from cleanchain_mcp.servidor import servidor

    ferramentas = {t.name: t for t in asyncio.run(servidor.list_tools())}
    leitura = {"get_last_scan_summary", "get_folder_details", "get_cleanup_opportunities", "list_folder",
               "get_proposal_status"}
    assert set(ferramentas) == leitura | {"propose_cleanup"}
    for nome in leitura:
        assert ferramentas[nome].annotations.read_only_hint is True, nome
    # Propor não apaga: quem decide é o usuário, no app.
    assert ferramentas["propose_cleanup"].annotations.destructive_hint is False


# ------------------------------------------------------------------ 11. a chave nunca aparece


def test_sem_segredos_tira_a_chave_em_uso_e_formatos_de_chave(monkeypatch):
    from app import config

    monkeypatch.setenv("GROQ_API_KEY", CHAVE)
    monkeypatch.setenv("CLEANCHAIN_MCP_TOKEN", "token-mcp-aleatorio-123456")
    texto = f"401 {CHAVE} token-mcp-aleatorio-123456 sk-proj-abcDEF123456_xyz task-1234567890"
    assert config.sem_segredos(texto) == "401 *** *** *** task-1234567890"


def test_erro_do_provedor_no_chat_nao_mostra_a_chave(monkeypatch):
    from app import stream

    monkeypatch.setenv("GROQ_API_KEY", CHAVE)
    msg = stream._friendly_error(RuntimeError(f"AuthenticationError: Invalid API Key {CHAVE}"))
    assert CHAVE not in msg and "***" in msg


def test_erro_na_transcricao_nao_mostra_a_chave(monkeypatch):
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient

    from app import server

    monkeypatch.setenv("GROQ_API_KEY", CHAVE)

    def falha(*_a, **_k):
        raise ValueError(f"Incorrect API key provided: {CHAVE}")

    monkeypatch.setattr(server, "transcribe_audio", falha)
    cliente = TestClient(server.app, base_url="http://127.0.0.1")
    r = cliente.post("/api/transcribe", files={"audio": ("fala.webm", b"x" * 10, "audio/webm")})
    assert r.status_code == 502
    assert CHAVE not in r.text


def test_iniciar_o_agente_nao_escreve_a_chave(monkeypatch, capsys, caplog):
    import logging

    from app import agent as agent_mod

    caplog.set_level(logging.DEBUG)
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", CHAVE)
    agent_mod.build_agent()
    saida = capsys.readouterr()
    assert CHAVE not in saida.out + saida.err + caplog.text


def test_nenhum_log_do_electron_cita_a_chave():
    # O Electron nunca loga variáveis com a chave; a saída do backend passa pelo filtro
    # (desktop/main/ocultar.ts, testado em desktop/tests/ocultar.spec.ts).
    # Olha só o código dentro do log (interpolações e argumentos), não o texto fixo da mensagem:
    # "chave removida" pode; `${chave}` ou log.info(x, envChave) não.
    chamada = re.compile(r"\b(?:log\w*|console)\.\w+\((.*)\)", re.I)
    literal = re.compile(r"'[^']*'|\"[^\"]*\"|`(?:[^`$]|\$(?!\{))*")
    perigoso = re.compile(r"chave|api_?key|envChave|envDoBackend|segredo|token", re.I)
    achados = []
    for p in _ts_do_electron():
        for linha in p.read_text(encoding="utf-8").splitlines():
            m = chamada.search(linha.split("//", 1)[0])
            if m and perigoso.search(literal.sub("", m.group(1))):
                achados.append(f"{_rel(p)}: {linha.strip()}")
    assert not achados, achados
    backend_ts = (DESKTOP / "main" / "backend.ts").read_text(encoding="utf-8")
    assert "logBackend[nivel](ocultar(linha))" in backend_ts


# ------------------------------------------------------------------ atualização sem assinatura


def test_so_o_build_assinado_atualiza_sozinho():
    # Instalar sozinho, sem assinatura de código, confiaria só no hash do próprio Release. A
    # atualização automática depende da marca "cleanchainAssinado", que só o Release grava, e só
    # no caminho em que assina todos os binários (e confere antes de publicar).
    texto = (DESKTOP / "main" / "plataforma.ts").read_text(encoding="utf-8")
    assert "if (buildAssinado() && (SISTEMA === 'windows' || SISTEMA === 'macos')) return 'automatica';" in texto
    assert texto.count("return 'automatica'") == 1
    assert "pacote?.cleanchainAssinado === true" in texto

    pacote = json.loads((DESKTOP / "package.json").read_text(encoding="utf-8"))
    assert "cleanchainAssinado" not in pacote  # desenvolvimento e builds sem certificado: só avisa

    release = (RAIZ / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    assert release.count("cleanchainAssinado=true") == 1
    # As linhas logo antes da marca: ela só é gravada dentro do "se assinou".
    antes = release.split("cleanchainAssinado=true")[0].splitlines()[-3:]
    assert any('if [ "$ASSINAR" = "true" ] || [ "$ASSINAR_MAC" = "true" ]; then' in linha for linha in antes)


def test_sem_assinatura_de_codigo_so_instala_o_que_a_chave_propria_assinou():
    # Modo "verificada" (Windows sem assinatura de código, Linux): o app baixa e instala, mas só
    # depois de conferir a assinatura Ed25519 do Release, feita fora do GitHub
    # (desktop/main/atualizacao-regras.ts, testes em desktop/tests/atualizacao.spec.ts).
    texto = (DESKTOP / "main" / "atualizacao.ts").read_text(encoding="utf-8")
    assert "autoUpdater.autoDownload = MODO === 'automatica';" in texto  # nunca baixa sem conferir
    assert "autoUpdater.disableDifferentialDownload = true;" in texto  # o sha512 assinado é do arquivo inteiro
    # A assinatura: assinaturaConfere só devolve true depois de conferir(...) passar.
    funcao = texto.split("async function assinaturaConfere")[1].split("\nasync function ")[0]
    assert funcao.index("conferir(conteudo, info, CHAVE_PUBLICA)") < funcao.rindex("return true;")
    assert funcao.count("return true;") == 1
    # Um único downloadUpdate, e ele vem depois da assinatura conferida e da versão conferida.
    assert texto.count("downloadUpdate(") == 1
    corpo = texto.split("async function conferirEBaixar")[1].split("\nasync function ")[0]
    assert corpo.index("if (!(await assinaturaConfere(info))) return;") < corpo.index(
        "versaoConferida = info.version"
    ) < corpo.index("downloadUpdate(")
    # Instalar ao fechar é desligado se a versão baixada não for a conferida.
    assert "info.version !== versaoConferida" in texto

    # macOS sem a assinatura da Apple (modo dmg): só o .dmg de uma versão conferida é baixado; o
    # sha512 assinado é conferido antes de o arquivo ganhar o nome final, e a marca de quarentena
    # (Gatekeeper) vem antes de abrir.
    dmg = texto.split("async function conferirDmg")[1].split("\nasync function ")[0]
    assert dmg.index("if (!(await assinaturaConfere(info))) return;") < dmg.index("dmgConferido = {")
    baixar = texto.split("async function baixarDmg")[1].split("\nexport function ")[0]
    assert baixar.index("await salvarConferindo(resposta, destino, dmg.sha512") < baixar.index(
        "await marcarComoBaixado(destino)"
    ) < baixar.index("shell.openPath(destino)")
    regras = (DESKTOP / "main" / "atualizacao-regras.ts").read_text(encoding="utf-8")
    salvar = regras.split("export async function salvarConferindo")[1]
    assert salvar.index("!== sha512) throw") < salvar.index("fs.renameSync(parcial, destino)")
    assert "dmgConferido?.versao === atual.versao) void baixarDmg(dmgConferido)" in texto

    # O Release nasce em rascunho: só fica visível para os apps depois de assinado
    # (desktop/scripts/atualizacao.mjs assina e publica).
    release = (RAIZ / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    assert "gh release create" in release and "--draft" in release.split("gh release create")[1].splitlines()[0]
    assert "atualizacao-privada" not in release  # a chave privada nunca passa pelo GitHub


def test_certificado_da_apple_so_existe_quando_ha_assinatura():
    # CSC_LINK vazio faz o electron-builder tentar usar a pasta atual como certificado no build da
    # tag (falhou o Release da v1.1.0; nos PRs ele pula a assinatura e o erro não aparece). A
    # variável só pode ser definida dentro do "se assina o macOS".
    release = (RAIZ / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    linhas = release.splitlines()
    definicoes = [i for i, linha in enumerate(linhas) if "CSC_LINK" in linha and ("export" in linha or linha.strip().startswith("CSC_LINK:"))]
    assert definicoes, "o Release precisa exportar CSC_LINK no caminho assinado"
    for i in definicoes:
        assert "export" in linhas[i], f"CSC_LINK definido fora do passo dos instaladores: {linhas[i].strip()}"
        assert 'if [ "$ASSINAR_MAC" = "true" ]; then' in linhas[i - 1], linhas[i].strip()


def test_chave_publica_de_teste_so_fora_do_app_instalado():
    # Licença opcional: a chave pública pode ser trocada por variável de ambiente só em
    # desenvolvimento e nos testes. No app instalado, sempre a embutida (senão qualquer um
    # registraria licenças com a própria chave). A chave privada nunca entra no repositório.
    texto = (DESKTOP / "main" / "licenca.ts").read_text(encoding="utf-8")
    assert "return !app.isPackaged && outra ? outra : CHAVE_PUBLICA;" in texto
    publica = (DESKTOP / "main" / "licenca-chave-publica.ts").read_text(encoding="utf-8")
    assert "BEGIN PUBLIC KEY" in publica and "PRIVATE" not in publica
