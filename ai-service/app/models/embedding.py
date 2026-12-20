"""文档嵌入相关的数据模型。"""
from typing import Any, Optional

from pydantic import BaseModel, Field, model_validator


class EmbeddingBuildRequest(BaseModel):
    """构建嵌入索引的请求体。"""
    kb_id: str
    document_id: str
    file_path: str           # MinIO 对象路径
    file_name: str
    operation_id: str = Field(min_length=1)
    content_version: int = Field(gt=0)
    fencing_token: int = Field(gt=0)
    chunk_size: int = 500    # 切片大小
    chunk_overlap: int = 50  # 切片重叠长度


class EmbeddingBuildResponse(BaseModel):
    """构建嵌入索引的响应体。"""
    document_id: str
    chunk_count: int         # 生成的切片数量
    status: str              # success | failed
    space_id: Optional[str] = None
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
    start_offset: Optional[int] = None
    end_offset: Optional[int] = None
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
    operation_id: Optional[str] = None
    fencing_token: Optional[int] = Field(default=None, gt=0)
    content_version: Optional[int] = Field(default=None, gt=0)
    delete_all_versions: bool = True

    @model_validator(mode="after")
    def validate_delete_scope(self):
        if self.document_id is None:
            if (
                self.operation_id is not None
                or self.fencing_token is not None
                or self.content_version is not None
            ):
                raise ValueError("KB delete must not include document operation fields")
            if not self.delete_all_versions:
                raise ValueError("KB delete must delete all versions")
            return self
        if not self.operation_id or self.fencing_token is None:
            raise ValueError("document delete requires operation_id and fencing_token")
        if self.delete_all_versions and self.content_version is not None:
            raise ValueError("all-version delete must not include content_version")
        if not self.delete_all_versions and self.content_version is None:
            raise ValueError("version delete requires content_version")
        return self
