import logging

from app.config.settings import Settings, settings

logger = logging.getLogger("ai-service")


def runtime_ready(current_settings: Settings = settings) -> tuple[bool, str | None]:
    required: dict[str, str] = {
        "llm_api_key": current_settings.llm_api_key,
        "llm_api_base": current_settings.llm_api_base,
        "embedding_model": current_settings.embedding_model,
        "minio_endpoint": current_settings.minio_endpoint,
        "pgvector_dsn": current_settings.pgvector_dsn,
    }

    for name, value in required.items():
        if not value or value == "sk-xxx":
            return False, name
    return True, None


async def runtime_ready_async(current_settings: Settings = settings) -> tuple[bool, str | None]:
    ready, reason = runtime_ready(current_settings)
    if not ready:
        return False, reason
    from app.vectorstore.pgvector_repository import get_pgvector_repository

    try:
        repo = get_pgvector_repository(current_settings)
        if not repo.is_open:
            return False, "pgvector_pool_closed"
        ok = await repo.ping()
        if not ok:
            return False, "pgvector_ping_failed"
    except Exception as exc:  # noqa: BLE001 - readiness must return sanitized failure
        logger.warning("pgvector readiness probe failed: %r", str(exc)[:200])
        return False, "pgvector_unreachable"
    return True, None
