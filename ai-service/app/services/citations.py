import re


def format_numbered_chunks(chunks: list[dict], *, max_chars_per_chunk: int = 1600) -> str:
    """Format retrieved DB chunks as [1], [2], ... for deterministic citation mapping."""
    lines: list[str] = []
    for idx, chunk in enumerate(chunks, start=1):
        content = str(chunk.get("content", "")).strip()
        if len(content) > max_chars_per_chunk:
            content = content[:max_chars_per_chunk].rstrip() + "..."
        doc_name = chunk.get("document_name") or "Document"
        page_number = chunk.get("page_number") or 1
        lines.append(f"[{idx}] (Source: {doc_name}, p. {page_number})\n{content}")
    return "\n\n".join(lines)


def resolve_chunk_citation(ref_index: int, chunks: list[dict]) -> dict:
    """Resolve a 1-based LLM integer reference deterministically against real DB chunks."""
    if not chunks:
        raise ValueError("Cannot resolve citation from an empty chunk list.")
    clamped = max(1, min(int(ref_index), len(chunks)))
    chunk = chunks[clamped - 1]
    excerpt = str(chunk.get("content", "")).strip()
    if len(excerpt) > 600:
        excerpt = excerpt[:600].rstrip() + "..."

    citation = {
        "sourceIndex": clamped,
        "chunkId": str(chunk["id"]),
        "documentId": str(chunk["document_id"]),
        "documentName": str(chunk["document_name"]),
        "pageNumber": int(chunk["page_number"]),
        "chunkIndex": int(chunk.get("chunk_index", 0)),
        "excerpt": excerpt,
    }
    if "similarity" in chunk and chunk["similarity"] is not None:
        citation["similarity"] = round(float(chunk["similarity"]), 4)
    return citation


def extract_citation_indices(text: str, max_index: int) -> list[int]:
    """Extract ordered, unique 1-based [n] citation indices within valid chunk bounds."""
    if not text or max_index < 1:
        return []
    seen: set[int] = set()
    ordered: list[int] = []
    for match in re.finditer(r"\[(\d+)\]", text):
        idx = int(match.group(1))
        if 1 <= idx <= max_index and idx not in seen:
            seen.add(idx)
            ordered.append(idx)
    return ordered


def resolve_text_citations(text: str, chunks: list[dict]) -> list[dict]:
    """Map all valid [n] inline references in an answer to verified DB chunk metadata."""
    indices = extract_citation_indices(text, len(chunks))
    return [resolve_chunk_citation(idx, chunks) for idx in indices]
