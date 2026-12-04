import time
from typing import Iterator
from langchain_core.prompts import ChatPromptTemplate
from app.db import get_db_conn
from app.services.citations import format_numbered_chunks, resolve_text_citations
from app.services.embeddings import embed_query
from app.services.llm import (
    LLMInvocationError,
    invoke_with_telemetry,
    is_llm_configured,
    stream_with_telemetry,
)
from app.services.runtime_config import get_runtime_settings
from app.services.usage_logger import estimate_tokens_from_texts, log_ai_usage

REFUSAL_MESSAGE = (
    "I couldn't find enough relevant coverage in your selected study notes to answer that "
    "reliably. Try switching the scope to All Notes in this Subject or ask about a concept "
    "covered in your uploaded PDFs."
)


def _normalize_message_content(raw_msg) -> str:
    content = getattr(raw_msg, "content", raw_msg)
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("text"):
                parts.append(str(block["text"]))
        return "\n".join(parts).strip()
    return str(content or "").strip()


def _format_history(history: list[dict]) -> str:
    if not history:
        return "None"
    trimmed = history[-6:]
    lines: list[str] = []
    for msg in trimmed:
        role = "Student" if msg.get("role") == "user" else "Tutor"
        text = str(msg.get("content", "")).strip()
        if text:
            if len(text) > 500:
                text = text[:500].rstrip() + "..."
            lines.append(f"{role}: {text}")
    return "\n".join(lines) if lines else "None"


def _search_scoped_chunks(
    *,
    user_id: str,
    subject_id: str,
    query_vector: list[float],
    document_id: str | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
    top_k: int = 6,
) -> list[dict]:
    vec_literal = "[" + ",".join(f"{float(v):.8f}" for v in query_vector) + "]"
    clauses = ["user_id = %s", "subject_id = %s"]
    filter_params: list = [user_id, subject_id]

    if document_id:
        clauses.append("document_id = %s")
        filter_params.append(document_id)
    if page_start is not None and page_end is not None:
        clauses.append("page_number BETWEEN %s AND %s")
        filter_params.extend([int(page_start), int(page_end)])

    where_sql = " AND ".join(clauses)
    sql = f"""
        SELECT id, document_id, document_name, page_number, chunk_index, content,
               1 - (embedding <=> %s::vector) AS similarity
        FROM document_chunks
        WHERE {where_sql}
        ORDER BY embedding <=> %s::vector ASC
        LIMIT %s
    """
    params = [vec_literal, *filter_params, vec_literal, top_k]

    with get_db_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

    return [
        {
            "id": row[0],
            "document_id": row[1],
            "document_name": row[2],
            "page_number": row[3],
            "chunk_index": row[4],
            "content": row[5],
            "similarity": float(row[6]) if row[6] is not None else 0.0,
        }
        for row in rows
    ]


def _build_tutor_prompt() -> ChatPromptTemplate:
    return ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are LearnX AI Tutor, a calm, concise, strictly grounded study assistant.\n"
                "Answer the student's question using ONLY the numbered study note excerpts below.\n"
                "Rules:\n"
                "1. Every factual statement must include an inline citation like [1] or [1][2] referring to the excerpt numbers.\n"
                "2. Do NOT use outside knowledge, invent facts, or guess beyond what the excerpts state.\n"
                "3. If the provided excerpts do not contain enough information to answer the question, state clearly that your uploaded notes in this scope do not cover it.\n"
                "4. Keep the explanation structured, clear, and easy to study from.\n"
                "5. If the student shares quiz question(s) with options and a marked correct answer, explain every question clearly and explain why the marked answer is correct based on the excerpts.",
            ),
            (
                "human",
                "Recent conversation context:\n{history_text}\n\n"
                "Numbered Study Note Excerpts:\n{numbered_context}\n\n"
                "Student Question: {question}",
            ),
        ]
    )


def _prepare_tutor_rag(
    *,
    user_id: str,
    subject_id: str,
    query_text: str,
    document_id: str | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
    history: list[dict] | None = None,
) -> dict:
    """Validate config, embed query, retrieve scoped chunks, and build prompt inputs."""
    cleaned_query = (query_text or "").strip()
    if not cleaned_query:
        raise ValueError("Query text cannot be empty.")

    runtime_cfg, _source = get_runtime_settings()
    if not is_llm_configured(runtime_cfg):
        raise ValueError(
            f"Active LLM provider '{runtime_cfg.llm_provider}' is not configured. Check API key settings."
        )

    embed_text = cleaned_query[:6000]
    est_tokens = estimate_tokens_from_texts([embed_text])
    embed_started = time.perf_counter()
    try:
        query_vec = embed_query(embed_text, app_settings=runtime_cfg)
        log_ai_usage(
            user_id=user_id,
            call_type="embedding",
            feature="tutor",
            provider=runtime_cfg.embedding_provider,
            model=runtime_cfg.embedding_model,
            status="success",
            fallback_count=0,
            error_count=0,
            prompt_tokens=est_tokens,
            completion_tokens=0,
            estimated_tokens=est_tokens,
            is_token_estimated=True,
            duration_ms=int((time.perf_counter() - embed_started) * 1000),
        )
    except Exception as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="embedding",
            feature="tutor",
            provider=runtime_cfg.embedding_provider,
            model=runtime_cfg.embedding_model,
            status="error",
            fallback_count=0,
            error_count=1,
            prompt_tokens=est_tokens,
            completion_tokens=0,
            estimated_tokens=est_tokens,
            is_token_estimated=True,
            duration_ms=int((time.perf_counter() - embed_started) * 1000),
            error_message=str(exc),
        )
        raise

    retrieval_top_k = (
        max(runtime_cfg.rag_top_k, 16)
        if len(cleaned_query) > 800
        else runtime_cfg.rag_top_k
    )
    candidates = _search_scoped_chunks(
        user_id=user_id,
        subject_id=subject_id,
        query_vector=query_vec,
        document_id=document_id,
        page_start=page_start,
        page_end=page_end,
        top_k=retrieval_top_k,
    )

    top_similarity = max((c["similarity"] for c in candidates), default=0.0)
    threshold = runtime_cfg.rag_similarity_threshold
    passing_chunks = [c for c in candidates if c["similarity"] >= threshold]

    if not passing_chunks:
        return {
            "runtime_cfg": runtime_cfg,
            "passing_chunks": [],
            "top_similarity": top_similarity,
            "threshold": threshold,
            "prompt": None,
            "prompt_input": None,
        }

    return {
        "runtime_cfg": runtime_cfg,
        "passing_chunks": passing_chunks,
        "top_similarity": top_similarity,
        "threshold": threshold,
        "prompt": _build_tutor_prompt(),
        "prompt_input": {
            "history_text": _format_history(history or []),
            "numbered_context": format_numbered_chunks(passing_chunks),
            "question": cleaned_query,
        },
    }


def answer_tutor_query(
    *,
    user_id: str,
    subject_id: str,
    query_text: str,
    document_id: str | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
    history: list[dict] | None = None,
) -> dict:
    """Run grounded pgvector RAG tutor query with similarity cutoff and deterministic citations."""
    prep = _prepare_tutor_rag(
        user_id=user_id,
        subject_id=subject_id,
        query_text=query_text,
        document_id=document_id,
        page_start=page_start,
        page_end=page_end,
        history=history,
    )
    passing_chunks = prep["passing_chunks"]
    top_similarity = prep["top_similarity"]
    threshold = prep["threshold"]
    runtime_cfg = prep["runtime_cfg"]

    if not passing_chunks:
        return {
            "answer": REFUSAL_MESSAGE,
            "citations": [],
            "answeredFromNotes": False,
            "topSimilarity": round(top_similarity, 4),
            "threshold": threshold,
        }

    try:
        raw_msg, telemetry = invoke_with_telemetry(
            prep["prompt"],
            prep["prompt_input"],
            schema=None,
            temperature=0.15,
            app_settings=runtime_cfg,
        )
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="tutor",
            **telemetry,
        )
    except LLMInvocationError as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="tutor",
            **exc.telemetry,
        )
        raise ValueError(f"Failed to generate tutor response: {exc}") from exc
    except Exception as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="tutor",
            provider=runtime_cfg.llm_provider,
            model=runtime_cfg.llm_model,
            status="error",
            fallback_count=0,
            error_count=1,
            error_message=str(exc),
        )
        raise

    answer_text = _normalize_message_content(raw_msg)
    citations = resolve_text_citations(answer_text, passing_chunks)

    return {
        "answer": answer_text,
        "citations": citations,
        "answeredFromNotes": len(citations) > 0,
        "topSimilarity": round(top_similarity, 4),
        "threshold": threshold,
    }


def stream_tutor_query(
    *,
    user_id: str,
    subject_id: str,
    query_text: str,
    document_id: str | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
    history: list[dict] | None = None,
) -> Iterator[dict]:
    """Stream grounded pgvector RAG tutor response events (status, delta, done, error)."""
    yield {"event": "status", "data": {"stage": "searching"}}

    try:
        prep = _prepare_tutor_rag(
            user_id=user_id,
            subject_id=subject_id,
            query_text=query_text,
            document_id=document_id,
            page_start=page_start,
            page_end=page_end,
            history=history,
        )
    except Exception as exc:
        yield {"event": "error", "data": {"error": str(exc)}}
        return

    passing_chunks = prep["passing_chunks"]
    top_similarity = prep["top_similarity"]
    threshold = prep["threshold"]
    runtime_cfg = prep["runtime_cfg"]

    if not passing_chunks:
        yield {"event": "delta", "data": {"text": REFUSAL_MESSAGE}}
        yield {
            "event": "done",
            "data": {
                "answer": REFUSAL_MESSAGE,
                "citations": [],
                "answeredFromNotes": False,
                "topSimilarity": round(top_similarity, 4),
                "threshold": threshold,
            },
        }
        return

    yield {"event": "status", "data": {"stage": "generating"}}

    try:
        for item in stream_with_telemetry(
            prep["prompt"],
            prep["prompt_input"],
            temperature=0.15,
            app_settings=runtime_cfg,
        ):
            if item["type"] == "delta":
                yield {"event": "delta", "data": {"text": item["text"]}}
            elif item["type"] == "complete":
                log_ai_usage(
                    user_id=user_id,
                    call_type="llm",
                    feature="tutor",
                    **item["telemetry"],
                )
                answer_text = str(item.get("text") or "").strip()
                citations = resolve_text_citations(answer_text, passing_chunks)
                yield {
                    "event": "done",
                    "data": {
                        "answer": answer_text,
                        "citations": citations,
                        "answeredFromNotes": len(citations) > 0,
                        "topSimilarity": round(top_similarity, 4),
                        "threshold": threshold,
                    },
                }
    except LLMInvocationError as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="tutor",
            **exc.telemetry,
        )
        yield {"event": "error", "data": {"error": f"Failed to generate tutor response: {exc}"}}
    except Exception as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="tutor",
            provider=runtime_cfg.llm_provider,
            model=runtime_cfg.llm_model,
            status="error",
            fallback_count=0,
            error_count=1,
            error_message=str(exc),
        )
        yield {"event": "error", "data": {"error": f"Failed to generate tutor response: {exc}"}}
