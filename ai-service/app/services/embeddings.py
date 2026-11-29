from langchain_google_genai import GoogleGenerativeAIEmbeddings
from app.config import settings


def get_embeddings_client() -> GoogleGenerativeAIEmbeddings:
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in ai-service.")
    return GoogleGenerativeAIEmbeddings(
        model=settings.gemini_embed_model,
        google_api_key=settings.gemini_api_key,
    )


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    client = get_embeddings_client()
    vectors = client.embed_documents(
        texts,
        output_dimensionality=settings.embedding_dim,
    )
    for vec in vectors:
        if len(vec) != settings.embedding_dim:
            raise ValueError(
                f"Expected embedding dimension {settings.embedding_dim}, got {len(vec)}."
            )
    return vectors


def embed_query(text: str) -> list[float]:
    client = get_embeddings_client()
    vec = client.embed_query(
        text,
        output_dimensionality=settings.embedding_dim,
    )
    if len(vec) != settings.embedding_dim:
        raise ValueError(
            f"Expected embedding dimension {settings.embedding_dim}, got {len(vec)}."
        )
    return vec
