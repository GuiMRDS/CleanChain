"""Motivo do erro do provedor (chave recusada, limites, créditos, conexão), com os erros reais dos SDKs."""

from __future__ import annotations

from types import SimpleNamespace

import httpx
import pytest

from app import erros_llm, stream

AGORA = 1_800_000_000.0
CHAVE = "gsk_" + "a1B2c3D4e5F6g7H8i9J0" * 2


def _resposta(status: int, cabecalhos: dict | None = None) -> httpx.Response:
    return httpx.Response(status, headers=cabecalhos or {}, request=httpx.Request("POST", "https://api.exemplo/v1/chat"))


def _openai(cls_nome: str, status: int, mensagem: str, cabecalhos: dict | None = None):
    openai = pytest.importorskip("openai")
    return getattr(openai, cls_nome)(mensagem, response=_resposta(status, cabecalhos), body=None)


def _groq(cls_nome: str, status: int, mensagem: str, cabecalhos: dict | None = None):
    groq = pytest.importorskip("groq")
    return getattr(groq, cls_nome)(mensagem, response=_resposta(status, cabecalhos), body=None)


def test_chave_recusada():
    for err in (
        _openai("AuthenticationError", 401, f"Incorrect API key provided: {CHAVE}"),
        _groq("AuthenticationError", 401, "Invalid API Key"),
        _openai("PermissionDeniedError", 403, "project does not have access"),
    ):
        e = erros_llm.classificar(err, agora=AGORA)
        assert e and e.motivo == erros_llm.CHAVE_INVALIDA
        assert CHAVE not in e.texto and "Modelo de IA" in e.texto


def test_limite_por_minuto_com_tempo_para_liberar():
    pelo_cabecalho = _openai("RateLimitError", 429, "Rate limit reached", {"retry-after": "20"})
    e = erros_llm.classificar(pelo_cabecalho, agora=AGORA)
    assert e.motivo == erros_llm.LIMITE and e.ate == int((AGORA + 20) * 1000)

    pela_mensagem = _groq(
        "RateLimitError", 429, "Rate limit reached for model on tokens per minute (TPM): Please try again in 1m2.5s."
    )
    e = erros_llm.classificar(pela_mensagem, agora=AGORA)
    assert e.motivo == erros_llm.LIMITE and e.ate == int((AGORA + 62.5) * 1000)

    sem_tempo = _openai("RateLimitError", 429, "Rate limit reached")
    assert erros_llm.classificar(sem_tempo, agora=AGORA).ate is None


def test_limite_do_dia_da_groq():
    err = _groq(
        "RateLimitError",
        429,
        "Rate limit reached for model `openai/gpt-oss-20b` on tokens per day (TPD): Limit 200000, Used 199990. "
        "Please try again in 7m12s.",
    )
    e = erros_llm.classificar(err, agora=AGORA)
    assert e.motivo == erros_llm.LIMITE_DIARIO and e.ate == int((AGORA + 432) * 1000)


def test_creditos_esgotados_na_openai():
    err = _openai("RateLimitError", 429, "You exceeded your current quota. code: insufficient_quota")
    e = erros_llm.classificar(err, agora=AGORA)
    assert e.motivo == erros_llm.SEM_CREDITO and e.ate is None


def test_sem_conexao_na_nuvem_e_servidor_local_fora(monkeypatch):
    openai = pytest.importorskip("openai")
    err = openai.APIConnectionError(request=httpx.Request("POST", "https://api.exemplo/v1/chat"))
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    assert erros_llm.classificar(err).motivo == erros_llm.SEM_CONEXAO
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    assert erros_llm.classificar(err).motivo == erros_llm.LOCAL_FORA


def test_provedor_instavel_e_erro_embrulhado():
    assert erros_llm.classificar(_openai("InternalServerError", 503, "overloaded")).motivo == erros_llm.PROVEDOR_INSTAVEL
    try:
        try:
            raise _groq("AuthenticationError", 401, "Invalid API Key")
        except Exception as interno:
            raise RuntimeError("falha no modelo") from interno
    except RuntimeError as embrulhado:
        assert erros_llm.classificar(embrulhado).motivo == erros_llm.CHAVE_INVALIDA


def test_erro_desconhecido_fica_com_a_mensagem_de_antes():
    assert erros_llm.classificar(ValueError("outra coisa")) is None


def test_evento_de_erro_leva_motivo_e_ate_no_contrato_ndjson():
    err = _openai("RateLimitError", 429, "Rate limit reached", {"retry-after": "5"})

    class Agente:
        def get_state(self, _config):
            return SimpleNamespace(interrupts=[])

        def stream(self, *_a, **_k):
            raise err

    eventos = list(stream.stream_events(Agente(), "oi", "t1"))
    erro = next(e for e in eventos if e["type"] == "error")
    assert erro["motivo"] == "limite" and isinstance(erro["ate"], int) and "limite" in erro["text"]
    assert eventos[-1]["type"] == "done"
