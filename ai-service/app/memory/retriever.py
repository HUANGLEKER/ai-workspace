"""Memory 语义向量写入、删除与召回。"""
from functools import lru_cache

from chromadb import Collection

from app.llm.provider import get_embeddings
from app.vectorstore.chroma_client import get_chroma_client
from app.models.memory import (
    MemoryBuildRequest,
    MemoryDeleteRequest,
    MemoryReference,
    MemorySearchRequest,
    MemorySearchResponse,
)

MEMORY_COLLECTION = "memory_center"


@lru_cache(maxsize=1)
def get_memory_collection() -> Collection:
    return get_chroma_client().get_or_create_collection(
        name=MEMORY_COLLECTION,
        metadata={"hnsw:space": "cosine"},
    )


async def build_memory(req: MemoryBuildRequest) -> dict:
    vector = (await get_embeddings().aembed_documents([req.content]))[0]
    metadata = {
        "memory_id": req.memory_id,
        "user_id": req.user_id,
        "memory_type": req.memory_type,
        "scope_type": req.scope_type,
        "scope_id": req.scope_id or 0,
        "title": req.title or "",
        "status": req.status,
    }
    get_memory_collection().upsert(
        ids=[f"memory_{req.memory_id}"],
        documents=[req.content],
        embeddings=[vector],
        metadatas=[metadata],
    )
    return {"memory_id": req.memory_id}


async def delete_memory(req: MemoryDeleteRequest) -> dict:
    get_memory_collection().delete(ids=[f"memory_{req.memory_id}"])
    return {"memory_id": req.memory_id}


def _where(req: MemorySearchRequest) -> dict:
    clauses: list[dict] = [{"user_id": req.user_id}, {"status": req.status}]
    scope = []
    if req.scope_type:
        scope.append({"scope_type": req.scope_type})
    if req.scope_id:
        scope.append({"scope_id": req.scope_id})
    if scope and req.include_global:
        clauses.append({"$or": [{"scope_type": "global"}, scope[0] if len(scope) == 1 else {"$and": scope}]})
    else:
        clauses.extend(scope)
    if req.memory_type:
        clauses.append({"memory_type": req.memory_type})
    return {"$and": clauses}


async def search_memory(req: MemorySearchRequest) -> MemorySearchResponse:
    if not req.query.strip():
        return MemorySearchResponse()
    query_vector = await get_embeddings().aembed_query(req.query)
    result = get_memory_collection().query(
        query_embeddings=[query_vector],
        n_results=max(1, req.top_k),
        where=_where(req),
    )
    ids = result.get("ids") or [[]]
    documents = result.get("documents") or [[]]
    metadatas = result.get("metadatas") or [[]]
    distances = result.get("distances") or [[]]
    memories: list[MemoryReference] = []
    for idx, _ in enumerate(ids[0]):
        meta = metadatas[0][idx] or {}
        distance = distances[0][idx] if idx < len(distances[0]) else 0
        memories.append(
            MemoryReference(
                memory_id=int(meta.get("memory_id") or 0),
                memory_type=str(meta.get("memory_type") or "preference"),
                scope_type=str(meta.get("scope_type") or "global"),
                scope_id=int(meta.get("scope_id") or 0),
                title=str(meta.get("title") or ""),
                content=documents[0][idx],
                score=max(0.0, 1.0 - float(distance)),
            )
        )
    return MemorySearchResponse(memories=memories)
