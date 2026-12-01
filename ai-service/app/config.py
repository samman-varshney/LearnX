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


def load_settings() -> Settings:
    llm_provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower() or "gemini"
    gemini_api_key = os.getenv("GEMINI_API_KEY", "")
    gemini_chat_model = os.getenv("GEMINI_CHAT_MODEL", "gemini-3.8-flash")
    gemini_embed_model = os.getenv("GEMINI_EMBED_MODEL", "models/gemini-embedding-001")

    default_fallbacks = "gemini-3.5-flash-lite,gemini-3.8-flash" if llm_provider == "gemini" else ""
    fallback_raw = os.getenv("LLM_FALLBACK_MODELS", default_fallbacks)

    llm_api_key = os.getenv("LLM_API_KEY") or (gemini_api_key if llm_provider == "gemini" else "")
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
        llm_base_url=os.getenv("LLM_BASE_URL", "").strip(),
        embedding_provider=embedding_provider,
        embedding_model=os.getenv("EMBEDDING_MODEL") or gemini_embed_model,
        embedding_api_key=embedding_api_key,
        embedding_base_url=(os.getenv("EMBEDDING_BASE_URL") or os.getenv("LLM_BASE_URL", "")).strip(),
        embedding_dim=int(os.getenv("EMBEDDING_DIM", "768")),
        gemini_api_key=gemini_api_key,
        gemini_chat_model=gemini_chat_model,
        gemini_embed_model=gemini_embed_model,
    )


settings = load_settings()
