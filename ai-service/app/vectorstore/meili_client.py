"""MeiliSearch 关键词索引客户端，用于 RAG 混合检索。"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from functools import lru_cache
from typing import Any, Optional

import httpx

from app.config.settings import settings
from app.models.rag import SourceDocument


@dataclass(frozen=True)
class MeiliChunk:
    """写入 MeiliSearch 的知识库切片结构。"""

    id: str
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
    entities: Optional[list[str]] = None
    relations: Optional[list[dict[str, Any]]] = None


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

    response = await client.put(_index_url("/settings/filterable-attributes"), json=["kb_id", "document_id"])
    response.raise_for_status()
    response = await client.put(_index_url("/settings/searchable-attributes"), json=["content", "file_name", "sheet_name", "section_title"])
    response.raise_for_status()


async def upsert_chunks(chunks: list[MeiliChunk]) -> None:
    """批量写入或更新知识库切片。"""
    if not chunks:
        return
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.web_search_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/documents"), json=[asdict(chunk) for chunk in chunks])
        response.raise_for_status()


async def delete_by_document(kb_id: str, document_id: str) -> None:
    """删除单个文档在关键词索引中的全部切片。"""
    delete_filter = f"{_filter_eq('kb_id', kb_id)} AND {_filter_eq('document_id', document_id)}"
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.web_search_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/documents/delete"), json={"filter": delete_filter})
        response.raise_for_status()


async def delete_by_kb(kb_id: str) -> None:
    """删除整个知识库在关键词索引中的全部切片。"""
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.web_search_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/documents/delete"), json={"filter": _filter_eq("kb_id", kb_id)})
        response.raise_for_status()


async def search_chunks(kb_id: str, query: str, top_k: int) -> list[SourceDocument]:
    """按关键词检索知识库切片，并转换为统一的 SourceDocument。"""
    if top_k <= 0:
        return []
    payload = {
        "q": query,
        "limit": top_k,
        "filter": _filter_eq("kb_id", kb_id),
        "attributesToRetrieve": [
            "document_id", "file_name", "content", "chunk_id", "chunk_index",
            "page_no", "sheet_name", "section_title", "start_offset", "end_offset",
            "token_count", "quote", "source_kind", "entities", "relations",
        ],
    }
    async with httpx.AsyncClient(headers=_headers(), timeout=settings.web_search_timeout) as client:
        await _ensure_index(client)
        response = await client.post(_index_url("/search"), json=payload)
        response.raise_for_status()
        hits = response.json().get("hits") or []

    sources: list[SourceDocument] = []
    for rank, hit in enumerate(hits):
        chunk_id = str(hit.get("chunk_id") or hit.get("id") or "")
        sources.append(
            SourceDocument(
                document_id=str(hit.get("document_id", "")),
                file_name=str(hit.get("file_name", "")),
                content=str(hit.get("content", "")),
                score=round(1.0 / (rank + 1), 4),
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
    return sources
