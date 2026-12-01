import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel
from app.config import Settings
from app.services.embeddings import (
    GeminiEmbeddingProvider,
    OpenAICompatibleEmbeddingProvider,
    get_embedding_provider,
)
from app.services.llm import (
    AnthropicLLMProvider,
    BaseLLMProvider,
    GeminiLLMProvider,
    OpenAICompatibleLLMProvider,
    get_llm_provider,
    invoke_with_fallback,
    is_llm_configured,
    register_llm_provider,
)


class _DummySummary(BaseModel):
    answer: str


class _StructuredFakeChatModel(GenericFakeChatModel):
    def with_structured_output(self, schema, **kwargs):
        return self


class _MockFailingThenPassingProvider(BaseLLMProvider):
    provider_name = "mock-fallback"

    def __init__(self, app_settings: Settings):
        super().__init__(app_settings)
        self.called_models: list[str] = []

    def is_configured(self) -> bool:
        return True

    def create_chat_model(self, model_name: str, *, temperature: float = 0.2, timeout: int = 20):
        self.called_models.append(model_name)
        if model_name == "primary-bad":
            raise RuntimeError("Simulated primary model outage")
        return GenericFakeChatModel(messages=iter([AIMessage(content="ok-from-fallback")]))


def test_provider_factory_selects_expected_provider():
    gemini_cfg = Settings(llm_provider="gemini", llm_api_key="test-key", llm_model="gemini-3.8-flash")
    assert isinstance(get_llm_provider(gemini_cfg), GeminiLLMProvider)
    assert is_llm_configured(gemini_cfg) is True

    openai_cfg = Settings(llm_provider="openai", llm_api_key="sk-test", llm_model="gpt-4o-mini")
    assert isinstance(get_llm_provider(openai_cfg), OpenAICompatibleLLMProvider)
    assert get_llm_provider(openai_cfg).provider_name == "openai"

    ollama_cfg = Settings(llm_provider="ollama", llm_base_url="http://localhost:11434/v1", llm_model="llama3.2")
    ollama_provider = get_llm_provider(ollama_cfg)
    assert isinstance(ollama_provider, OpenAICompatibleLLMProvider)
    assert ollama_provider.is_configured() is True

    anthropic_cfg = Settings(llm_provider="anthropic", llm_api_key="sk-ant", llm_model="claude-sonnet-4")
    assert isinstance(get_llm_provider(anthropic_cfg), AnthropicLLMProvider)


def test_unknown_provider_raises_value_error():
    bad_cfg = Settings(llm_provider="unknown-provider")
    with pytest.raises(ValueError, match="Unsupported LLM_PROVIDER"):
        get_llm_provider(bad_cfg)
    assert is_llm_configured(bad_cfg) is False


def test_custom_registered_provider_and_fallback_chain():
    cfg = Settings(
        llm_provider="mock-fallback",
        llm_model="primary-bad",
        llm_fallback_models=["secondary-good"],
    )
    provider = _MockFailingThenPassingProvider(cfg)
    register_llm_provider("mock-fallback", lambda _s: provider)

    prompt = ChatPromptTemplate.from_messages([("human", "{question}")])
    result = invoke_with_fallback(prompt, {"question": "hello"}, app_settings=cfg)

    assert provider.called_models == ["primary-bad", "secondary-good"]
    assert result.content == "ok-from-fallback"


def test_embedding_provider_factory():
    gemini_cfg = Settings(embedding_provider="gemini", embedding_api_key="g-key")
    assert isinstance(get_embedding_provider(gemini_cfg), GeminiEmbeddingProvider)

    openai_cfg = Settings(embedding_provider="openai", embedding_api_key="o-key", embedding_model="text-embedding-3-small")
    assert isinstance(get_embedding_provider(openai_cfg), OpenAICompatibleEmbeddingProvider)
