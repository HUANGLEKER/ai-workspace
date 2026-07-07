"""AI 服务全局配置。"""
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# 将 .env 固定到 ai-service 根目录，避免从仓库根目录启动时读不到配置。
_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",  # 忽略 .env 中未声明的额外变量。
    )

    # Chat LLM 配置，用于对话、Agent 推理和工作流执行。
    llm_provider: str = "openai"
    llm_api_key: str = "sk-xxx"
    llm_api_base: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"
    # 限制单次上游 LLM 请求的阻塞时长，避免拖垮 SSE 流。
    llm_timeout: float = 60.0
    llm_max_retries: int = 2

    # Embedding 可独立于 Chat LLM 配置；留空时回退到 LLM_*。
    embedding_api_key: str = ""
    embedding_api_base: str = ""
    embedding_model: str = "text-embedding-3-small"

    # Rerank 用于召回后精排；关闭时退化为纯召回结果。
    rerank_enabled: bool = False
    rerank_model: str = "BAAI/bge-reranker-v2-m3"
    rerank_api_key: str = ""
    rerank_api_base: str = ""
    # 精排前的候选召回数量，最终仍按请求 top_k 截断。
    rerank_recall_k: int = 20

    @property
    def resolved_rerank_api_key(self) -> str:
        """Rerank Key 未单独配置时回退到 Embedding Key。"""
        return self.rerank_api_key or self.resolved_embedding_api_key

    @property
    def resolved_rerank_api_base(self) -> str:
        """Rerank Base 未单独配置时回退到 Embedding Base。"""
        return self.rerank_api_base or self.resolved_embedding_api_base

    @property
    def resolved_embedding_api_key(self) -> str:
        """Embedding Key 未单独配置时回退到 Chat LLM Key。"""
        return self.embedding_api_key or self.llm_api_key

    @property
    def resolved_embedding_api_base(self) -> str:
        """Embedding Base 未单独配置时回退到 Chat LLM Base。"""
        return self.embedding_api_base or self.llm_api_base

    # Redis：AI 服务使用 DB 1，Go 后端使用 DB 0，避免键空间冲突。
    redis_host: str = "localhost"
    redis_port: int = 6379
    redis_password: str = ""
    redis_db: int = 1

    # ChromaDB 向量库，集合名由 prefix + kb_id 组成。
    chroma_host: str = "localhost"
    chroma_port: int = 8000
    chroma_collection_prefix: str = "ai_workspace"

    # MeiliSearch 负责关键词召回，供 Hybrid Search 与 RRF 融合使用。
    meilisearch_url: str = "http://localhost:7700"
    meilisearch_master_key: str = ""
    meilisearch_index: str = "ai_workspace_kb_chunks"
    hybrid_search_enabled: bool = True
    # RRF 融合常量，值越大越弱化排名位置差异。
    hybrid_rrf_k: int = 60

    # Enterprise OCR：默认开启；使用硅基流动 DeepSeek-OCR API，失败时仍保持 fail-open。
    ocr_enabled: bool = True
    ocr_provider: str = "deepseek-ocr"
    ocr_api_key: str = ""
    ocr_api_base: str = "https://api.siliconflow.cn/v1"
    ocr_model: str = "deepseek-ai/DeepSeek-OCR"
    ocr_timeout: float = 60.0


    # Enterprise Graph RAG：Neo4j 可选增强；MySQL entity/relation 仍由 Go 侧持久化。
    graph_store_enabled: bool = False
    graph_retrieval_enabled: bool = False
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_username: str = "neo4j"
    neo4j_password: str = "neo4j-password"
    neo4j_database: str = "neo4j"

    # MinIO 对象存储，嵌入管道从这里读取文档原文。
    minio_endpoint: str = "localhost:9000"
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_bucket: str = "ai-workspace"
    minio_secure: bool = False

    # 联网搜索配置，作为 Chat/RAG 的可选外部召回来源。
    web_search_provider: str = "duckduckgo"
    web_search_api_key: str = ""
    web_search_timeout: float = 10.0
    web_search_max_results: int = 5
    web_search_max_content: int = 1500

    # OpenTelemetry 采集端点；留空时保持 no-op。
    tracing_endpoint: str = ""
    tracing_service_name: str = "ai-service"

    # FastAPI 服务自身监听配置。
    app_host: str = "0.0.0.0"
    app_port: int = 8001
    app_debug: bool = True

    # 逗号分隔的 CORS 来源列表。
    cors_origins: str = "*"

    @property
    def cors_origin_list(self) -> list[str]:
        """将逗号分隔的 CORS 来源解析为列表。"""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


# 全局配置单例，供各模块直接导入。
settings = Settings()
