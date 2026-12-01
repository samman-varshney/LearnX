from abc import ABC, abstractmethod
from typing import Any, Callable
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from app.config import Settings, settings


class BaseEmbeddingProvider(ABC):
    """Abstract embedding provider producing fixed-dimension vectors for pgvector."""

    provider_name: str = "base"

    def __init__(self, app_settings: Settings):
        self.settings = app_settings

    @abstractmethod
    def is_configured(self) -> bool:
        """Return True if required credentials/endpoints for embeddings are present."""

    @abstractmethod
    def embed_documents(self, texts: list[str], output_dim: int) -> list[list[float]]:
        """Embed a batch of document texts into vectors of length output_dim."""

    @abstractmethod
    def embed_query(self, text: str, output_dim: int) -> list[float]:
        """Embed a single query string into a vector of length output_dim."""


class GeminiEmbeddingProvider(BaseEmbeddingProvider):
    provider_name = "gemini"

    def is_configured(self) -> bool:
        return bool(self.settings.embedding_api_key)

    def _client(self) -> GoogleGenerativeAIEmbeddings:
        if not self.is_configured():
            raise RuntimeError("Embedding API key is not configured for provider 'gemini'.")
        return GoogleGenerativeAIEmbeddings(
            model=self.settings.embedding_model,
            google_api_key=self.settings.embedding_api_key,
        )

    def embed_documents(self, texts: list[str], output_dim: int) -> list[list[float]]:
        if not texts:
            return []
        return self._client().embed_documents(texts, output_dimensionality=output_dim)

    def embed_query(self, text: str, output_dim: int) -> list[float]:
        return self._client().embed_query(text, output_dimensionality=output_dim)


class OpenAICompatibleEmbeddingProvider(BaseEmbeddingProvider):
    def __init__(self, app_settings: Settings, provider_name: str = "openai"):
        super().__init__(app_settings)
        self.provider_name = provider_name

    def is_configured(self) -> bool:
        return bool(self.settings.embedding_api_key or self.settings.embedding_base_url)

    def _client(self, output_dim: int):
        if not self.is_configured():
            raise RuntimeError(
                f"Embedding provider '{self.provider_name}' is not configured."
            )
        try:
            from langchain_openai import OpenAIEmbeddings
        except ImportError as exc:
            raise RuntimeError(
                f"Embedding provider '{self.provider_name}' requires 'langchain-openai'."
            ) from exc

        kwargs: dict[str, Any] = {
            "model": self.settings.embedding_model,
            "api_key": self.settings.embedding_api_key or "not-required",
            "dimensions": output_dim,
        }
        if self.settings.embedding_base_url:
            kwargs["base_url"] = self.settings.embedding_base_url
        return OpenAIEmbeddings(**kwargs)

    def embed_documents(self, texts: list[str], output_dim: int) -> list[list[float]]:
        if not texts:
            return []
        return self._client(output_dim).embed_documents(texts)

    def embed_query(self, text: str, output_dim: int) -> list[float]:
        return self._client(output_dim).embed_query(text)


EmbeddingFactory = Callable[[Settings], BaseEmbeddingProvider]

_EMBEDDING_REGISTRY: dict[str, EmbeddingFactory] = {
    "gemini": lambda s: GeminiEmbeddingProvider(s),
    "openai": lambda s: OpenAICompatibleEmbeddingProvider(s, "openai"),
    "openai_compatible": lambda s: OpenAICompatibleEmbeddingProvider(s, "openai_compatible"),
    "ollama": lambda s: OpenAICompatibleEmbeddingProvider(s, "ollama"),
}


def get_embedding_provider(app_settings: Settings | None = None) -> BaseEmbeddingProvider:
    cfg = app_settings or settings
    key = (cfg.embedding_provider or "gemini").strip().lower()
    factory = _EMBEDDING_REGISTRY.get(key)
    if factory is None:
        supported = ", ".join(sorted(_EMBEDDING_REGISTRY.keys()))
        raise ValueError(
            f"Unsupported EMBEDDING_PROVIDER '{key}'. Supported providers: {supported}"
        )
    return factory(cfg)


def _validate_dimensions(vectors: list[list[float]], expected_dim: int) -> None:
    for vec in vectors:
        if len(vec) != expected_dim:
            raise ValueError(
                f"Expected embedding dimension {expected_dim}, got {len(vec)}."
            )


def embed_texts(texts: list[str], app_settings: Settings | None = None) -> list[list[float]]:
    if not texts:
        return []
    cfg = app_settings or settings
    vectors = get_embedding_provider(cfg).embed_documents(texts, cfg.embedding_dim)
    _validate_dimensions(vectors, cfg.embedding_dim)
    return vectors


def embed_query(text: str, app_settings: Settings | None = None) -> list[float]:
    cfg = app_settings or settings
    vec = get_embedding_provider(cfg).embed_query(text, cfg.embedding_dim)
    _validate_dimensions([vec], cfg.embedding_dim)
    return vec
