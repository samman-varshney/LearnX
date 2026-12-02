from app.config import settings
from app.db import get_db_conn


def estimate_tokens_from_texts(texts: list[str]) -> int:
    """Roughly estimate tokens (~4 characters per token) when provider usage metadata is absent."""
    if not texts:
        return 0
    return sum(max(1, len(t) // 4) for t in texts if t)


def log_ai_usage(
    *,
    user_id: str | None,
    call_type: str,
    feature: str,
    provider: str,
    model: str,
    status: str,
    fallback_count: int = 0,
    error_count: int = 0,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    estimated_tokens: int = 0,
    is_token_estimated: bool = True,
    duration_ms: int = 0,
    error_message: str | None = None,
) -> None:
    """Persist descriptive AI usage telemetry (both LLM and embedding calls) to PostgreSQL."""
    if not settings.database_url:
        return

    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO ai_usage_logs (
                        user_id, call_type, feature, provider, model, status,
                        fallback_count, error_count, prompt_tokens, completion_tokens,
                        estimated_tokens, is_token_estimated, duration_ms, error_message
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        user_id or None,
                        call_type,
                        feature,
                        provider,
                        model,
                        status,
                        max(0, int(fallback_count)),
                        max(0, int(error_count)),
                        max(0, int(prompt_tokens)),
                        max(0, int(completion_tokens)),
                        max(0, int(estimated_tokens)),
                        bool(is_token_estimated),
                        max(0, int(duration_ms)),
                        error_message[:500] if error_message else None,
                    ),
                )
    except Exception as exc:
        print(f"[usage_logger] Failed to record AI usage log: {exc}")
