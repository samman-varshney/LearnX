from pydantic import BaseModel, Field
from langchain_core.prompts import ChatPromptTemplate
from app.config import settings
from app.services.llm import invoke_with_fallback
from app.services.pdf_parser import PageChunk, PageText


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
) -> list[dict]:
    """Use LangChain + Gemini structured output to infer topic boundaries from page previews."""
    if total_pages <= 1 or not settings.gemini_api_key:
        return normalize_topics([], total_pages, chunks)

    # Compact per-page digest so large PDFs fit comfortably in a single Gemini call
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
        result: TopicOutline = invoke_with_fallback(
            prompt,
            {
                "document_name": document_name,
                "total_pages": total_pages,
                "digest": digest,
            },
            schema=TopicOutline,
            temperature=0.1,
        )
        return normalize_topics(result.topics, total_pages, chunks)
    except Exception as exc:
        print(f"[topic_detector] Falling back to single topic: {exc}")
        return normalize_topics([], total_pages, chunks)
