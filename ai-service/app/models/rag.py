"""RAG 知识库问答相关的数据模型。"""
from typing import Any, Optional

from pydantic import BaseModel, field_validator

from app.models.chat import LlmConfig, Message
from app.models.memory import MemoryReference


class RagChatRequest(BaseModel):
    """RAG 问答请求体，由 Go 后端透传给 AI 服务。"""

    session_id: str
    kb_id: str  # 目标知识库 ID。
    question: str  # 用户本轮问题。
    top_k: int = 4  # 检索返回的来源切片数量。
    stream: bool = True
    temperature: float = 0.3  # RAG 问答默认低温度，优先保证答案稳定。
    model: Optional[str] = None
    llm_config: Optional[LlmConfig] = None  # 按请求覆盖模型提供方配置。
    enable_web_search: bool = False
    # 多轮上下文仅参与生成阶段，检索仍只使用本轮 question。
    history: list[Message] = []
    # 会话级系统提示词，与 RAG 引用规则共同注入生成阶段。
    system_prompt: Optional[str] = None
    memory_context: list[MemoryReference] = []
    active_versions: dict[str, int]

    @field_validator("active_versions")
    @classmethod
    def validate_active_versions(cls, value: dict[str, int]) -> dict[str, int]:
        if any(version <= 0 for version in value.values()):
            raise ValueError("active versions must be positive")
        return value


class SourceDocument(BaseModel):
    """命中的来源切片，用于 SSE sources 帧和前端引用展示。"""

    document_id: str
    file_name: str
    content: str
    score: float  # 向量相似度、关键词排名分或 RRF 融合分。
    chunk_id: Optional[str] = None  # 跨 pgvector 与 MeiliSearch 对齐同一切片。
    page_no: Optional[int] = None
    sheet_name: Optional[str] = None
    section_title: Optional[str] = None
    start_offset: Optional[int] = None
    end_offset: Optional[int] = None
    token_count: Optional[int] = None
    quote: Optional[str] = None
    source_kind: str = "text"
    entities: list[str] = []
    relations: list[dict[str, Any]] = []
    rerank_score: Optional[float] = None  # rerank 精排后的展示分。
    cited: bool = False  # 是否被答案实际引用，用于前端高亮。
    source_type: str = "local"  # local/web，用于区分本地知识库与联网搜索来源。
