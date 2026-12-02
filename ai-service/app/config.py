import importlib.util
import os
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

ROOT_DIR = Path(__file__).resolve().parents[2]
SERVICE_DIR = Path(__file__).resolve().parents[1]

load_dotenv(ROOT_DIR / ".env")
load_dotenv(SERVICE_DIR / ".env", override=True)


def _parse_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


PROVIDER_CATALOG_META: dict[str, dict] = {
    "gemini": {
        "label": "Google Gemini",
        "envHint": "GEMINI_API_KEY",
        "package": "langchain_google_genai",
        "suggestedModels": ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"],
    },
    "openai": {
        "label": "OpenAI",
        "envHint": "OPENAI_API_KEY",
        "package": "langchain_openai",
        "suggestedModels": ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o"],
    },
    "groq": {
        "label": "Groq",
        "envHint": "GROQ_API_KEY",
        "package": "langchain_openai",
        "suggestedModels": ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    },
    "openrouter": {
        "label": "OpenRouter",
        "envHint": "OPENROUTER_API_KEY",
        "package": "langchain_openai",
        "suggestedModels": ["google/gemini-2.5-flash", "openai/gpt-4o-mini"],
    },
    "openai_compatible": {
        "label": "OpenAI-Compatible",
        "envHint": "LLM_API_KEY + LLM_BASE_URL",
        "package": "langchain_openai",
        "suggestedModels": ["gpt-4o-mini"],
    },
    "ollama": {
        "label": "Ollama (Local)",
        "envHint": "OLLAMA_BASE_URL",
        "package": "langchain_openai",
        "suggestedModels": ["llama3.2", "qwen2.5:7b"],
    },
    "anthropic": {
        "label": "Anthropic Claude",
        "envHint": "ANTHROPIC_API_KEY",
        "package": "langchain_anthropic",
        "suggestedModels": ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
    },
}


class Settings(BaseModel):
    ai_port: int = 8000
    database_url: str = ""
    ai_service_key: str = "learnx-internal-key"

    # Provider-agnostic LLM configuration (with Gemini env var fallbacks)
    llm_provider: str = "gemini"
    llm_model: str = "gemini-3.8-flash"
    llm_fallback_models: list[str] = ["gemini-3.5-flash-lite", "gemini-3.8-flash"]
    llm_api_key: str = ""
    llm_base_url: str = ""

    # Provider-agnostic Embedding configuration (defaults to Gemini for pgvector 768-dim compatibility)
    embedding_provider: str = "gemini"
    embedding_model: str = "models/gemini-embedding-001"
    embedding_api_key: str = ""
    embedding_base_url: str = ""
    embedding_dim: int = 768

    # Legacy Gemini aliases preserved for backwards compatibility
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-3.8-flash"
    gemini_embed_model: str = "models/gemini-embedding-001"

    # RAG Tutor retrieval & grounding configuration
    rag_similarity_threshold: float = 0.45
    rag_top_k: int = 6


def resolve_provider_credentials(
    provider_name: str, base_settings: Settings | None = None
) -> tuple[str, str]:
    """Resolve (api_key, base_url) for a given provider strictly from environment variables."""
    key = (provider_name or "gemini").strip().lower()
    env_provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    env_llm_key = os.getenv("LLM_API_KEY", "").strip()
    env_llm_base = os.getenv("LLM_BASE_URL", "").strip()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip() or (
        base_settings.gemini_api_key if base_settings else ""
    )

    if key == "gemini":
        api_key = gemini_key or (env_llm_key if env_provider == "gemini" else "")
        return api_key, ""

    if key == "openai":
        api_key = os.getenv("OPENAI_API_KEY", "").strip() or (
            env_llm_key if env_provider == "openai" else ""
        )
        base_url = os.getenv("OPENAI_BASE_URL", "").strip() or (
            env_llm_base if env_provider == "openai" else ""
        )
        return api_key, base_url

    if key == "groq":
        api_key = os.getenv("GROQ_API_KEY", "").strip() or (
            env_llm_key if env_provider == "groq" else ""
        )
        base_url = (
            os.getenv("GROQ_BASE_URL", "").strip()
            or (env_llm_base if env_provider == "groq" else "")
            or "https://api.groq.com/openai/v1"
        )
        return api_key, base_url

    if key == "openrouter":
        api_key = os.getenv("OPENROUTER_API_KEY", "").strip() or (
            env_llm_key if env_provider == "openrouter" else ""
        )
        base_url = (
            os.getenv("OPENROUTER_BASE_URL", "").strip()
            or (env_llm_base if env_provider == "openrouter" else "")
            or "https://openrouter.ai/api/v1"
        )
        return api_key, base_url

    if key == "openai_compatible":
        api_key = os.getenv("OPENAI_COMPATIBLE_API_KEY", "").strip() or (
            env_llm_key if env_provider == "openai_compatible" else ""
        )
        base_url = os.getenv("OPENAI_COMPATIBLE_BASE_URL", "").strip() or (
            env_llm_base if env_provider == "openai_compatible" else ""
        )
        return api_key, base_url

    if key == "ollama":
        api_key = os.getenv("OLLAMA_API_KEY", "").strip() or (
            env_llm_key if env_provider == "ollama" else ""
        )
        base_url = os.getenv("OLLAMA_BASE_URL", "").strip() or (
            env_llm_base if env_provider == "ollama" else ""
        )
        return api_key, base_url

    if key == "anthropic":
        api_key = os.getenv("ANTHROPIC_API_KEY", "").strip() or (
            env_llm_key if env_provider == "anthropic" else ""
        )
        return api_key, ""

    return "", ""


def get_provider_readiness(base_settings: Settings | None = None) -> list[dict]:
    """Return all registered providers with env-readiness and package-installation status."""
    cfg = base_settings or settings
    items: list[dict] = []
    for provider_id, meta in PROVIDER_CATALOG_META.items():
        api_key, base_url = resolve_provider_credentials(provider_id, cfg)
        if provider_id == "ollama":
            configured = bool(base_url)
        elif provider_id == "openai_compatible":
            configured = bool(api_key or base_url)
        else:
            configured = bool(api_key)
        package_installed = importlib.util.find_spec(meta["package"]) is not None
        items.append(
            {
                "id": provider_id,
                "label": meta["label"],
                "envHint": meta["envHint"],
                "configured": configured,
                "packageInstalled": package_installed,
                "ready": configured and package_installed,
                "suggestedModels": meta["suggestedModels"],
            }
        )
    return items


def load_settings() -> Settings:
    llm_provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower() or "gemini"
    gemini_api_key = os.getenv("GEMINI_API_KEY", "")
    gemini_chat_model = os.getenv("GEMINI_CHAT_MODEL", "gemini-3.8-flash")
    gemini_embed_model = os.getenv("GEMINI_EMBED_MODEL", "models/gemini-embedding-001")

    default_fallbacks = "gemini-3.5-flash-lite,gemini-3.8-flash" if llm_provider == "gemini" else ""
    fallback_raw = os.getenv("LLM_FALLBACK_MODELS", default_fallbacks)

    llm_api_key, llm_base_url = resolve_provider_credentials(llm_provider)
    embedding_provider = os.getenv("EMBEDDING_PROVIDER", "gemini").strip().lower() or "gemini"
    embedding_api_key = (
        os.getenv("EMBEDDING_API_KEY")
        or (gemini_api_key if embedding_provider == "gemini" else "")
        or os.getenv("LLM_API_KEY", "")
    )

    return Settings(
        ai_port=int(os.getenv("AI_PORT", "8000")),
        database_url=os.getenv("DATABASE_URL", ""),
        ai_service_key=os.getenv("AI_SERVICE_KEY", "learnx-internal-key"),
        llm_provider=llm_provider,
        llm_model=os.getenv("LLM_MODEL") or gemini_chat_model,
        llm_fallback_models=_parse_csv(fallback_raw),
        llm_api_key=llm_api_key,
        llm_base_url=llm_base_url,
        embedding_provider=embedding_provider,
        embedding_model=os.getenv("EMBEDDING_MODEL") or gemini_embed_model,
        embedding_api_key=embedding_api_key,
        embedding_base_url=(os.getenv("EMBEDDING_BASE_URL") or os.getenv("LLM_BASE_URL", "")).strip(),
        embedding_dim=int(os.getenv("EMBEDDING_DIM", "768")),
        gemini_api_key=gemini_api_key,
        gemini_chat_model=gemini_chat_model,
        gemini_embed_model=gemini_embed_model,
        rag_similarity_threshold=float(os.getenv("RAG_SIMILARITY_THRESHOLD", "0.45")),
        rag_top_k=max(1, min(15, int(os.getenv("RAG_TOP_K", "6")))),
    )


settings = load_settings()
