"""ChromaDB 向量库 HTTP 客户端封装。

每个知识库（kb_id）对应一个独立集合，集合名为 `{prefix}_{kb_id}`。
提供集合的获取/创建、按文档删除与整库删除等操作。
"""
from functools import lru_cache
import re
import chromadb
from chromadb.api import ClientAPI
from chromadb import Collection
from chromadb.errors import NotFoundError
from app.config.settings import settings
from app.models.rag import SourceDocument


def _parse_entities(value) -> list[str]:
    """解析 ChromaDB metadata 中压缩保存的实体列表。"""
    if not value:
        return []
    if isinstance(value, list):
        return [str(item) for item in value]
    return [item.strip() for item in str(value).split(",") if item.strip()]


def _parse_relations(value) -> list[dict[str, str]]:
    """解析 ChromaDB metadata 中压缩保存的关系列表。"""
    if not value:
        return []
    if isinstance(value, list):
        return [dict(item) for item in value if isinstance(item, dict)]
    relations: list[dict[str, str]] = []
    for item in str(value).split(";"):
        match = re.match(r"(.+?)->(.+?):(.+)", item.strip())
        if match:
            relations.append({"source": match.group(1), "target": match.group(2), "relation_type": match.group(3)})
    return relations


@lru_cache(maxsize=1)
def get_chroma_client() -> ClientAPI:
    """获取 ChromaDB HTTP 客户端单例。"""
    return chromadb.HttpClient(
        host=settings.chroma_host,
        port=settings.chroma_port,
    )


def _collection_name(kb_id: str) -> str:
    """由知识库 ID 拼出带前缀的集合名。"""
    return f"{settings.chroma_collection_prefix}_{kb_id}"


def get_or_create_collection(kb_id: str) -> Collection:
    """获取知识库对应集合，不存在则创建（使用余弦距离）。"""
    client = get_chroma_client()
    return client.get_or_create_collection(
        name=_collection_name(kb_id),
        metadata={"hnsw:space": "cosine"},
    )


def get_collection_if_exists(kb_id: str) -> Collection | None:
    """获取已有集合；明确不存在时返回 None，不创建集合。"""
    try:
        return get_chroma_client().get_collection(_collection_name(kb_id))
    except NotFoundError:
        return None


def _active_where(batch: list[tuple[str, int]]) -> dict:
    """构造 Chroma 严格 document/version 过滤条件。"""
    pairs = [
        {
            "$and": [
                {"document_id": {"$eq": document_id}},
                {"content_version": {"$eq": version}},
            ]
        }
        for document_id, version in batch
    ]
    return pairs[0] if len(pairs) == 1 else {"$or": pairs}


def _is_active(metadata: dict, versions: dict[str, int]) -> bool:
    # 仅旧版切片实际缺少版本字段时视为 v1。不能用另一轮查询的快照猜测版本。
    version = metadata.get("content_version", 1)
    return type(version) is int and versions.get(str(metadata.get("document_id", ""))) == version


def _query_sources(
    collection: Collection,
    query_embedding: list[float],
    n_results: int,
    where: dict,
    versions: dict[str, int],
    ids: list[str] | None = None,
) -> tuple[list[SourceDocument], bool]:
    results = collection.query(
        query_embeddings=[query_embedding],
        n_results=n_results,
        where=where,
        ids=ids,
        include=["documents", "metadatas", "distances"],
    )
    documents = (results.get("documents") or [[]])[0]
    metadatas = (results.get("metadatas") or [[]])[0]
    distances = (results.get("distances") or [[]])[0]
    sources = []
    for document, metadata, distance in zip(
        documents,
        metadatas,
        distances,
        strict=True,
    ):
        metadata = metadata or {}
        if not _is_active(metadata, versions):
            continue
        sources.append(
            SourceDocument(
                document_id=str(metadata.get("document_id", "")),
                file_name=str(metadata.get("file_name", "")),
                content=str(document),
                score=round(1 - float(distance), 4),
                chunk_id=str(metadata.get("chunk_id", "")),
                page_no=metadata.get("page_no"),
                sheet_name=metadata.get("sheet_name"),
                section_title=metadata.get("section_title"),
                start_offset=metadata.get("start_offset"),
                end_offset=metadata.get("end_offset"),
                token_count=metadata.get("token_count"),
                quote=metadata.get("quote"),
                source_kind=str(metadata.get("source_kind") or "text"),
                entities=_parse_entities(metadata.get("entities")),
                relations=_parse_relations(metadata.get("relations")),
            )
        )
    # 候选被未发布的重建版本挤出 top_k 时，才需要额外定位可读的 legacy 切片。
    return sources, len(documents) == n_results and len(sources) < n_results


def query_active_versions(
    kb_id: str,
    query_embedding: list[float],
    active_versions: dict[str, int],
    top_k: int,
    batch_size: int = 64,
) -> list[SourceDocument]:
    """只查询 MySQL 指定的 active document versions，兼容 legacy v1。"""
    if not active_versions or top_k <= 0:
        return []
    collection = get_collection_if_exists(kb_id)
    if collection is None:
        return []

    sources: list[SourceDocument] = []
    strict = [(document_id, version) for document_id, version in active_versions.items() if version > 1]
    for start in range(0, len(strict), batch_size):
        batch = strict[start:start + batch_size]
        hits, _ = _query_sources(collection, query_embedding, top_k, _active_where(batch), dict(batch))
        sources.extend(hits)

    legacy = [document_id for document_id, version in active_versions.items() if version == 1]
    for start in range(0, len(legacy), batch_size):
        documents = legacy[start:start + batch_size]
        versions = dict.fromkeys(documents, 1)
        where = {"document_id": {"$in": documents}}
        hits, truncated = _query_sources(collection, query_embedding, top_k, where, versions)
        if not truncated:
            sources.extend(hits)
            continue
        # Chroma 无法直接过滤缺失字段。仅在重建挤占候选时按 ID 补查，
        # 每批仍只拉取 top_k 篇正文，并再次验证 query 返回的版本。
        found = collection.get(where=where, include=["metadatas"])
        ids = [
            chunk_id for chunk_id, metadata in zip(found["ids"], found["metadatas"], strict=True)
            if _is_active(metadata or {}, versions)
        ]
        for offset in range(0, len(ids), 1000):
            candidates = ids[offset:offset + 1000]
            hits, _ = _query_sources(
                collection, query_embedding, min(top_k, len(candidates)), where, versions, candidates
            )
            sources.extend(hits)

    sources.sort(key=lambda source: source.score, reverse=True)
    return sources[:top_k]


def delete_collection(kb_id: str) -> None:
    """删除整个知识库集合；集合不存在时静默忽略。"""
    client = get_chroma_client()
    try:
        client.delete_collection(_collection_name(kb_id))
    except NotFoundError:
        pass


def delete_by_document(kb_id: str, document_id: str) -> None:
    """按 document_id 删除已有集合中的全部文档版本。"""
    collection = get_collection_if_exists(kb_id)
    if collection is None:
        return
    collection.delete(where={"document_id": document_id})


def delete_by_document_version(
    kb_id: str,
    document_id: str,
    content_version: int,
) -> None:
    """精确删除一个文档版本，v1 同时兼容缺少版本字段的 legacy chunks。"""
    collection = get_collection_if_exists(kb_id)
    if collection is None:
        return
    found = collection.get(
        where={"document_id": document_id},
        include=["metadatas"],
    )
    ids = []
    for chunk_id, metadata in zip(
        found.get("ids", []),
        found.get("metadatas", []),
        strict=True,
    ):
        stored = metadata.get("content_version")
        if stored == content_version or (content_version == 1 and stored is None):
            ids.append(chunk_id)
    if ids:
        collection.delete(ids=ids)
