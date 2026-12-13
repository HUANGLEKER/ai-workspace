"""LLM 提供方抽象。

通过 LangChain 封装 OpenAI 兼容的对话模型与嵌入模型。客户端实例使用 lru_cache
缓存，避免每次请求重复创建连接；对话与嵌入可指向不同提供商（见 settings）。
"""
from functools import lru_cache
from urllib.parse import urlsplit
from pydantic import SecretStr
from langchain_openai import ChatOpenAI, OpenAIEmbeddings
from app.config.settings import settings

_PLACEHOLDER_KEYS = {"sk-xxx", "your-api-key", "your_api_key", "changeme"}


def _is_missing_secret(value: str) -> bool:
    normalized = (value or "").strip()
    return not normalized or normalized.lower() in _PLACEHOLDER_KEYS


def _resolved_embedding_config() -> tuple[str, str, str]:
    """解析并校验嵌入配置，避免把 SDK 原始凭证错误暴露给调用链。"""
    api_key = settings.resolved_embedding_api_key.strip()
    api_base = settings.resolved_embedding_api_base.strip()
    model = settings.embedding_model.strip()
    if _is_missing_secret(api_key):
        raise ValueError("Embedding API Key 未配置，请设置 EMBEDDING_API_KEY 或 LLM_API_KEY")
    if not api_base:
        raise ValueError("Embedding API Base 未配置，请设置 EMBEDDING_API_BASE 或 LLM_API_BASE")
    if not model:
        raise ValueError("Embedding Model 未配置，请设置 EMBEDDING_MODEL")
    return api_key, api_base, model


@lru_cache(maxsize=16)
def _build_chat_llm(model: str, api_key: str, base_url: str, temperature: float) -> ChatOpenAI:
    """按 (model, key, base, temperature) 缓存构建客户端。

    缓存 key 含 api_key 明文，仅驻留进程内存，不落日志；lru_cache 上限防止
    key 轮换场景下客户端实例无限堆积。
    """
    return ChatOpenAI(
        model=model,
        temperature=temperature,
        api_key=SecretStr(api_key),
        base_url=base_url,
        streaming=True,
        timeout=settings.llm_timeout,
        max_retries=settings.llm_max_retries,
    )


def get_chat_llm(model: str | None = None, temperature: float = 0.7,
                 api_key: str | None = None, api_base: str | None = None, *, inherit_config: bool = True) -> ChatOpenAI:
    """获取对话 LLM 客户端。

    api_key/api_base 由请求级 llm_config 提供（多模型路由），必须成对提供。
    两者均未提供时使用 .env 全局配置，禁止混用外部地址与默认密钥。
    """
    from app.llm.run_context import config_context
    config = {}
    if inherit_config and api_key is None and api_base is None:
        config = config_context.get() or {}
    override_key = api_key or config.get("api_key")
    override_base = api_base or config.get("api_base")
    if bool(override_key) != bool(override_base):
        raise ValueError("模型配置必须同时提供 API Key 和 API Base")
    return _build_chat_llm(
        model=model or settings.llm_model,
        api_key=api_key or config.get("api_key") or settings.llm_api_key,
        base_url=api_base or config.get("api_base") or settings.llm_api_base,
        temperature=temperature,
    )


@lru_cache(maxsize=2)
def get_embeddings() -> OpenAIEmbeddings:
    """获取嵌入模型客户端（缓存）；使用 resolved_* 配置以支持独立的嵌入提供商。"""
    api_key, api_base, model = _resolved_embedding_config()
    # SiliconFlow accepts raw text. OpenAI token IDs use a different vocabulary
    # and would require downloading the OpenAI tokenizer on a cold start.
    siliconflow = urlsplit(api_base).hostname in {"api.siliconflow.cn", "api.siliconflow.com"}
    return OpenAIEmbeddings(
        check_embedding_ctx_length=not siliconflow,
        model_kwargs={"encoding_format": "float"} if siliconflow else {},
        model=model,
        api_key=SecretStr(api_key),
        base_url=api_base,
        timeout=settings.llm_timeout,
        max_retries=settings.llm_max_retries,
    )
