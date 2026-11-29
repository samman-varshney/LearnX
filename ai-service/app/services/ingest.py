import httpx
from app.db import get_db_conn
from app.services.embeddings import embed_texts
from app.services.pdf_parser import (
    extract_pdf_pages,
    extract_pdf_pages_from_bytes,
    split_pages_into_chunks,
)
from app.services.topic_detector import detect_topics_from_pages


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

    topics = detect_topics_from_pages(document_name, total_pages, pages, chunks)
    vectors = embed_texts([c.content for c in chunks])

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
