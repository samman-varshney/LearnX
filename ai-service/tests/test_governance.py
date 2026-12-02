import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.prompts import ChatPromptTemplate
from app.config import Settings, get_provider_readiness
from app.services.llm import (
    BaseLLMProvider,
    LLMInvocationError,
    invoke_with_telemetry,
    register_llm_provider,
)
from app.services.runtime_config import build_settings_with_overrides


class _TelemetryFakeProvider(BaseLLMProvider):
    provider_name = "telemetry-fake"

    def is_configured(self) -> bool:
        return True

    def create_chat_model(self, model_name: str, *, temperature: float = 0.2, timeout: int = 20):
        if model_name == "bad-model":
            raise RuntimeError("Primary timeout")
        msg = AIMessage(
            content="response ok",
            usage_metadata={"input_tokens": 120, "output_tokens": 45, "total_tokens": 165},
        )
        return GenericFakeChatModel(messages=iter([msg]))


def test_build_settings_with_overrides_switches_provider_and_fallbacks(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-openai-test")
    base = Settings(
        llm_provider="gemini",
        llm_model="gemini-3.8-flash",
        llm_fallback_models=["gemini-3.5-flash-lite"],
        gemini_api_key="gem-key",
    )

    updated = build_settings_with_overrides(
        base,
        llm_provider="openai",
        llm_model="gpt-4o-mini",
        llm_fallback_models=["gpt-4.1-mini"],
    )

    assert updated.llm_provider == "openai"
    assert updated.llm_model == "gpt-4o-mini"
    assert updated.llm_fallback_models == ["gpt-4.1-mini"]
    assert updated.llm_api_key == "sk-openai-test"


def test_invoke_with_telemetry_records_fallback_and_tokens():
    cfg = Settings(
        llm_provider="telemetry-fake",
        llm_model="bad-model",
        llm_fallback_models=["good-model"],
    )
    register_llm_provider("telemetry-fake", lambda s: _TelemetryFakeProvider(s))
    prompt = ChatPromptTemplate.from_messages([("human", "{q}")])

    result, telemetry = invoke_with_telemetry(prompt, {"q": "Explain paging"}, app_settings=cfg)

    assert result.content == "response ok"
    assert telemetry["status"] == "fallback_success"
    assert telemetry["model"] == "good-model"
    assert telemetry["fallback_count"] == 1
    assert telemetry["error_count"] == 1
    assert telemetry["estimated_tokens"] == 165
    assert telemetry["is_token_estimated"] is False


def test_invoke_with_telemetry_raises_error_with_metadata():
    cfg = Settings(
        llm_provider="telemetry-fake",
        llm_model="bad-model",
        llm_fallback_models=[],
    )
    register_llm_provider("telemetry-fake", lambda s: _TelemetryFakeProvider(s))
    prompt = ChatPromptTemplate.from_messages([("human", "{q}")])

    with pytest.raises(LLMInvocationError) as exc_info:
        invoke_with_telemetry(prompt, {"q": "Explain paging"}, app_settings=cfg)

    assert exc_info.value.telemetry["status"] == "error"
    assert exc_info.value.telemetry["error_count"] == 1


def test_provider_readiness_lists_all_registered_providers():
    readiness = get_provider_readiness(Settings())
    ids = {item["id"] for item in readiness}
    assert {"gemini", "openai", "groq", "openrouter", "openai_compatible", "ollama", "anthropic"} <= ids
