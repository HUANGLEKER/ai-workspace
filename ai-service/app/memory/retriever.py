"""Memory 语义向量写入、删除与召回（pgvector）。"""
from app.config.settings import settings
from app.llm.provider import get_embeddings
from app.models.memory import (
    MemoryBuildRequest,
    MemoryDeleteRequest,
    MemorySearchRequest,
    MemorySearchResponse,
)
from app.vectorstore.pgvector_repository import (
    get_pgvector_repository,
    resolve_embedding_provider,
    resolve_embedding_space_id,
)


async def build_memory(req: MemoryBuildRequest) -> dict:
    vector = (await get_embeddings().aembed_documents([req.content]))[0]
    repo = get_pgvector_repository(settings)
    provider = resolve_embedding_provider(settings)
    space_id = resolve_embedding_space_id(
        len(vector),
        current_settings=settings,
        provider=provider,
    )
    await repo.upsert_memory(
        space_id=space_id,
        provider=provider,
        model=settings.embedding_model,
        memory_id=req.memory_id,
        user_id=req.user_id,
        scope_type=req.scope_type,
        scope_id=req.scope_id or 0,
        memory_type=req.memory_type,
        status=req.status,
        title=req.title or "",
        content=req.content,
        embedding=vector,
        preprocessing_version=settings.pgvector_preprocessing_version,
        revision=req.revision,
    )
    return {"memory_id": req.memory_id}


async def delete_memory(req: MemoryDeleteRequest) -> dict:
    repo = get_pgvector_repository(settings)
    await repo.delete_memory(req.memory_id, user_id=req.user_id, revision=req.revision)
    return {"memory_id": req.memory_id}


async def search_memory(req: MemorySearchRequest) -> MemorySearchResponse:
    if not req.query.strip():
        return MemorySearchResponse()
    query_vector = await get_embeddings().aembed_query(req.query)
    repo = get_pgvector_repository(settings)
    space_id = resolve_embedding_space_id(len(query_vector), current_settings=settings)
    memories = await repo.search_memory(
        user_id=req.user_id,
        query_embedding=query_vector,
        top_k=max(1, req.top_k),
        status=req.status,
        scope_type=req.scope_type,
        scope_id=req.scope_id,
        memory_type=req.memory_type,
        include_global=req.include_global,
        space_id=space_id,
        current_settings=settings,
    )
    return MemorySearchResponse(memories=memories)
