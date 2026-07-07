"""RAG 检索编排图。

本地图同时发起向量召回、关键词召回和可选联网搜索；
本地两路结果先用 RRF 融合，再与网页候选合并并按配置执行 rerank。
"""
import asyncio
import logging
import re
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from app.config.settings import settings
from app.graphstore.neo4j_store import build_graph_store_from_settings
from app.llm.provider import get_embeddings
from app.models.rag import RagChatRequest, SourceDocument
from app.rag.rerank import rerank
from app.utils.web_search import search_web_results
from app.vectorstore.chroma_client import get_or_create_collection
from app.vectorstore.meili_client import search_chunks

logger = logging.getLogger(__name__)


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


class RetrievalState(TypedDict, total=False):
    """检索图共享状态：各节点写入独立 key，merge 节点统一产出 sources。"""

    question: str
    kb_id: str
    top_k: int
    enable_web_search: bool
    local_docs: list[SourceDocument]
    graph_docs: list[SourceDocument]
    web_docs: list[SourceDocument]
    sources: list[SourceDocument]


def _source_key(source: SourceDocument) -> str:
    """生成来源切片去重键，优先使用跨索引一致的 chunk_id。"""
    if source.chunk_id:
        return source.chunk_id
    return f"{source.document_id}:{source.file_name}:{source.content[:120]}"


def _rrf_fuse(
    vector_docs: list[SourceDocument],
    keyword_docs: list[SourceDocument],
    top_k: int,
    rrf_k: int,
) -> list[SourceDocument]:
    """使用 RRF 融合向量召回与关键词召回的排名。"""
    by_key: dict[str, SourceDocument] = {}
    scores: dict[str, float] = {}

    # 同一切片可能来自两路召回，分数累加后自然提高排名。
    for docs in (vector_docs, keyword_docs):
        for rank, doc in enumerate(docs, start=1):
            key = _source_key(doc)
            by_key.setdefault(key, doc)
            scores[key] = scores.get(key, 0.0) + 1.0 / (rrf_k + rank)

    ordered = sorted(scores.items(), key=lambda item: item[1], reverse=True)[:top_k]
    fused: list[SourceDocument] = []
    for key, score in ordered:
        doc = by_key[key]
        doc.score = round(score, 6)
        fused.append(doc)
    return fused


async def _vector_recall(kb_id: str, question: str, recall_k: int) -> list[SourceDocument]:
    """从 ChromaDB 执行向量召回。"""
    embeddings = get_embeddings()
    query_vector = await embeddings.aembed_query(question)
    collection = get_or_create_collection(kb_id)
    results = collection.query(
        query_embeddings=[query_vector],  # type: ignore
        n_results=recall_k,
        include=["documents", "metadatas", "distances"],
    )

    sources: list[SourceDocument] = []
    documents = results.get("documents")
    if not documents or not documents[0]:
        return sources

    doc_list = documents[0]
    metadatas = results.get("metadatas")
    distances = results.get("distances")
    meta_list = metadatas[0] if metadatas else [{}] * len(doc_list)
    dist_list = distances[0] if distances else [0.0] * len(doc_list)
    for doc, meta, dist in zip(doc_list, meta_list, dist_list):
        meta = meta or {}
        document_id = str(meta.get("document_id", ""))
        chunk_index = meta.get("chunk_index")
        # 兼容旧索引：没有 chunk_id 时按 document_id + chunk_index 推导。
        fallback_chunk_id = f"{document_id}_{chunk_index}" if chunk_index is not None else ""
        chunk_id = str(meta.get("chunk_id") or fallback_chunk_id)
        sources.append(
            SourceDocument(
                document_id=document_id,
                file_name=str(meta.get("file_name", "")),
                content=doc,
                score=round(1 - dist, 4),
                chunk_id=chunk_id,
                page_no=meta.get("page_no"),
                sheet_name=meta.get("sheet_name"),
                section_title=meta.get("section_title"),
                start_offset=meta.get("start_offset"),
                end_offset=meta.get("end_offset"),
                token_count=meta.get("token_count"),
                quote=meta.get("quote"),
                source_kind=str(meta.get("source_kind") or "text"),
                entities=_parse_entities(meta.get("entities")),
                relations=_parse_relations(meta.get("relations")),
            )
        )
    return sources


async def _keyword_recall(kb_id: str, question: str, recall_k: int) -> list[SourceDocument]:
    """从 MeiliSearch 执行关键词召回；失败时降级为空结果。"""
    try:
        return await search_chunks(kb_id, question, recall_k)
    except Exception as exc:  # noqa: BLE001 - 关键词召回失败不应中断 RAG 问答。
        logger.warning('{"event":"meili_search_failed","error":%r}', str(exc)[:200])
        return []


async def _recall_node(state: RetrievalState) -> dict:
    """本地召回节点：按配置选择纯向量召回或向量+关键词混合召回。"""
    top_k = state["top_k"]
    recall_k = settings.rerank_recall_k if settings.rerank_enabled else top_k

    if not settings.hybrid_search_enabled:
        return {"local_docs": await _vector_recall(state["kb_id"], state["question"], recall_k)}

    # 两路召回没有共享写状态，可并发执行以降低整体延迟。
    vector_docs, keyword_docs = await asyncio.gather(
        _vector_recall(state["kb_id"], state["question"], recall_k),
        _keyword_recall(state["kb_id"], state["question"], recall_k),
    )
    if not keyword_docs:
        return {"local_docs": vector_docs[:recall_k]}
    return {"local_docs": _rrf_fuse(vector_docs, keyword_docs, recall_k, settings.hybrid_rrf_k)}


async def _web_node(state: RetrievalState) -> dict:
    """联网搜索节点；未开启时快速短路。"""
    if not state.get("enable_web_search"):
        return {"web_docs": []}
    docs = await search_web_results(state["question"], top_k=state["top_k"])
    return {"web_docs": docs}


async def _graph_node(state: RetrievalState) -> dict:
    """Neo4j 图召回节点；未开启或不可用时降级为空。"""
    if not settings.graph_retrieval_enabled:
        return {"graph_docs": []}
    store = build_graph_store_from_settings(settings)
    try:
        return {"graph_docs": store.search(state["kb_id"], state["question"], state["top_k"])}
    finally:
        store.close()


async def _merge_node(state: RetrievalState) -> dict:
    """合并本地与网页候选，并按 rerank 配置输出最终来源。"""
    top_k = state["top_k"]
    candidates = (
        list(state.get("local_docs") or [])
        + list(state.get("graph_docs") or [])
        + list(state.get("web_docs") or [])
    )
    if not candidates:
        return {"sources": []}
    if not settings.rerank_enabled:
        return {"sources": candidates[:top_k]}

    order = await rerank(state["question"], [source.content for source in candidates], top_k)
    reranked: list[SourceDocument] = []
    for rank, idx in enumerate(order):
        source = candidates[idx]
        source.rerank_score = round(1.0 / (rank + 1), 4)
        reranked.append(source)
    return {"sources": reranked}


def _build_graph():
    """组装并编译检索图，模块加载时构建一次后全局复用。"""
    graph = StateGraph(RetrievalState)
    graph.add_node("recall", _recall_node)
    graph.add_node("graph", _graph_node)
    graph.add_node("web", _web_node)
    graph.add_node("merge", _merge_node)
    # recall 与 web 从 START 并行出发，完成后统一汇入 merge。
    graph.add_edge(START, "recall")
    graph.add_edge(START, "graph")
    graph.add_edge(START, "web")
    graph.add_edge("recall", "merge")
    graph.add_edge("graph", "merge")
    graph.add_edge("web", "merge")
    graph.add_edge("merge", END)
    return graph.compile()


_RETRIEVAL_GRAPH = _build_graph()


async def retrieve(req: RagChatRequest) -> list[SourceDocument]:
    """运行检索图并返回最终 sources。"""
    state = await _RETRIEVAL_GRAPH.ainvoke(
        {
            "question": req.question,
            "kb_id": req.kb_id,
            "top_k": req.top_k,
            "enable_web_search": getattr(req, "enable_web_search", False),
        }
    )
    return state.get("sources", [])
