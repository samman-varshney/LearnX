from abc import ABC, abstractmethod
import time
from typing import Any, Callable, Iterator
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from app.config import Settings, settings


class LLMInvocationError(RuntimeError):
    """RuntimeError carrying telemetry when all candidate LLM models fail."""

    def __init__(self, message: str, telemetry: dict | None = None):
        super().__init__(message)
        self.telemetry = telemetry or {}


def _extract_token_usage(raw_message: Any, input_data: dict, output_obj: Any) -> tuple[int, int, int, bool]:
    """Return (prompt_tokens, completion_tokens, total_tokens, is_estimated)."""
    if raw_message is not None:
        usage = getattr(raw_message, "usage_metadata", None)
        if isinstance(usage, dict) and (usage.get("total_tokens") or usage.get("input_tokens")):
            p_tok = int(usage.get("input_tokens") or 0)
            c_tok = int(usage.get("output_tokens") or 0)
            t_tok = int(usage.get("total_tokens") or (p_tok + c_tok))
            return p_tok, c_tok, t_tok, False

        resp_meta = getattr(raw_message, "response_metadata", None) or {}
        token_usage = resp_meta.get("token_usage") or resp_meta.get("usage") or {}
        if isinstance(token_usage, dict) and (
            token_usage.get("total_tokens") or token_usage.get("prompt_tokens")
        ):
            p_tok = int(token_usage.get("prompt_tokens") or token_usage.get("input_tokens") or 0)
            c_tok = int(token_usage.get("completion_tokens") or token_usage.get("output_tokens") or 0)
            t_tok = int(token_usage.get("total_tokens") or (p_tok + c_tok))
            return p_tok, c_tok, t_tok, False

    input_chars = sum(len(str(v)) for v in (input_data or {}).values())
    if raw_message is not None and hasattr(raw_message, "content"):
        output_chars = len(str(raw_message.content))
    elif output_obj is not None and hasattr(output_obj, "model_dump_json"):
        output_chars = len(output_obj.model_dump_json())
    else:
        output_chars = len(str(output_obj or ""))

    p_est = max(1, input_chars // 4) if input_chars else 0
    c_est = max(1, output_chars // 4) if output_chars else 0
    return p_est, c_est, p_est + c_est, True


def extract_chunk_text(raw_chunk: Any) -> str:
    """Extract raw text delta from a LangChain message/chunk without stripping whitespace."""
    content = getattr(raw_chunk, "content", raw_chunk)
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                block_type = block.get("type")
                if block_type in (None, "text") and block.get("text") is not None:
                    parts.append(str(block["text"]))
        return "".join(parts)
    return str(content or "")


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

    def invoke_with_telemetry(
        self,
        prompt: Any,
        input_data: dict,
        *,
        schema: Any = None,
        temperature: float = 0.2,
    ) -> tuple[Any, dict]:
        """Invoke a LangChain prompt across candidate models and return (result, telemetry)."""
        if not self.is_configured():
            raise LLMInvocationError(
                f"LLM provider '{self.provider_name}' is not configured. Check your API key or endpoint settings.",
                telemetry={
                    "provider": self.provider_name,
                    "model": self.settings.llm_model,
                    "status": "error",
                    "fallback_count": 0,
                    "error_count": 1,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_tokens": 0,
                    "is_token_estimated": True,
                    "duration_ms": 0,
                    "error_message": f"LLM provider '{self.provider_name}' is not configured.",
                },
            )

        candidates = self.get_candidate_models()
        if not candidates:
            raise LLMInvocationError(
                f"No models configured for LLM provider '{self.provider_name}'.",
                telemetry={
                    "provider": self.provider_name,
                    "model": "",
                    "status": "error",
                    "fallback_count": 0,
                    "error_count": 1,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_tokens": 0,
                    "is_token_estimated": True,
                    "duration_ms": 0,
                    "error_message": f"No models configured for LLM provider '{self.provider_name}'.",
                },
            )

        started = time.perf_counter()
        last_exc: Exception | None = None
        error_count = 0

        for idx, model_name in enumerate(candidates):
            try:
                timeout_s = 15 if idx == 0 else 25
                llm = self.create_chat_model(
                    model_name,
                    temperature=temperature,
                    timeout=timeout_s,
                )

                raw_msg = None
                if schema is not None:
                    used_include_raw = False
                    try:
                        runnable = llm.with_structured_output(schema, include_raw=True)
                        used_include_raw = True
                    except TypeError:
                        runnable = llm.with_structured_output(schema)

                    raw_out = (prompt | runnable).invoke(input_data)
                    if used_include_raw and isinstance(raw_out, dict) and "parsed" in raw_out:
                        raw_msg = raw_out.get("raw")
                        parsing_err = raw_out.get("parsing_error")
                        if parsing_err is not None and raw_out.get("parsed") is None:
                            raise ValueError(f"Structured output parsing failed: {parsing_err}")
                        result = raw_out["parsed"]
                    else:
                        result = raw_out
                else:
                    result = (prompt | llm).invoke(input_data)
                    raw_msg = result

                p_tok, c_tok, total_tok, is_est = _extract_token_usage(raw_msg, input_data, result)
                duration_ms = int((time.perf_counter() - started) * 1000)
                telemetry = {
                    "provider": self.provider_name,
                    "model": model_name,
                    "status": "success" if idx == 0 else "fallback_success",
                    "fallback_count": idx,
                    "error_count": error_count,
                    "prompt_tokens": p_tok,
                    "completion_tokens": c_tok,
                    "estimated_tokens": total_tok,
                    "is_token_estimated": is_est,
                    "duration_ms": duration_ms,
                    "error_message": str(last_exc)[:500] if last_exc else None,
                }
                return result, telemetry
            except Exception as exc:
                error_count += 1
                last_exc = exc
                print(f"[llm:{self.provider_name}] Model {model_name} failed: {exc}")

        duration_ms = int((time.perf_counter() - started) * 1000)
        p_tok, c_tok, total_tok, is_est = _extract_token_usage(None, input_data, None)
        raise LLMInvocationError(
            f"All {self.provider_name} chat models failed: {last_exc}",
            telemetry={
                "provider": self.provider_name,
                "model": candidates[0],
                "status": "error",
                "fallback_count": max(0, len(candidates) - 1),
                "error_count": error_count,
                "prompt_tokens": p_tok,
                "completion_tokens": 0,
                "estimated_tokens": p_tok,
                "is_token_estimated": is_est,
                "duration_ms": duration_ms,
                "error_message": str(last_exc)[:500] if last_exc else "Unknown LLM failure",
            },
        )

    def invoke(
        self,
        prompt: Any,
        input_data: dict,
        *,
        schema: Any = None,
        temperature: float = 0.2,
    ) -> Any:
        """Invoke a LangChain prompt across candidate models with automatic fallback."""
        result, _telemetry = self.invoke_with_telemetry(
            prompt,
            input_data,
            schema=schema,
            temperature=temperature,
        )
        return result

    def stream_with_telemetry(
        self,
        prompt: Any,
        input_data: dict,
        *,
        temperature: float = 0.2,
    ) -> Iterator[dict[str, Any]]:
        """Stream LangChain text deltas across candidate models, then yield final telemetry."""
        if not self.is_configured():
            raise LLMInvocationError(
                f"LLM provider '{self.provider_name}' is not configured. Check your API key or endpoint settings.",
                telemetry={
                    "provider": self.provider_name,
                    "model": self.settings.llm_model,
                    "status": "error",
                    "fallback_count": 0,
                    "error_count": 1,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_tokens": 0,
                    "is_token_estimated": True,
                    "duration_ms": 0,
                    "error_message": f"LLM provider '{self.provider_name}' is not configured.",
                },
            )

        candidates = self.get_candidate_models()
        if not candidates:
            raise LLMInvocationError(
                f"No models configured for LLM provider '{self.provider_name}'.",
                telemetry={
                    "provider": self.provider_name,
                    "model": "",
                    "status": "error",
                    "fallback_count": 0,
                    "error_count": 1,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_tokens": 0,
                    "is_token_estimated": True,
                    "duration_ms": 0,
                    "error_message": f"No models configured for LLM provider '{self.provider_name}'.",
                },
            )

        started = time.perf_counter()
        last_exc: Exception | None = None
        error_count = 0

        for idx, model_name in enumerate(candidates):
            has_yielded_text = False
            accumulated_msg: Any = None
            text_parts: list[str] = []
            try:
                timeout_s = 30 if idx == 0 else 40
                llm = self.create_chat_model(
                    model_name,
                    temperature=temperature,
                    timeout=timeout_s,
                )
                for chunk in (prompt | llm).stream(input_data):
                    if accumulated_msg is None:
                        accumulated_msg = chunk
                    else:
                        try:
                            accumulated_msg = accumulated_msg + chunk
                        except Exception:
                            accumulated_msg = chunk

                    delta = extract_chunk_text(chunk)
                    if delta:
                        has_yielded_text = True
                        text_parts.append(delta)
                        yield {"type": "delta", "text": delta}

                full_text = "".join(text_parts)
                if not full_text.strip():
                    raise RuntimeError(f"Model {model_name} produced an empty streamed response.")

                p_tok, c_tok, total_tok, is_est = _extract_token_usage(
                    accumulated_msg,
                    input_data,
                    full_text,
                )
                duration_ms = int((time.perf_counter() - started) * 1000)
                telemetry = {
                    "provider": self.provider_name,
                    "model": model_name,
                    "status": "success" if idx == 0 else "fallback_success",
                    "fallback_count": idx,
                    "error_count": error_count,
                    "prompt_tokens": p_tok,
                    "completion_tokens": c_tok,
                    "estimated_tokens": total_tok,
                    "is_token_estimated": is_est,
                    "duration_ms": duration_ms,
                    "error_message": str(last_exc)[:500] if last_exc else None,
                }
                yield {"type": "complete", "text": full_text, "telemetry": telemetry}
                return
            except Exception as exc:
                error_count += 1
                last_exc = exc
                print(f"[llm:{self.provider_name}] Stream model {model_name} failed: {exc}")
                if has_yielded_text:
                    duration_ms = int((time.perf_counter() - started) * 1000)
                    partial_text = "".join(text_parts)
                    p_tok, c_tok, total_tok, is_est = _extract_token_usage(
                        accumulated_msg,
                        input_data,
                        partial_text,
                    )
                    raise LLMInvocationError(
                        f"Stream interrupted on model '{model_name}': {exc}",
                        telemetry={
                            "provider": self.provider_name,
                            "model": model_name,
                            "status": "error",
                            "fallback_count": idx,
                            "error_count": error_count,
                            "prompt_tokens": p_tok,
                            "completion_tokens": c_tok,
                            "estimated_tokens": total_tok,
                            "is_token_estimated": is_est,
                            "duration_ms": duration_ms,
                            "error_message": str(exc)[:500],
                        },
                    ) from exc

        duration_ms = int((time.perf_counter() - started) * 1000)
        p_tok, c_tok, total_tok, is_est = _extract_token_usage(None, input_data, None)
        raise LLMInvocationError(
            f"All {self.provider_name} chat models failed: {last_exc}",
            telemetry={
                "provider": self.provider_name,
                "model": candidates[0],
                "status": "error",
                "fallback_count": max(0, len(candidates) - 1),
                "error_count": error_count,
                "prompt_tokens": p_tok,
                "completion_tokens": 0,
                "estimated_tokens": p_tok,
                "is_token_estimated": is_est,
                "duration_ms": duration_ms,
                "error_message": str(last_exc)[:500] if last_exc else "Unknown LLM failure",
            },
        )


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


def invoke_with_telemetry(
    prompt: Any,
    input_data: dict,
    *,
    schema: Any = None,
    temperature: float = 0.2,
    app_settings: Settings | None = None,
) -> tuple[Any, dict]:
    """Invoke a LangChain prompt and return (result, telemetry_dict)."""
    return get_llm_provider(app_settings).invoke_with_telemetry(
        prompt,
        input_data,
        schema=schema,
        temperature=temperature,
    )


def stream_with_telemetry(
    prompt: Any,
    input_data: dict,
    *,
    temperature: float = 0.2,
    app_settings: Settings | None = None,
) -> Iterator[dict[str, Any]]:
    """Stream a LangChain prompt and yield delta/complete events with telemetry."""
    return get_llm_provider(app_settings).stream_with_telemetry(
        prompt,
        input_data,
        temperature=temperature,
    )
