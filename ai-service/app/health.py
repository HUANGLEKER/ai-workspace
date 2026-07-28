from app.config.settings import Settings, settings


def runtime_ready(current_settings: Settings = settings) -> tuple[bool, str | None]:
    required = {
        "llm_api_key": current_settings.llm_api_key,
        "llm_api_base": current_settings.llm_api_base,
        "embedding_model": current_settings.embedding_model,
        "chroma_host": current_settings.chroma_host,
        "minio_endpoint": current_settings.minio_endpoint,
    }
    for name, value in required.items():
        if not value or value == "sk-xxx":
            return False, name
    return True, None
