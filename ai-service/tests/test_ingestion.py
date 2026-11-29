from fastapi.testclient import TestClient
from app.main import app
from app.services.pdf_parser import PageText, split_pages_into_chunks
from app.services.topic_detector import DetectedTopic, normalize_topics


def test_split_pages_preserves_page_numbers():
    pages = [
        PageText(page_number=1, text="A " * 800),
        PageText(page_number=2, text="B " * 300),
    ]
    chunks = split_pages_into_chunks(pages, chunk_size=500, chunk_overlap=50)
    assert len(chunks) >= 3
    assert chunks[0].page_number == 1
    assert any(c.page_number == 2 for c in chunks)
    assert [c.chunk_index for c in chunks] == list(range(len(chunks)))


def test_normalize_topics_clamps_bounds_and_counts_chunks():
    pages = [
        PageText(page_number=1, text="Intro text " * 20),
        PageText(page_number=2, text="Deadlock basics " * 20),
        PageText(page_number=3, text="Banker algorithm " * 20),
    ]
    chunks = split_pages_into_chunks(pages, chunk_size=200, chunk_overlap=20)
    raw = [
        DetectedTopic(title="Intro", summary="Overview", page_start=0, page_end=1),
        DetectedTopic(title="Deadlocks", summary="Handling", page_start=2, page_end=99),
    ]
    topics = normalize_topics(raw, total_pages=3, chunks=chunks)
    assert len(topics) == 2
    assert topics[0]["page_start"] == 1
    assert topics[0]["page_end"] == 1
    assert topics[1]["page_start"] == 2
    assert topics[1]["page_end"] == 3
    assert topics[0]["chunk_count"] + topics[1]["chunk_count"] == len(chunks)


def test_health_endpoint():
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
