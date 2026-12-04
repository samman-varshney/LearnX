import json
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from app.config import get_provider_readiness, settings
from app.db import get_db_conn
from app.services.ingest import ingest_pdf_document
from app.services.llm import get_llm_provider
from app.services.quiz_generator import generate_quiz_questions
from app.services.rag_tutor import answer_tutor_query, stream_tutor_query
from app.services.runtime_config import get_runtime_settings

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


class QuizTarget(BaseModel):
    topic_id: str
    topic_title: str = "Selected Topic"
    document_id: str
    page_start: int = Field(ge=1)
    page_end: int = Field(ge=1)
    question_count: int = Field(ge=1, le=15)


class QuizGenerateRequest(BaseModel):
    user_id: str
    subject_id: str
    targets: list[QuizTarget]


class TutorHistoryItem(BaseModel):
    role: str
    content: str


class TutorQueryRequest(BaseModel):
    user_id: str
    subject_id: str
    query: str
    document_id: str | None = None
    page_start: int | None = None
    page_end: int | None = None
    history: list[TutorHistoryItem] = []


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

    runtime_cfg, config_source = get_runtime_settings()
    llm_configured = False
    llm_provider_name = runtime_cfg.llm_provider
    try:
        provider = get_llm_provider(runtime_cfg)
        llm_configured = provider.is_configured()
        llm_provider_name = provider.provider_name
    except ValueError:
        llm_configured = False

    return {
        "ok": True,
        "database": "connected" if db_ok else "unconfigured_or_unreachable",
        "configSource": config_source,
        "llmConfigured": llm_configured,
        "llmProvider": llm_provider_name,
        "llmModel": runtime_cfg.llm_model,
        "llmFallbackModels": runtime_cfg.llm_fallback_models,
        "embeddingProvider": runtime_cfg.embedding_provider,
        "embeddingModel": runtime_cfg.embedding_model,
        "providers": get_provider_readiness(runtime_cfg),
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


@app.post("/api/ai/quiz/generate", dependencies=[Depends(verify_service_key)])
def quiz_generate_endpoint(payload: QuizGenerateRequest):
    try:
        return generate_quiz_questions(
            user_id=payload.user_id,
            subject_id=payload.subject_id,
            targets=[t.model_dump() for t in payload.targets],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Quiz generation error: {exc}") from exc


@app.post("/api/ai/tutor/query", dependencies=[Depends(verify_service_key)])
def tutor_query_endpoint(payload: TutorQueryRequest):
    try:
        return answer_tutor_query(
            user_id=payload.user_id,
            subject_id=payload.subject_id,
            query_text=payload.query,
            document_id=payload.document_id,
            page_start=payload.page_start,
            page_end=payload.page_end,
            history=[h.model_dump() for h in payload.history],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Tutor query error: {exc}") from exc


def _format_sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.post("/api/ai/tutor/query/stream", dependencies=[Depends(verify_service_key)])
def tutor_query_stream_endpoint(payload: TutorQueryRequest):
    if not (payload.query or "").strip():
        raise HTTPException(status_code=400, detail="Query text cannot be empty.")

    history = [h.model_dump() for h in payload.history]

    def event_stream():
        for evt in stream_tutor_query(
            user_id=payload.user_id,
            subject_id=payload.subject_id,
            query_text=payload.query,
            document_id=payload.document_id,
            page_start=payload.page_start,
            page_end=payload.page_end,
            history=history,
        ):
            yield _format_sse(evt["event"], evt["data"])

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
