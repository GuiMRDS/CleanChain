"""Por que o provedor de IA falhou: chave recusada, limite, créditos, conexão.

Groq e OpenAI não informam data de expiração da chave nem saldo (com uma chave comum); o que dá
para saber vem do próprio erro: o código HTTP, o corpo e o tempo até liberar o limite. O motivo
vai no evento `error` do chat (`stream.py`) e a interface mostra o alerta da IA com ele.
"""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass

from app.config import sem_segredos
from app.ia_local import LOCAIS

# Motivos (os mesmos de desktop/main/saude-ia-regras.ts e frontend/src/agent/saudeIa.js).
CHAVE_INVALIDA = "chave_invalida"
LIMITE = "limite"
LIMITE_DIARIO = "limite_diario"
SEM_CREDITO = "sem_credito"
SEM_CONEXAO = "sem_conexao"
PROVEDOR_INSTAVEL = "provedor_instavel"
LOCAL_FORA = "local_fora"

_TEXTOS = {
    CHAVE_INVALIDA: "O provedor recusou a chave de API (inválida, apagada no painel do provedor ou sem permissão). "
    "Troque a chave em menu do app › Modelo de IA.",
    LIMITE: "O modelo atingiu o limite de uso por minuto. Espere uns segundos e tente de novo.",
    LIMITE_DIARIO: "A chave atingiu o limite de uso do dia no provedor. Ele libera sozinho; até lá, use outra chave "
    "ou uma IA local.",
    SEM_CREDITO: "Os créditos da conta do provedor acabaram. Adicione créditos no painel do provedor ou troque a chave.",
    SEM_CONEXAO: "Não consegui falar com o provedor de IA. Confira a sua conexão com a internet.",
    PROVEDOR_INSTAVEL: "O provedor de IA está instável agora. Tente de novo em alguns minutos.",
    LOCAL_FORA: "O servidor de IA local (Ollama/LM Studio) não respondeu. Abra-o e tente de novo.",
}

_DURACAO = re.compile(r"try again in\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s))+)", re.IGNORECASE)
_PARTE = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")
_SEGUNDOS = {"ms": 0.001, "s": 1, "m": 60, "h": 3600}


@dataclass(frozen=True)
class ErroLlm:
    """Erro do provedor, pronto para o chat: motivo (ou None), texto e quando libera (epoch ms)."""

    motivo: str | None
    texto: str
    ate: int | None = None

    def evento(self) -> dict:
        """O evento NDJSON `error` (motivo e ate só quando conhecidos)."""
        ev: dict = {"type": "error", "text": self.texto}
        if self.motivo:
            ev["motivo"] = self.motivo
        if self.ate:
            ev["ate"] = self.ate
        return ev


def _status(err: BaseException) -> int | None:
    status = getattr(err, "status_code", None)
    if isinstance(status, int):
        return status
    resposta = getattr(err, "response", None)
    status = getattr(resposta, "status_code", None)
    return status if isinstance(status, int) else None


def _espera_s(err: BaseException, texto: str) -> float | None:
    """Segundos até liberar: cabeçalho retry-after ou "try again in 7m12.5s" na mensagem."""
    cabecalhos = getattr(getattr(err, "response", None), "headers", None)
    if cabecalhos is not None:
        try:
            valor = cabecalhos.get("retry-after")
            if valor is not None:
                return max(0.0, float(valor))
        except (TypeError, ValueError):
            pass
    achou = _DURACAO.search(texto)
    if achou:
        return sum(float(n) * _SEGUNDOS[u] for n, u in _PARTE.findall(achou.group(1)))
    return None


def _cadeia(err: BaseException) -> list[BaseException]:
    """O erro e as causas (o LangChain às vezes embrulha o erro do SDK)."""
    vistos: list[BaseException] = []
    atual: BaseException | None = err
    while atual is not None and atual not in vistos and len(vistos) < 5:
        vistos.append(atual)
        atual = atual.__cause__ or atual.__context__
    return vistos


def classificar(err: BaseException, *, agora: float | None = None) -> ErroLlm | None:
    """Motivo conhecido do erro do provedor, ou None (quem chama mostra a mensagem genérica)."""
    agora = time.time() if agora is None else agora
    local = os.getenv("LLM_PROVIDER", "").lower() in LOCAIS
    for e in _cadeia(err):
        nome = type(e).__name__
        texto = str(e)
        baixo = texto.lower()
        status = _status(e)
        if status in (401, 403) or nome in ("AuthenticationError", "PermissionDeniedError"):
            return ErroLlm(CHAVE_INVALIDA, _TEXTOS[CHAVE_INVALIDA])
        if status == 429 or "RateLimit" in nome or "rate_limit" in baixo:
            if "insufficient_quota" in baixo or "exceeded your current quota" in baixo:
                return ErroLlm(SEM_CREDITO, _TEXTOS[SEM_CREDITO])
            motivo = LIMITE_DIARIO if re.search(r"per day|\(tpd\)|\(rpd\)", baixo) else LIMITE
            espera = _espera_s(e, texto)
            return ErroLlm(motivo, _TEXTOS[motivo], int((agora + espera) * 1000) if espera is not None else None)
        if nome in ("APIConnectionError", "APITimeoutError", "ConnectError", "ConnectTimeout", "ReadTimeout"):
            motivo = LOCAL_FORA if local else SEM_CONEXAO
            return ErroLlm(motivo, _TEXTOS[motivo])
        if status is not None and status >= 500:
            return ErroLlm(PROVEDOR_INSTAVEL, _TEXTOS[PROVEDOR_INSTAVEL])
    return None


def texto_generico(err: BaseException) -> str:
    """Mensagem de antes para erros sem motivo conhecido (sem segredos)."""
    return f"{type(err).__name__}: {sem_segredos(str(err))[:300]}"
