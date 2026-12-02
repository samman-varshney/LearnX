import json
import time
from app.config import Settings, resolve_provider_credentials, settings
from app.db import get_db_conn

_RUNTIME_CACHE_TTL_SEC = 15.0
_runtime_cache: dict = {"value": None, "expires_at": 0.0}


def build_settings_with_overrides(
    base_settings: Settings,
    *,
    llm_provider: str,
    llm_model: str,
    llm_fallback_models: list[str],
) -> Settings:
    """Create a Settings copy with DB-configured LLM provider/model/fallbacks and env credentials."""
    normalized_provider = (llm_provider or base_settings.llm_provider).strip().lower()
    api_key, base_url = resolve_provider_credentials(normalized_provider, base_settings)
    return base_settings.model_copy(
        update={
            "llm_provider": normalized_provider,
            "llm_model": (llm_model or base_settings.llm_model).strip(),
            "llm_fallback_models": [m.strip() for m in llm_fallback_models if str(m).strip()],
            "llm_api_key": api_key,
            "llm_base_url": base_url,
        }
    )


def get_runtime_settings() -> tuple[Settings, str]:
    """
    Load active LLM provider/model/fallback configuration from PostgreSQL system_ai_config.
    Returns (effective_settings, source) where source is 'database' or 'env'.
    Uses a short 15s TTL cache to avoid redundant DB round-trips per request.
    """
    if not settings.database_url:
        return settings, "env"

    now = time.monotonic()
    cached = _runtime_cache.get("value")
    if cached is not None and now < _runtime_cache.get("expires_at", 0.0):
        return cached

    try:
        with get_db_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT llm_provider, llm_model, llm_fallback_models
                    FROM system_ai_config
                    WHERE id = 1
                    """
                )
                row = cur.fetchone()
        if not row:
            return settings, "env"

        provider, model, raw_fallbacks = row
        if isinstance(raw_fallbacks, str):
            fallbacks = json.loads(raw_fallbacks)
        elif isinstance(raw_fallbacks, list):
            fallbacks = [str(x) for x in raw_fallbacks]
        else:
            fallbacks = []

        effective = build_settings_with_overrides(
            settings,
            llm_provider=provider,
            llm_model=model,
            llm_fallback_models=fallbacks,
        )
        result = (effective, "database")
        _runtime_cache["value"] = result
        _runtime_cache["expires_at"] = now + _RUNTIME_CACHE_TTL_SEC
        return result
    except Exception as exc:
        print(f"[runtime_config] Using env fallback (DB config unavailable): {exc}")
        return settings, "env"
