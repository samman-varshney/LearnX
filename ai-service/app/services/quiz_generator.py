from pydantic import BaseModel, Field
from langchain_core.prompts import ChatPromptTemplate
from app.config import Settings
from app.db import get_db_conn
from app.services.citations import format_numbered_chunks, resolve_chunk_citation
from app.services.llm import (
    LLMInvocationError,
    invoke_with_telemetry,
    is_llm_configured,
)
from app.services.runtime_config import get_runtime_settings
from app.services.usage_logger import log_ai_usage


class GeneratedMcqItem(BaseModel):
    question: str = Field(description="Clear, unambiguous multiple-choice question grounded in the notes")
    options: list[str] = Field(
        min_length=4,
        max_length=4,
        description="Exactly 4 distinct answer choices (plain text, no 'A.' prefixes)",
    )
    correct_index: int = Field(
        ge=0,
        le=3,
        description="0-based index (0, 1, 2, or 3) of the single correct option",
    )
    explanation: str = Field(
        description="Concise 1-3 sentence explanation of why the correct option is right based on the notes"
    )
    source_ref_index: int = Field(
        ge=1,
        description="1-based integer index [n] of the single best supporting source excerpt",
    )


class GeneratedQuizPayload(BaseModel):
    questions: list[GeneratedMcqItem] = Field(
        description="Generated 4-option multiple-choice questions strictly grounded in the excerpts"
    )


def _sample_chunks_evenly(chunks: list[dict], max_chunks: int = 24) -> list[dict]:
    """Sample evenly across the topic's page range so start, middle, and end are represented."""
    if len(chunks) <= max_chunks:
        return chunks
    step = (len(chunks) - 1) / (max_chunks - 1)
    indices = sorted({round(i * step) for i in range(max_chunks)})
    return [chunks[i] for i in indices]


def _fetch_topic_chunks(
    *,
    user_id: str,
    subject_id: str,
    document_id: str,
    page_start: int,
    page_end: int,
) -> list[dict]:
    with get_db_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, document_id, document_name, page_number, chunk_index, content
                FROM document_chunks
                WHERE user_id = %s
                  AND subject_id = %s
                  AND document_id = %s
                  AND page_number BETWEEN %s AND %s
                ORDER BY page_number ASC, chunk_index ASC
                """,
                (user_id, subject_id, document_id, page_start, page_end),
            )
            rows = cur.fetchall()

    return [
        {
            "id": row[0],
            "document_id": row[1],
            "document_name": row[2],
            "page_number": row[3],
            "chunk_index": row[4],
            "content": row[5],
        }
        for row in rows
    ]


def _generate_for_target(
    *,
    user_id: str,
    subject_id: str,
    target: dict,
    cfg: Settings,
) -> list[dict]:
    question_count = max(1, min(15, int(target["question_count"])))
    topic_id = str(target["topic_id"])
    topic_title = str(target.get("topic_title") or "Selected Topic")

    all_chunks = _fetch_topic_chunks(
        user_id=user_id,
        subject_id=subject_id,
        document_id=str(target["document_id"]),
        page_start=int(target["page_start"]),
        page_end=int(target["page_end"]),
    )
    if not all_chunks:
        raise ValueError(f"No indexed study chunks found for topic '{topic_title}'.")

    sampled_chunks = _sample_chunks_evenly(all_chunks, max_chunks=24)
    numbered_context = format_numbered_chunks(sampled_chunks)

    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are an expert academic quiz author. Generate exactly {question_count} "
                "high-quality 4-option multiple-choice questions (MCQs) strictly from the numbered "
                "study excerpts provided below.\n"
                "Rules:\n"
                "- Every question, option, and explanation must be grounded ONLY in the excerpts.\n"
                "- Each question must have exactly 4 plausible, distinct options (no 'A.'/'B.' letter prefixes).\n"
                "- Set correct_index (0-3) accurately and vary the correct option position across questions.\n"
                "- Set source_ref_index to the 1-based integer [n] of the excerpt that directly supports the answer.\n"
                "- Test conceptual understanding and key details, avoiding trivial meta-questions about page numbers.",
            ),
            (
                "human",
                "Topic: {topic_title}\n"
                "Required number of MCQs: {question_count}\n\n"
                "Numbered Study Excerpts:\n{numbered_context}",
            ),
        ]
    )

    try:
        result, telemetry = invoke_with_telemetry(
            prompt,
            {
                "topic_title": topic_title,
                "question_count": question_count,
                "numbered_context": numbered_context,
            },
            schema=GeneratedQuizPayload,
            temperature=0.3,
            app_settings=cfg,
        )
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="quiz",
            **telemetry,
        )
    except LLMInvocationError as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="quiz",
            **exc.telemetry,
        )
        raise ValueError(f"Failed to generate quiz questions: {exc}") from exc
    except Exception as exc:
        log_ai_usage(
            user_id=user_id,
            call_type="llm",
            feature="quiz",
            provider=cfg.llm_provider,
            model=cfg.llm_model,
            status="error",
            fallback_count=0,
            error_count=1,
            error_message=str(exc),
        )
        raise

    raw_items = list(getattr(result, "questions", []) or [])[:question_count]
    normalized: list[dict] = []
    for item in raw_items:
        opts = [str(o).strip() for o in (item.options or []) if str(o).strip()][:4]
        if len(opts) != 4 or not str(item.question).strip():
            continue
        correct_idx = max(0, min(3, int(item.correct_index)))
        citation = resolve_chunk_citation(item.source_ref_index, sampled_chunks)
        normalized.append(
            {
                "topicId": topic_id,
                "topicTitle": topic_title,
                "question": str(item.question).strip(),
                "options": opts,
                "correctIndex": correct_idx,
                "explanation": str(item.explanation).strip(),
                "citation": citation,
            }
        )

    if not normalized:
        raise ValueError("The AI provider returned no valid multiple-choice questions.")

    return normalized


def generate_quiz_questions(
    *,
    user_id: str,
    subject_id: str,
    targets: list[dict],
) -> dict:
    """Generate MCQ questions across one or more topic targets with verified chunk citations."""
    if not targets:
        raise ValueError("At least one topic target is required.")

    runtime_cfg, _source = get_runtime_settings()
    if not is_llm_configured(runtime_cfg):
        raise ValueError(
            f"Active LLM provider '{runtime_cfg.llm_provider}' is not configured. Check API key settings."
        )

    all_questions: list[dict] = []
    for target in targets:
        items = _generate_for_target(
            user_id=user_id,
            subject_id=subject_id,
            target=target,
            cfg=runtime_cfg,
        )
        all_questions.extend(items)

    return {
        "questions": all_questions,
        "provider": runtime_cfg.llm_provider,
        "model": runtime_cfg.llm_model,
    }
