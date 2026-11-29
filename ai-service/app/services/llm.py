from langchain_google_genai import ChatGoogleGenerativeAI
from app.config import settings


def get_candidate_chat_models() -> list[str]:
    models = [settings.gemini_chat_model]
    for fallback in ("gemini-3.5-flash-lite", "gemini-3.8-flash"):
        if fallback and fallback not in models:
            models.append(fallback)
    return models


def invoke_with_fallback(prompt, input_data: dict, *, schema=None, temperature: float = 0.2):
    """Invoke a LangChain prompt across configured Gemini chat models with fast fallback."""
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in ai-service.")

    last_exc: Exception | None = None
    for idx, model_name in enumerate(get_candidate_chat_models()):
        try:
            timeout_s = 15 if idx == 0 else 25
            llm = ChatGoogleGenerativeAI(
                model=model_name,
                google_api_key=settings.gemini_api_key,
                temperature=temperature,
                timeout=timeout_s,
                max_retries=0,
            )
            runnable = llm.with_structured_output(schema) if schema is not None else llm
            return (prompt | runnable).invoke(input_data)
        except Exception as exc:
            last_exc = exc
            print(f"[llm] Model {model_name} failed: {exc}")

    raise RuntimeError(f"All Gemini chat models failed: {last_exc}")
