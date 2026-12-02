from unittest.mock import patch
import pytest
from app.services.citations import (
    extract_citation_indices,
    format_numbered_chunks,
    resolve_chunk_citation,
    resolve_text_citations,
)
from app.services.quiz_generator import (
    GeneratedMcqItem,
    GeneratedQuizPayload,
    generate_quiz_questions,
)
from app.services.rag_tutor import REFUSAL_MESSAGE, answer_tutor_query
from app.config import Settings


SAMPLE_CHUNKS = [
    {
        "id": "chunk-1",
        "document_id": "doc-1",
        "document_name": "OS_Notes.pdf",
        "page_number": 4,
        "chunk_index": 0,
        "content": "FIFO page replacement can suffer from Belady's anomaly.",
        "similarity": 0.82,
    },
    {
        "id": "chunk-2",
        "document_id": "doc-1",
        "document_name": "OS_Notes.pdf",
        "page_number": 5,
        "chunk_index": 1,
        "content": "LRU page replacement is a stack algorithm and never exhibits Belady's anomaly.",
        "similarity": 0.74,
    },
]


def test_citation_formatting_and_resolution():
    formatted = format_numbered_chunks(SAMPLE_CHUNKS)
    assert "[1] (Source: OS_Notes.pdf, p. 4)" in formatted
    assert "[2] (Source: OS_Notes.pdf, p. 5)" in formatted

    c1 = resolve_chunk_citation(1, SAMPLE_CHUNKS)
    assert c1["documentName"] == "OS_Notes.pdf"
    assert c1["pageNumber"] == 4
    assert c1["sourceIndex"] == 1

    # Out-of-bounds index clamps safely instead of crashing or trusting bad LLM IDs
    c_clamped = resolve_chunk_citation(99, SAMPLE_CHUNKS)
    assert c_clamped["sourceIndex"] == 2
    assert c_clamped["pageNumber"] == 5


def test_extract_and_resolve_text_citations():
    answer = "FIFO suffers from Belady's anomaly [1], whereas LRU does not [2][99][1]."
    assert extract_citation_indices(answer, 2) == [1, 2]
    resolved = resolve_text_citations(answer, SAMPLE_CHUNKS)
    assert len(resolved) == 2
    assert resolved[0]["pageNumber"] == 4
    assert resolved[1]["pageNumber"] == 5


def test_rag_tutor_refuses_below_similarity_threshold():
    low_chunks = [{**SAMPLE_CHUNKS[0], "similarity": 0.21}]
    cfg = Settings(
        database_url="",
        llm_provider="gemini",
        llm_api_key="test-key",
        embedding_api_key="test-key",
        rag_similarity_threshold=0.45,
    )

    with (
        patch("app.services.rag_tutor.get_runtime_settings", return_value=(cfg, "env")),
        patch("app.services.rag_tutor.embed_query", return_value=[0.1] * 768),
        patch("app.services.rag_tutor._search_scoped_chunks", return_value=low_chunks),
        patch("app.services.rag_tutor.log_ai_usage"),
        patch("app.services.rag_tutor.invoke_with_telemetry") as mock_llm,
    ):
        res = answer_tutor_query(
            user_id="user-1",
            subject_id="subj-1",
            query_text="What is quantum entanglement?",
        )
        assert res["answeredFromNotes"] is False
        assert res["citations"] == []
        assert res["answer"] == REFUSAL_MESSAGE
        mock_llm.assert_not_called()


def test_rag_tutor_expands_retrieval_for_long_quiz_prompt():
    cfg = Settings(
        database_url="",
        llm_provider="gemini",
        llm_api_key="test-key",
        embedding_api_key="test-key",
        rag_similarity_threshold=0.45,
        rag_top_k=6,
    )
    long_quiz_prompt = "Explain every question from this quiz:\n" + ("Q. Sample question?\nA) One [Correct Answer]\n" * 30)
    fake_msg = type("Msg", (), {"content": "Question explanation grounded in notes [1]."})()
    fake_telemetry = {
        "provider": "gemini",
        "model": "gemini-3.8-flash",
        "status": "success",
        "fallback_count": 0,
        "error_count": 0,
        "prompt_tokens": 120,
        "completion_tokens": 40,
        "estimated_tokens": 160,
        "is_token_estimated": False,
        "duration_ms": 150,
        "error_message": None,
    }

    with (
        patch("app.services.rag_tutor.get_runtime_settings", return_value=(cfg, "env")),
        patch("app.services.rag_tutor.embed_query", return_value=[0.1] * 768) as mock_embed,
        patch("app.services.rag_tutor._search_scoped_chunks", return_value=SAMPLE_CHUNKS) as mock_search,
        patch("app.services.rag_tutor.log_ai_usage"),
        patch("app.services.rag_tutor.invoke_with_telemetry", return_value=(fake_msg, fake_telemetry)),
    ):
        res = answer_tutor_query(
            user_id="user-1",
            subject_id="subj-1",
            query_text=long_quiz_prompt,
        )

    assert len(mock_embed.call_args[0][0]) <= 6000
    assert mock_search.call_args.kwargs["top_k"] == 16
    assert res["answeredFromNotes"] is True
    assert len(res["citations"]) == 1


def test_quiz_generator_maps_integer_refs_deterministically():
    cfg = Settings(
        database_url="",
        llm_provider="gemini",
        llm_model="gemini-3.8-flash",
        llm_api_key="test-key",
    )
    fake_payload = GeneratedQuizPayload(
        questions=[
            GeneratedMcqItem(
                question="Which replacement algorithm can exhibit Belady's anomaly?",
                options=["FIFO", "LRU", "Optimal", "LFU"],
                correct_index=0,
                explanation="FIFO can incur more page faults as frames increase.",
                source_ref_index=1,
            ),
            GeneratedMcqItem(
                question="Why does LRU avoid Belady's anomaly?",
                options=[
                    "It uses random eviction",
                    "It is a stack algorithm",
                    "It ignores page tables",
                    "It freezes frame counts",
                ],
                correct_index=1,
                explanation="Stack algorithms guarantee inclusion property.",
                source_ref_index=2,
            ),
        ]
    )
    fake_telemetry = {
        "provider": "gemini",
        "model": "gemini-3.8-flash",
        "status": "success",
        "fallback_count": 0,
        "error_count": 0,
        "prompt_tokens": 100,
        "completion_tokens": 80,
        "estimated_tokens": 180,
        "is_token_estimated": False,
        "duration_ms": 250,
        "error_message": None,
    }

    with (
        patch("app.services.quiz_generator.get_runtime_settings", return_value=(cfg, "env")),
        patch("app.services.quiz_generator._fetch_topic_chunks", return_value=SAMPLE_CHUNKS),
        patch("app.services.quiz_generator.invoke_with_telemetry", return_value=(fake_payload, fake_telemetry)),
        patch("app.services.quiz_generator.log_ai_usage"),
    ):
        out = generate_quiz_questions(
            user_id="user-1",
            subject_id="subj-1",
            targets=[
                {
                    "topic_id": "topic-1",
                    "topic_title": "Virtual Memory",
                    "document_id": "doc-1",
                    "page_start": 4,
                    "page_end": 5,
                    "question_count": 5,
                }
            ],
        )

    assert len(out["questions"]) == 2
    assert out["questions"][0]["citation"]["documentName"] == "OS_Notes.pdf"
    assert out["questions"][0]["citation"]["pageNumber"] == 4
    assert out["questions"][1]["citation"]["pageNumber"] == 5
