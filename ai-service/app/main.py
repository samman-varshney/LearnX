from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel
from app.config import settings
from app.db import get_db_conn
from app.services.ingest import ingest_pdf_document

app = FastAPI(title="LearnX AI Service", version="1.0.0")


def verify_service_key(x_service_key: str = Header(default="")) -> None:
    if x_service_key != settings.ai_service_key:
        raise HTTPException(status_code=401, detail="Invalid internal service key")


class IngestRequest(BaseModel):
    user_id: str
    subject_id: str
    document_id: str
    document_name: str
    file_url: str | None = None
    file_path: str | None = None


@app.get("/health")
def health():
    db_ok = False
    if settings.database_url:
        try:
            with get_db_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
            db_ok = True
        except Exception:
            db_ok = False

    return {
        "ok": True,
        "database": "connected" if db_ok else "unconfigured_or_unreachable",
        "geminiConfigured": bool(settings.gemini_api_key),
    }


@app.post("/api/ai/ingest", dependencies=[Depends(verify_service_key)])
def ingest_endpoint(payload: IngestRequest):
    try:
        return ingest_pdf_document(
            user_id=payload.user_id,
            subject_id=payload.subject_id,
            document_id=payload.document_id,
            document_name=payload.document_name,
            file_url=payload.file_url,
            file_path=payload.file_path,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Ingestion error: {exc}") from exc
