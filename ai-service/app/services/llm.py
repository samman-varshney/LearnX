from abc import ABC, abstractmethod
from typing import Any, Callable
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from app.config import Settings, settings


class BaseLLMProvider(ABC):
    """Abstract chat LLM provider returning LangChain BaseChatModel instances."""

    provider_name: str = "base"

    def __init__(self, app_settings: Settings):
        self.settings = app_settings

    @abstractmethod
    def is_configured(self) -> bool:
        """Return True if required credentials/endpoints for this provider are present."""

    def get_candidate_models(self) -> list[str]:
        """Return ordered list of primary + fallback model identifiers."""
        models: list[str] = []
        if self.settings.llm_model:
            models.append(self.settings.llm_model)
        for fallback in self.settings.llm_fallback_models:
            if fallback and fallback not in models:
                models.append(fallback)
        return models

    @abstractmethod
    def create_chat_model(
        self,
        model_name: str,
        *,
        temperature: float = 0.2,
        timeout: int = 20,
    ) -> BaseChatModel:
        """Instantiate a LangChain BaseChatModel for the given model identifier."""

    def invoke(
        self,
        prompt: Any,
        input_data: dict,
        *,
        schema: Any = None,
        temperature: float = 0.2,
    ) -> Any:
        """Invoke a LangChain prompt across candidate models with automatic fallback."""
        if not self.is_configured():
            raise RuntimeError(
                f"LLM provider '{self.provider_name}' is not configured. Check your API key or endpoint settings."
            )

        candidates = self.get_candidate_models()
        if not candidates:
            raise RuntimeError(f"No models configured for LLM provider '{self.provider_name}'.")

        last_exc: Exception | None = None
        for idx, model_name in enumerate(candidates):
            try:
                timeout_s = 15 if idx == 0 else 25
                llm = self.create_chat_model(
                    model_name,
                    temperature=temperature,
                    timeout=timeout_s,
                )
                runnable = llm.with_structured_output(schema) if schema is not None else llm
                return (prompt | runnable).invoke(input_data)
            except Exception as exc:
                last_exc = exc
                print(f"[llm:{self.provider_name}] Model {model_name} failed: {exc}")

        raise RuntimeError(f"All {self.provider_name} chat models failed: {last_exc}")


class GeminiLLMProvider(BaseLLMProvider):
    provider_name = "gemini"

    def is_configured(self) -> bool:
        return bool(self.settings.llm_api_key)

    def create_chat_model(
        self,
        model_name: str,
        *,
        temperature: float = 0.2,
        timeout: int = 20,
    ) -> BaseChatModel:
        return ChatGoogleGenerativeAI(
            model=model_name,
            google_api_key=self.settings.llm_api_key,
            temperature=temperature,
            timeout=timeout,
            max_retries=0,
        )


class OpenAICompatibleLLMProvider(BaseLLMProvider):
    """Supports OpenAI, Groq, OpenRouter, Together, vLLM, or local Ollama endpoints."""

    def __init__(self, app_settings: Settings, provider_name: str = "openai"):
        super().__init__(app_settings)
        self.provider_name = provider_name

    def is_configured(self) -> bool:
        # Local OpenAI-compatible servers (e.g., Ollama) may use base_url without a real API key.
        return bool(self.settings.llm_api_key or self.settings.llm_base_url)

    def create_chat_model(
        self,
        model_name: str,
        *,
        temperature: float = 0.2,
        timeout: int = 20,
    ) -> BaseChatModel:
        try:
            from langchain_openai import ChatOpenAI
        except ImportError as exc:
            raise RuntimeError(
                f"Provider '{self.provider_name}' requires 'langchain-openai'. Install it in ai-service."
            ) from exc

        kwargs: dict[str, Any] = {
            "model": model_name,
            "api_key": self.settings.llm_api_key or "not-required",
            "temperature": temperature,
            "timeout": timeout,
            "max_retries": 0,
        }
        if self.settings.llm_base_url:
            kwargs["base_url"] = self.settings.llm_base_url
        return ChatOpenAI(**kwargs)


class AnthropicLLMProvider(BaseLLMProvider):
    provider_name = "anthropic"

    def is_configured(self) -> bool:
        return bool(self.settings.llm_api_key)

    def create_chat_model(
        self,
        model_name: str,
        *,
        temperature: float = 0.2,
        timeout: int = 20,
    ) -> BaseChatModel:
        try:
            from langchain_anthropic import ChatAnthropic
        except ImportError as exc:
            raise RuntimeError(
                "Provider 'anthropic' requires 'langchain-anthropic'. Install it in ai-service."
            ) from exc

        return ChatAnthropic(
            model=model_name,
            api_key=self.settings.llm_api_key,
            temperature=temperature,
            timeout=timeout,
            max_retries=0,
        )


ProviderFactory = Callable[[Settings], BaseLLMProvider]

_PROVIDER_REGISTRY: dict[str, ProviderFactory] = {
    "gemini": lambda s: GeminiLLMProvider(s),
    "openai": lambda s: OpenAICompatibleLLMProvider(s, "openai"),
    "openai_compatible": lambda s: OpenAICompatibleLLMProvider(s, "openai_compatible"),
    "groq": lambda s: OpenAICompatibleLLMProvider(s, "groq"),
    "openrouter": lambda s: OpenAICompatibleLLMProvider(s, "openrouter"),
    "ollama": lambda s: OpenAICompatibleLLMProvider(s, "ollama"),
    "anthropic": lambda s: AnthropicLLMProvider(s),
}


def register_llm_provider(name: str, factory: ProviderFactory) -> None:
    """Register a custom LLM provider factory under a normalized lowercase name."""
    _PROVIDER_REGISTRY[name.strip().lower()] = factory


def get_llm_provider(app_settings: Settings | None = None) -> BaseLLMProvider:
    cfg = app_settings or settings
    key = (cfg.llm_provider or "gemini").strip().lower()
    factory = _PROVIDER_REGISTRY.get(key)
    if factory is None:
        supported = ", ".join(sorted(_PROVIDER_REGISTRY.keys()))
        raise ValueError(f"Unsupported LLM_PROVIDER '{key}'. Supported providers: {supported}")
    return factory(cfg)


def is_llm_configured(app_settings: Settings | None = None) -> bool:
    try:
        return get_llm_provider(app_settings).is_configured()
    except ValueError:
        return False


def get_candidate_chat_models(app_settings: Settings | None = None) -> list[str]:
    return get_llm_provider(app_settings).get_candidate_models()


def get_chat_model(
    model_name: str | None = None,
    *,
    temperature: float = 0.2,
    timeout: int = 20,
    app_settings: Settings | None = None,
) -> BaseChatModel:
    provider = get_llm_provider(app_settings)
    target = model_name or (provider.get_candidate_models()[0] if provider.get_candidate_models() else "")
    if not target:
        raise RuntimeError(f"No model configured for LLM provider '{provider.provider_name}'.")
    return provider.create_chat_model(target, temperature=temperature, timeout=timeout)


def invoke_with_fallback(
    prompt: Any,
    input_data: dict,
    *,
    schema: Any = None,
    temperature: float = 0.2,
    app_settings: Settings | None = None,
) -> Any:
    """Invoke a LangChain prompt using the active abstracted LLM provider with fallback."""
    return get_llm_provider(app_settings).invoke(
        prompt,
        input_data,
        schema=schema,
        temperature=temperature,
    )
