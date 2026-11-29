import os
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

ROOT_DIR = Path(__file__).resolve().parents[2]
SERVICE_DIR = Path(__file__).resolve().parents[1]

load_dotenv(ROOT_DIR / ".env")
load_dotenv(SERVICE_DIR / ".env", override=True)


class Settings(BaseModel):
    ai_port: int = int(os.getenv("AI_PORT", "8000"))
    database_url: str = os.getenv("DATABASE_URL", "")
    ai_service_key: str = os.getenv("AI_SERVICE_KEY", "learnx-internal-key")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    gemini_chat_model: str = os.getenv("GEMINI_CHAT_MODEL", "gemini-3.8-flash")
    gemini_embed_model: str = os.getenv("GEMINI_EMBED_MODEL", "models/gemini-embedding-001")
    embedding_dim: int = int(os.getenv("EMBEDDING_DIM", "768"))


settings = Settings()
