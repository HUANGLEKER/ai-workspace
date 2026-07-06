"""文档嵌入相关的数据模型。"""
from typing import Any, Optional

from pydantic import BaseModel


class EmbeddingBuildRequest(BaseModel):
    """构建嵌入索引的请求体。"""
    kb_id: str
    document_id: str
    file_path: str           # MinIO 对象路径
    file_name: str
    chunk_size: int = 500    # 切片大小
    chunk_overlap: int = 50  # 切片重叠长度


class EmbeddingBuildResponse(BaseModel):
    """构建嵌入索引的响应体。"""
    document_id: str
    chunk_count: int         # 生成的切片数量
    status: str              # success | failed
    chunks: list["ChunkMetadata"] = []
    entities: list["GraphEntity"] = []
    relations: list["GraphRelation"] = []


class ChunkMetadata(BaseModel):
    """单个知识库切片的精确引用元数据。"""

    document_id: str
    chunk_id: str
    chunk_index: int
    file_name: str
    page_no: Optional[int] = None
    sheet_name: Optional[str] = None
    section_title: Optional[str] = None
    start_offset: int = 0
    end_offset: int = 0
    token_count: int = 0
    quote: str = ""
    source_kind: str = "text"
    metadata: dict[str, Any] = {}


class GraphEntity(BaseModel):
    """从切片中抽取的轻量实体。"""

    name: str
    entity_type: str = "term"
    document_id: str
    chunk_id: str
    metadata: dict[str, Any] = {}


class GraphRelation(BaseModel):
    """从切片中抽取的轻量关系。"""

    source: str
    target: str
    relation_type: str = "co_occurs"
    document_id: str
    chunk_id: str
    metadata: dict[str, Any] = {}


class EmbeddingDeleteRequest(BaseModel):
    """删除向量的请求体。"""
    kb_id: str
    document_id: Optional[str] = None  # 为 None 表示删除整个知识库集合
