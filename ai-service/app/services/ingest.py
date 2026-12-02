import time
import httpx
from app.db import get_db_conn
from app.services.embeddings import embed_texts
from app.services.pdf_parser import (
    extract_pdf_pages,
    extract_pdf_pages_from_bytes,
    split_pages_into_chunks,
)
from app.services.runtime_config import get_runtime_settings
from app.services.topic_detector import detect_topics_from_pages
from app.services.usage_logger import estimate_tokens_from_texts, log_ai_usage


def ingest_pdf_document(
    *,
    user_id: str,
    subject_id: str,
    document_id: str,
    document_name: str,
    file_url: str | None = None,
    file_path: str | None = None,
) -> dict:
    if file_url:
        resp = httpx.get(file_url, follow_redirects=True, timeout=30.0)
        resp.raise_for_status()
        total_pages, pages = extract_pdf_pages_from_bytes(resp.content)
    elif file_path:
        total_pages, pages = extract_pdf_pages(file_path)
    else:
        raise ValueError("Either file_url or file_path must be provided.")

    chunks = split_pages_into_chunks(pages)

    if not chunks:
        raise ValueError("No text chunks could be created from this PDF.")

    runtime_cfg, _source = get_runtime_settings()
    topics = detect_topics_from_pages(
        document_name,
        total_pages,
        pages,
        chunks,
        user_id=user_id,
        app_settings=runtime_cfg,
    )

    chunk_texts = [c.content for c in chunks]
    est_embed_tokens = estimate_tokens_from_texts(chunk_texts)
    embed_started = time.perf_counter()
    try:
        vectors = embed_texts(chunk_texts, app_settings=runtime_cfg)
        log_ai_usage(
            user_id=user_id,
            call_type="embedding",
            feature="ingest",
            provider=runtime_cfg.embedding_provider,
            model=runtime_cfg.embedding_model,
            status="success",
            fallback_count=0,
            error_count=0,
            prompt_tokens=est_embed_tokens,
            completion_tokens=0,
            estimated_tokens=est_embed_tokens,
            is_token_estimated=True,
            duration_ms=int((time.perf_counter() - embed_started) * 1000),
        )
    except Exception as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="embedding",
            feature="ingest",
            provider=runtime_cfg.embedding_provider,
            model=runtime_cfg.embedding_model,
            status="error",
            fallback_count=0,
            error_count=1,
            prompt_tokens=est_embed_tokens,
            completion_tokens=0,
            estimated_tokens=est_embed_tokens,
            is_token_estimated=True,
            duration_ms=int((time.perf_counter() - embed_started) * 1000),
            error_message=str(exc),
        )
        raise

    # Store ONLY document_id + page_number (no topic_id or topic_title)
    with get_db_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM document_chunks WHERE document_id = %s", (document_id,))
            cur.executemany(
                """
                INSERT INTO document_chunks (
                    user_id, subject_id, document_id, document_name,
                    page_number, chunk_index, content, embedding
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                [
                    (
                        user_id,
                        subject_id,
                        document_id,
                        document_name,
                        chunk.page_number,
                        chunk.chunk_index,
                        chunk.content,
                        vec,
                    )
                    for chunk, vec in zip(chunks, vectors)
                ],
            )

    return {
        "document_id": document_id,
        "page_count": total_pages,
        "chunk_count": len(chunks),
        "topics": topics,
    }
