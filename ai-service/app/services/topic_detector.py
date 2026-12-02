from pydantic import BaseModel, Field
from langchain_core.prompts import ChatPromptTemplate
from app.config import Settings
from app.services.llm import (
    LLMInvocationError,
    invoke_with_telemetry,
    is_llm_configured,
)
from app.services.pdf_parser import PageChunk, PageText
from app.services.runtime_config import get_runtime_settings
from app.services.usage_logger import log_ai_usage


class DetectedTopic(BaseModel):
    title: str = Field(description="Concise, clear topic title (2-8 words)")
    summary: str = Field(description="1-2 sentence summary of what this section covers")
    page_start: int = Field(description="1-based start page number")
    page_end: int = Field(description="1-based end page number (>= page_start)")


class TopicOutline(BaseModel):
    topics: list[DetectedTopic] = Field(
        description="Ordered, non-overlapping topic sections covering the document"
    )


def normalize_topics(
    raw_topics: list[DetectedTopic],
    total_pages: int,
    chunks: list[PageChunk],
) -> list[dict]:
    """Clamp topic page bounds and compute exact chunk counts."""
    if not raw_topics:
        raw_topics = [
            DetectedTopic(
                title="Complete Study Notes",
                summary="Full extracted content from the uploaded document.",
                page_start=1,
                page_end=max(1, total_pages),
            )
        ]

    normalized = []
    for item in raw_topics:
        p_start = max(1, min(item.page_start, total_pages))
        p_end = max(p_start, min(item.page_end, total_pages))
        count = sum(1 for c in chunks if p_start <= c.page_number <= p_end)
        if count == 0 and len(chunks) > 0:
            continue
        normalized.append(
            {
                "title": item.title.strip()[:120] or f"Pages {p_start}-{p_end}",
                "summary": item.summary.strip()[:300],
                "page_start": p_start,
                "page_end": p_end,
                "chunk_count": count,
            }
        )

    if not normalized:
        normalized.append(
            {
                "title": "Complete Study Notes",
                "summary": "Extracted content from the uploaded PDF.",
                "page_start": 1,
                "page_end": max(1, total_pages),
                "chunk_count": len(chunks),
            }
        )

    return normalized


def detect_topics_from_pages(
    document_name: str,
    total_pages: int,
    pages: list[PageText],
    chunks: list[PageChunk],
    *,
    user_id: str | None = None,
    app_settings: Settings | None = None,
) -> list[dict]:
    """Use LangChain + runtime-configured LLM provider structured output to infer topic boundaries."""
    cfg = app_settings or get_runtime_settings()[0]
    if total_pages <= 1 or not is_llm_configured(cfg):
        return normalize_topics([], total_pages, chunks)

    # Compact per-page digest so large PDFs fit comfortably in a single LLM call
    max_chars_per_page = 450 if len(pages) <= 40 else 220
    digest_lines = [
        f"[Page {p.page_number}] {p.text[:max_chars_per_page].replace(chr(10), ' ')}"
        for p in pages
    ]
    digest = "\n".join(digest_lines)

    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You analyze study PDFs and divide them into clean, logical study topics. "
                "Return 2 to 10 ordered topics covering pages 1 to {total_pages} based strictly on the provided page excerpts. "
                "Each topic must have an accurate page_start and page_end (1-indexed).",
            ),
            (
                "human",
                "Document: {document_name} (Total pages: {total_pages})\n\nPage excerpts:\n{digest}",
            ),
        ]
    )

    try:
        result, telemetry = invoke_with_telemetry(
            prompt,
            {
                "document_name": document_name,
                "total_pages": total_pages,
                "digest": digest,
            },
            schema=TopicOutline,
            temperature=0.1,
            app_settings=cfg,
        )
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="ingest",
            **telemetry,
        )
        return normalize_topics(result.topics, total_pages, chunks)
    except LLMInvocationError as exc:
        print(f"[topic_detector] Falling back to single topic: {exc}")
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="ingest",
            **exc.telemetry,
        )
        return normalize_topics([], total_pages, chunks)
    except Exception as exc:
        print(f"[topic_detector] Falling back to single topic: {exc}")
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="ingest",
            provider=cfg.llm_provider,
            model=cfg.llm_model,
            status="error",
            fallback_count=0,
            error_count=1,
            error_message=str(exc),
        )
        return normalize_topics([], total_pages, chunks)
