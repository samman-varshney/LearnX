from unittest.mock import patch
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessageChunk
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import Runnable
import pytest
from app.main import app
from app.services.citations import (
    extract_citation_indices,
    format_numbered_chunks,
    resolve_chunk_citation,
    resolve_text_citations,
)
from app.services.llm import BaseLLMProvider, LLMInvocationError, register_llm_provider
from app.services.quiz_generator import (
    GeneratedMcqItem,
    GeneratedQuizPayload,
    generate_quiz_questions,
)
from app.services.rag_tutor import REFUSAL_MESSAGE, answer_tutor_query, stream_tutor_query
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


class _StreamingFakeChatModel(Runnable):
    def __init__(self, chunks):
        self._chunks = chunks

    def invoke(self, input, config=None, **kwargs):
        return self._chunks[-1]

    def stream(self, input, config=None, **kwargs):
        for item in self._chunks:
            if isinstance(item, Exception):
                raise item
            yield item


class _MockStreamingFallbackProvider(BaseLLMProvider):
    provider_name = "mock-stream-fallback"

    def __init__(self, app_settings: Settings, fail_mid_stream: bool = False):
        super().__init__(app_settings)
        self.called_models: list[str] = []
        self.fail_mid_stream = fail_mid_stream

    def is_configured(self) -> bool:
        return True

    def create_chat_model(self, model_name: str, *, temperature: float = 0.2, timeout: int = 20):
        self.called_models.append(model_name)
        if model_name == "primary-bad":
            return _StreamingFakeChatModel([RuntimeError("Primary unavailable before first token")])
        if self.fail_mid_stream:
            return _StreamingFakeChatModel(
                [AIMessageChunk(content="Partial "), RuntimeError("Connection dropped")]
            )
        return _StreamingFakeChatModel(
            [
                AIMessageChunk(content="FIFO "),
                AIMessageChunk(content=[{"type": "text", "text": "suffers [1]."}]),
            ]
        )


def test_stream_with_telemetry_falls_back_before_first_token_and_preserves_spaces():
    cfg = Settings(
        llm_provider="mock-stream-fallback",
        llm_model="primary-bad",
        llm_fallback_models=["secondary-good"],
    )
    provider = _MockStreamingFallbackProvider(cfg)
    register_llm_provider("mock-stream-fallback", lambda _s: provider)

    prompt = ChatPromptTemplate.from_messages([("human", "{question}")])
    events = list(provider.stream_with_telemetry(prompt, {"question": "Explain FIFO"}))

    assert provider.called_models == ["primary-bad", "secondary-good"]
    deltas = [e["text"] for e in events if e["type"] == "delta"]
    assert deltas == ["FIFO ", "suffers [1]."]
    complete = events[-1]
    assert complete["type"] == "complete"
    assert complete["text"] == "FIFO suffers [1]."
    assert complete["telemetry"]["status"] == "fallback_success"
    assert complete["telemetry"]["fallback_count"] == 1


def test_stream_with_telemetry_does_not_fallback_after_yielding_text():
    cfg = Settings(
        llm_provider="mock-stream-fallback",
        llm_model="secondary-good",
        llm_fallback_models=["tertiary"],
    )
    provider = _MockStreamingFallbackProvider(cfg, fail_mid_stream=True)
    prompt = ChatPromptTemplate.from_messages([("human", "{question}")])

    gen = provider.stream_with_telemetry(prompt, {"question": "Explain FIFO"})
    first = next(gen)
    assert first == {"type": "delta", "text": "Partial "}
    with pytest.raises(LLMInvocationError, match="Stream interrupted"):
        next(gen)
    assert provider.called_models == ["secondary-good"]


def test_stream_tutor_query_sse_endpoint_streams_deltas_and_citations():
    cfg = Settings(
        database_url="",
        llm_provider="gemini",
        llm_model="gemini-3.8-flash",
        llm_api_key="test-key",
        embedding_api_key="test-key",
        rag_similarity_threshold=0.45,
    )
    fake_telemetry = {
        "provider": "gemini",
        "model": "gemini-3.8-flash",
        "status": "success",
        "fallback_count": 0,
        "error_count": 0,
        "prompt_tokens": 50,
        "completion_tokens": 12,
        "estimated_tokens": 62,
        "is_token_estimated": False,
        "duration_ms": 95,
        "error_message": None,
    }
    fake_stream = iter(
        [
            {"type": "delta", "text": "FIFO can incur "},
            {"type": "delta", "text": "more page faults [1]."},
            {
                "type": "complete",
                "text": "FIFO can incur more page faults [1].",
                "telemetry": fake_telemetry,
            },
        ]
    )

    client = TestClient(app)
    with (
        patch("app.services.rag_tutor.get_runtime_settings", return_value=(cfg, "env")),
        patch("app.services.rag_tutor.embed_query", return_value=[0.1] * 768),
        patch("app.services.rag_tutor._search_scoped_chunks", return_value=SAMPLE_CHUNKS),
        patch("app.services.rag_tutor.log_ai_usage"),
        patch("app.services.rag_tutor.stream_with_telemetry", return_value=fake_stream),
        patch("app.main.settings.ai_service_key", "test-secret"),
    ):
        resp = client.post(
            "/api/ai/tutor/query/stream",
            headers={"X-Service-Key": "test-secret"},
            json={
                "user_id": "user-1",
                "subject_id": "subj-1",
                "query": "Why does Belady's anomaly happen?",
            },
        )

    assert resp.status_code == 200
    assert "text/event-stream" in resp.headers["content-type"]
    body = resp.text
    assert "event: status" in body
    assert 'event: delta\ndata: {"text": "FIFO can incur "}' in body
    assert 'event: delta\ndata: {"text": "more page faults [1]."}' in body
    assert "event: done" in body
    assert "OS_Notes.pdf" in body


def test_stream_tutor_query_refuses_below_threshold():
    low_chunks = [{**SAMPLE_CHUNKS[0], "similarity": 0.15}]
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
        patch("app.services.rag_tutor.stream_with_telemetry") as mock_stream,
    ):
        events = list(
            stream_tutor_query(
                user_id="user-1",
                subject_id="subj-1",
                query_text="Unrelated question",
            )
        )

    mock_stream.assert_not_called()
    assert events[0] == {"event": "status", "data": {"stage": "searching"}}
    assert events[1] == {"event": "delta", "data": {"text": REFUSAL_MESSAGE}}
    assert events[2]["event"] == "done"
    assert events[2]["data"]["answeredFromNotes"] is False
    assert events[2]["data"]["citations"] == []
