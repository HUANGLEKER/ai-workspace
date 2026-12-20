"""Memory Center 内部接口模型。"""
from typing import Any, Optional

from pydantic import BaseModel, Field


class Message(BaseModel):
    role: str
    content: str


class LlmConfig(BaseModel):
    api_base: str = ""
    api_key: str = ""


class MemoryReference(BaseModel):
    memory_id: int
    memory_type: str = "preference"
    scope_type: str = "global"
    scope_id: Optional[int] = None
    title: Optional[str] = None
    content: str
    score: float = 1.0


class ExtractedMemory(BaseModel):
    type: str = "preference"
    title: Optional[str] = None
    content: str
    confidence: float = 1.0


class MemoryExtractRequest(BaseModel):
    user_id: int
    scope_type: str = "global"
    scope_id: Optional[int] = None
    source_type: Optional[str] = None
    source_id: Optional[int] = None
    messages: list[Any]
    model: Optional[str] = None
    llm_config: Optional[LlmConfig] = None


class MemoryExtractResponse(BaseModel):
    memories: list[ExtractedMemory] = []


class MemoryBuildRequest(BaseModel):
    memory_id: int
    user_id: int
    memory_type: str
    scope_type: str
    scope_id: Optional[int] = None
    title: Optional[str] = None
    content: str
    status: int = 1
    revision: int = Field(default=1, ge=1)


class MemoryDeleteRequest(BaseModel):
    memory_id: int
    user_id: Optional[int] = None
    revision: Optional[int] = Field(default=None, ge=1)


class MemorySearchRequest(BaseModel):
    include_global: bool = False
    user_id: int
    query: str
    scope_type: Optional[str] = None
    scope_id: Optional[int] = None
    memory_type: Optional[str] = None
    status: int = 1
    top_k: int = 5


class MemorySearchResponse(BaseModel):
    memories: list[MemoryReference] = []
