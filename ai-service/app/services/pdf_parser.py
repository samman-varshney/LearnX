from dataclasses import dataclass
import pymupdf
from langchain_text_splitters import RecursiveCharacterTextSplitter


@dataclass
class PageText:
    page_number: int
    text: str


@dataclass
class PageChunk:
    page_number: int
    chunk_index: int
    content: str


def _extract_from_doc(doc: pymupdf.Document) -> tuple[int, list[PageText]]:
    total_pages = len(doc)
    pages: list[PageText] = []

    try:
        for idx, page in enumerate(doc):
            raw = page.get_text("text") or ""
            cleaned = "\n".join(line.strip() for line in raw.splitlines() if line.strip())
            if cleaned:
                pages.append(PageText(page_number=idx + 1, text=cleaned))
    finally:
        doc.close()

    total_chars = sum(len(p.text) for p in pages)
    if total_pages == 0 or total_chars < 40:
        raise ValueError(
            "No selectable text was found in this PDF. Scanned/image-only PDFs are not supported yet."
        )

    return total_pages, pages


def extract_pdf_pages(file_path: str) -> tuple[int, list[PageText]]:
    """Extract cleaned text per page from a local PDF path."""
    return _extract_from_doc(pymupdf.open(file_path))


def extract_pdf_pages_from_bytes(pdf_bytes: bytes) -> tuple[int, list[PageText]]:
    """Extract cleaned text per page directly from PDF bytes in memory."""
    return _extract_from_doc(pymupdf.open(stream=pdf_bytes, filetype="pdf"))


def split_pages_into_chunks(
    pages: list[PageText],
    chunk_size: int = 1200,
    chunk_overlap: int = 200,
) -> list[PageChunk]:
    """Split each page using LangChain RecursiveCharacterTextSplitter while preserving page_number."""
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )

    chunks: list[PageChunk] = []
    running_index = 0

    for page in pages:
        splits = splitter.split_text(page.text)
        for text in splits:
            stripped = text.strip()
            if not stripped:
                continue
            chunks.append(
                PageChunk(
                    page_number=page.page_number,
                    chunk_index=running_index,
                    content=stripped,
                )
            )
            running_index += 1

    return chunks
