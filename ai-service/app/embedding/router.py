"""嵌入路由：构建文档索引，并同步删除向量索引与关键词索引。"""
from fastapi import APIRouter

from app.config.settings import settings
from app.embedding.service import build_embedding
from app.graphstore.neo4j_store import build_graph_store_from_settings
from app.models.embedding import EmbeddingBuildRequest, EmbeddingDeleteRequest
from app.utils.response import Result
from app.vectorstore.chroma_client import (
    delete_by_document as delete_vectors_by_document,
    delete_by_document_version as delete_vectors_by_document_version,
    delete_collection,
)
from app.vectorstore.meili_client import (
    delete_by_document as delete_keyword_by_document,
    delete_by_document_version as delete_keyword_by_document_version,
    delete_by_kb as delete_keyword_by_kb,
)

router = APIRouter(prefix="/embedding", tags=["Embedding"])


@router.post("/build", response_model=Result)
async def build(req: EmbeddingBuildRequest):
    """构建单个文档的嵌入索引和关键词索引。"""
    result = await build_embedding(req)
    return Result.ok(data=result.model_dump())


@router.delete("/delete", response_model=Result)
async def delete(req: EmbeddingDeleteRequest):
    """删除索引：指定文档时删单文档，否则删除整个知识库。"""
    graph_store = build_graph_store_from_settings(settings)
    try:
        if req.document_id is None:
            delete_collection(req.kb_id)
            await delete_keyword_by_kb(req.kb_id)
            graph_store.delete_kb(req.kb_id)
        elif req.delete_all_versions:
            delete_vectors_by_document(req.kb_id, req.document_id)
            await delete_keyword_by_document(req.kb_id, req.document_id)
            graph_store.delete_document_versions(
                kb_id=req.kb_id,
                document_id=req.document_id,
                content_version=None,
            )
        else:
            delete_vectors_by_document_version(
                req.kb_id,
                req.document_id,
                req.content_version,
            )
            await delete_keyword_by_document_version(
                req.kb_id,
                req.document_id,
                req.content_version,
            )
            graph_store.delete_document_versions(
                kb_id=req.kb_id,
                document_id=req.document_id,
                content_version=req.content_version,
            )
    finally:
        graph_store.close()
    return Result.ok()
