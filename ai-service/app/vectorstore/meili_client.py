"""MeiliSearch 关键词索引客户端，用于 RAG 混合检索。"""
from __future__ import annotations

import asyncio
from dataclasses import asdict, dataclass, field
from functools import lru_cache
from hashlib import sha256
from typing import Any, Optional

import httpx

from app.config.settings import settings
from app.models.rag import SourceDocument


@dataclass(frozen=True)
class MeiliChunk:
    """写入 MeiliSearch 的知识库切片结构。"""

    id: str = field(init=False)
    kb_id: str
    document_id: str
    chunk_id: str
    chunk_index: int
    file_name: str
    content: str
    page_no: Optional[int] = None
    sheet_name: Optional[str] = None
    section_title: Optional[str] = None
    start_offset: int = 0
    end_offset: int = 0
    token_count: int = 0
    quote: str = ""
    source_kind: str = "text"
    content_version: int = 1
    operation_id: str = ""
    fencing_token: int = 0
    entities: Optional[list[str]] = None
    relations: Optional[list[dict[str, Any]]] = None

    def __post_init__(self) -> None:
        # Meili 主键不接受冒号。独立派生主键，保留业务 chunk_id 供融合、引用和图检索使用。
        key = sha256(f"{self.kb_id}\0{self.chunk_id}".encode()).hexdigest()
        object.__setattr__(self, "id", key)


def _headers() -> dict[str, str]:
    """构造认证头；未配置 master key 时使用无认证本地模式。"""
    if not settings.meilisearch_master_key:
        return {}
    return {"Authorization": f"Bearer {settings.meilisearch_master_key}"}


def _base_url() -> str:
    """返回去掉尾部斜杠的 MeiliSearch 服务地址。"""
    return settings.meilisearch_url.rstrip("/")


def _index_url(path: str = "") -> str:
    """拼出当前知识库切片索引的 API 地址。"""
    suffix = f"/{path.lstrip('/')}" if path else ""
    return f"{_base_url()}/indexes/{settings.meilisearch_index}{suffix}"


def _escape_filter_value(value: str) -> str:
    """转义 MeiliSearch filter 字符串值中的反斜杠和单引号。"""
    return value.replace("\\", "\\\\").replace("'", "\\'")


def _filter_eq(field: str, value: str) -> str:
    """生成安全的等值过滤表达式。"""
    return f"{field} = '{_escape_filter_value(value)}'"


@lru_cache(maxsize=1)
def _ensure_index_cache_key() -> str:
    """缓存索引名，避免每次调用都重复初始化索引配置。"""
    return settings.meilisearch_index


def _task_uid(response: httpx.Response) -> int | None:
    task_uid = response.json().get("taskUid")
    return int(task_uid) if task_uid is not None else None


async def _wait_for_task(
    client: httpx.AsyncClient,
    task_uid: int | None,
) -> None:
    if task_uid is None:
        return
    loop = asyncio.get_running_loop()
    deadline = loop.time() + settings.meilisearch_timeout
    while True:
        response = await client.get(f"{_base_url()}/tasks/{task_uid}")
        response.raise_for_status()
        task = response.json()
        status = task.get("status")
        if status == "succeeded":
            return
        if status == "failed":
            error = task.get("error") or "unknown error"
            if isinstance(error, dict):
                error = error.get("message") or str(error)
            raise RuntimeError(f"MeiliSearch task failed: {error}")
        if loop.time() >= deadline:
            raise TimeoutError(f"MeiliSearch task {task_uid} timed out")
        await asyncio.sleep(0.05)


async def _ensure_index(client: httpx.AsyncClient) -> None:
    """确保索引存在，并配置过滤字段与搜索字段。"""
    _ensure_index_cache_key()
    try:
        response = await client.get(_index_url())
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code != 404:
            raise
        response = await client.post(
            f"{_base_url()}/indexes",
            json={"uid": settings.meilisearch_index, "primaryKey": "id"},
        )
        response.raise_for_status()
        await _wait_for_task(client, _task_uid(response))

    response = await client.put(
        _index_url("/settings/filterable-attributes"),
        json=["kb_id", "document_id", "content_version"],
    )
    response.raise_for_status()
    await _wait_for_task(client, _task_uid(response))
    response = await client.put(
        _index_url("/settings/searchable-attributes"),
        json=["content", "file_name", "sheet_name", "section_title"],
    )
    response.raise_for_status()
    await _wait_for_task(client, _task_uid(response))


async def upsert_chunks(chunks: list[MeiliChunk]) -> None:
    """批量写入或更新知识库切片。"""
    if not chunks:
        return
    async with httpx.AsyncClient(
        headers=_headers(),
        timeout=settings.meilisearch_timeout,
    ) as client:
        await _ensure_index(client)
        response = await client.post(
            _index_url("/documents"),
            json=[asdict(chunk) for chunk in chunks],
        )
        response.raise_for_status()
        await _wait_for_task(client, _task_uid(response))


async def delete_by_document(kb_id: str, document_id: str) -> None:
    """删除单个文档在关键词索引中的全部切片。"""
    delete_filter = f"{_filter_eq('kb_id', kb_id)} AND {_filter_eq('document_id', document_id)}"
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.meilisearch_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/documents/delete"), json={"filter": delete_filter})
        response.raise_for_status()
        await _wait_for_task(client, _task_uid(response))


async def _index_exists(client: httpx.AsyncClient) -> bool:
    response = await client.get(_index_url())
    if response.status_code == 404:
        return False
    response.raise_for_status()
    return True


async def delete_by_document_version(
    kb_id: str,
    document_id: str,
    content_version: int,
) -> None:
    """精确删除一个文档版本的关键词切片。"""
    delete_filter = (
        f"{_filter_eq('kb_id', kb_id)} AND "
        f"{_filter_eq('document_id', document_id)} AND "
        f"content_version = {content_version}"
    )
    async with httpx.AsyncClient(
        headers=_headers(),
        timeout=settings.meilisearch_timeout,
    ) as client:
        if not await _index_exists(client):
            return
        response = await client.post(
            _index_url("/documents/delete"),
            json={"filter": delete_filter},
        )
        response.raise_for_status()
        await _wait_for_task(client, _task_uid(response))


async def delete_by_kb(kb_id: str) -> None:
    """删除整个知识库在关键词索引中的全部切片。"""
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.meilisearch_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/documents/delete"), json={"filter": _filter_eq("kb_id", kb_id)})
        response.raise_for_status()
        await _wait_for_task(client, _task_uid(response))


def _active_filter(
    kb_id: str,
    batch: list[tuple[str, int]],
) -> str:
    pairs = []
    for document_id, version in batch:
        version_filter = f"content_version = {version}"
        if version == 1:
            version_filter = (
                "(content_version = 1 OR content_version NOT EXISTS)"
            )
        pairs.append(
            f"({_filter_eq('document_id', document_id)} AND {version_filter})"
        )
    return f"{_filter_eq('kb_id', kb_id)} AND ({' OR '.join(pairs)})"


async def search_chunks(
    kb_id: str,
    query: str,
    top_k: int,
    active_versions: dict[str, int],
    batch_size: int = 64,
) -> list[SourceDocument]:
    """按关键词检索 MySQL 指定的 active document versions。"""
    if top_k <= 0 or not active_versions:
        return []
    pairs = sorted(active_versions.items())
    hits = []
    async with httpx.AsyncClient(
        headers=_headers(),
        timeout=settings.meilisearch_timeout,
    ) as client:
        await _ensure_index(client)
        for start in range(0, len(pairs), batch_size):
            payload = {
                "q": query,
                "limit": top_k,
                "showRankingScore": True,
                "filter": _active_filter(
                    kb_id,
                    pairs[start:start + batch_size],
                ),
                "attributesToRetrieve": [
                    "document_id", "content_version", "file_name", "content",
                    "chunk_id", "chunk_index", "page_no", "sheet_name",
                    "section_title", "start_offset", "end_offset",
                    "token_count", "quote", "source_kind", "entities",
                    "relations",
                ],
            }
            response = await client.post(_index_url("/search"), json=payload)
            response.raise_for_status()
            hits.extend(response.json().get("hits") or [])

    sources: list[SourceDocument] = []
    seen = set()
    hits.sort(key=lambda hit: (-float(hit.get("_rankingScore") or 0),
                               str(hit.get("document_id")), str(hit.get("chunk_id"))))
    for hit in hits:
        document_id = str(hit.get("document_id", ""))
        stored_version = hit.get("content_version")
        normalized_version = 1 if stored_version is None else stored_version
        if active_versions.get(document_id) != normalized_version:
            continue
        chunk_id = str(hit.get("chunk_id") or hit.get("id") or "")
        if chunk_id in seen:
            continue
        seen.add(chunk_id)
        sources.append(
            SourceDocument(
                document_id=document_id,
                file_name=str(hit.get("file_name", "")),
                content=str(hit.get("content", "")),
                score=float(hit.get("_rankingScore", round(1.0 / (len(sources) + 1), 4))),
                chunk_id=chunk_id,
                page_no=hit.get("page_no"),
                sheet_name=hit.get("sheet_name"),
                section_title=hit.get("section_title"),
                start_offset=hit.get("start_offset"),
                end_offset=hit.get("end_offset"),
                token_count=hit.get("token_count"),
                quote=hit.get("quote"),
                source_kind=str(hit.get("source_kind") or "text"),
                entities=hit.get("entities") or [],
                relations=hit.get("relations") or [],
            )
        )
        if len(sources) >= top_k:
            break
    return sources
