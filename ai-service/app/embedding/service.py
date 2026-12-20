"""文档嵌入管道。

流程：从 MinIO 下载文档原文，解析并切片，写入 pgvector 向量索引；
同时写入 MeiliSearch 关键词索引，供 Hybrid Search 召回融合使用。
"""
import logging
import asyncio
import os
import re
import tempfile
import uuid

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_core.document_loaders import BaseLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from minio import Minio

from app.config.settings import settings
from app.models.document import LoadedSegment
from app.graphstore.neo4j_store import build_graph_store_from_settings
from app.llm.provider import get_embeddings
from app.models.embedding import ChunkMetadata, EmbeddingBuildRequest, EmbeddingBuildResponse, GraphEntity, GraphRelation
from app.ocr.service import build_ocr_segments
from app.vectorstore.meili_client import (
    MeiliChunk,
    upsert_chunks,
)
from app.vectorstore.pgvector_repository import (
    ChunkRecord,
    get_pgvector_repository,
    resolve_embedding_provider,
    resolve_embedding_space_id,
)

# 每批嵌入/写入的切片数，在内存占用与请求次数之间取平衡。
EMBED_BATCH_SIZE = 64
logger = logging.getLogger(__name__)


def _get_minio_client() -> Minio:
    """创建 MinIO 客户端。"""
    return Minio(
        settings.minio_endpoint,
        access_key=settings.minio_access_key,
        secret_key=settings.minio_secret_key,
        secure=settings.minio_secure,
    )


def _table_to_markdown(rows: list[list[str]]) -> str:
    """把二维表格转为适合 LLM 与 embedding 的 markdown table。"""
    if not rows:
        return ""
    header = rows[0]
    body = rows[1:]
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join(["---"] * len(header)) + " |"]
    lines.extend("| " + " | ".join(row) + " |" for row in body)
    return "\n".join(lines)


def _load_excel(tmp_path: str, suffix: str) -> list[LoadedSegment]:
    """将 Excel 工作簿解析为表格感知段，每个工作表作为一个文本段。"""
    segments: list[LoadedSegment] = []
    if suffix == "xlsx":
        import openpyxl

        wb = openpyxl.load_workbook(tmp_path, read_only=True, data_only=True)
        try:
            for ws in wb.worksheets:
                rows: list[list[str]] = []
                for row in ws.iter_rows(values_only=True):
                    cells = ["" if value is None else str(value) for value in row]
                    if any(cell.strip() for cell in cells):
                        rows.append(cells)
                if rows:
                    columns = rows[0]
                    segments.append(LoadedSegment(
                        content=f"# {ws.title}\n" + _table_to_markdown(rows),
                        metadata={
                            "source_kind": "table",
                            "sheet_name": ws.title,
                            "section_title": ws.title,
                            "table_columns": columns,
                            "row_count": max(len(rows) - 1, 0),
                        },
                    ))
        finally:
            wb.close()
    else:
        import xlrd

        wb = xlrd.open_workbook(tmp_path)
        for ws in wb.sheets():
            rows = []
            for row_index in range(ws.nrows):
                cells = ["" if value is None else str(value) for value in ws.row_values(row_index)]
                if any(cell.strip() for cell in cells):
                    rows.append(cells)
            if rows:
                segments.append(LoadedSegment(
                    content=f"# {ws.name}\n" + _table_to_markdown(rows),
                    metadata={
                        "source_kind": "table",
                        "sheet_name": ws.name,
                        "section_title": ws.name,
                        "table_columns": rows[0],
                        "row_count": max(len(rows) - 1, 0),
                    },
                ))
    return segments


def _load_document(file_path: str, file_name: str) -> list[LoadedSegment]:
    """从 MinIO 下载文档，并按扩展名解析为纯文本段落列表。"""
    client = _get_minio_client()
    response = client.get_object(settings.minio_bucket, file_path)
    try:
        raw = response.read()
    finally:
        # 及时释放 MinIO HTTP 连接，避免批量任务中连接泄漏。
        response.close()
        response.release_conn()

    suffix = file_name.rsplit(".", 1)[-1].lower()
    # 使用随机临时文件名，避免并发构建索引时互相覆盖。
    tmp_path = os.path.join(tempfile.gettempdir(), f"{uuid.uuid4()}.{suffix}")

    with open(tmp_path, "wb") as handle:
        handle.write(raw)

    try:
        image_suffixes = {"png", "jpg", "jpeg", "bmp", "tif", "tiff", "webp"}
        if suffix in image_suffixes:
            return build_ocr_segments(tmp_path, suffix, enabled=settings.ocr_enabled)

        loader: BaseLoader
        if suffix in ("xlsx", "xls"):
            # Excel 需要保留工作表结构，因此走自定义解析逻辑。
            segments = _load_excel(tmp_path, suffix)
            return segments + build_ocr_segments(tmp_path, suffix, enabled=settings.ocr_enabled)
        if suffix == "pdf":
            loader = PyPDFLoader(tmp_path)
        elif suffix in ("docx", "doc"):
            loader = Docx2txtLoader(tmp_path)
        else:
            loader = TextLoader(tmp_path, encoding="utf-8")

        docs = loader.load()
        segments: list[LoadedSegment] = []
        for index, doc in enumerate(docs):
            metadata = dict(doc.metadata or {})
            if "page" in metadata and "page_no" not in metadata:
                metadata["page_no"] = int(metadata["page"]) + 1
            metadata.setdefault("source_kind", "text")
            metadata.setdefault("section_title", metadata.get("title") or f"Page {index + 1}" if suffix == "pdf" else "")
            segments.append(LoadedSegment(content=doc.page_content, metadata=metadata))
        return segments + build_ocr_segments(tmp_path, suffix, enabled=settings.ocr_enabled)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def _quote(text: str, length: int = 180) -> str:
    """生成短引用片段，避免 sources 帧携带过长展示字段。"""
    return re.sub(r"\s+", " ", text).strip()[:length]


def _extract_graph_metadata(text: str) -> tuple[list[str], list[dict[str, str]]]:
    """轻量实体/关系抽取，不依赖 LLM，保障索引阶段稳定可测。"""
    candidates = re.findall(r"\b[A-Z][A-Za-z0-9]*(?:\s+[A-Z][A-Za-z0-9]*){0,3}\b", text)
    entities: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        normalized = candidate.strip()
        if len(normalized) < 2 or normalized in seen:
            continue
        seen.add(normalized)
        entities.append(normalized)
        if len(entities) >= 8:
            break
    relations: list[dict[str, str]] = []
    for index, source in enumerate(entities):
        for target in entities[index + 1:index + 3]:
            relations.append({"source": source, "target": target, "relation_type": "co_occurs"})
    return entities, relations


def _resolve_chunk_offsets(
    source_text: str,
    chunk_text: str,
    suggested_start: Any,
    prev_start: int | None,
    prev_end: int | None,
    chunk_overlap: int,
) -> tuple[int | None, int | None]:
    """返回可在 source_text 中精确回切到 chunk_text 的 [start, end) 偏移；失败返回 (None, None)。"""
    chunk_len = len(chunk_text)
    source_len = len(source_text)
    if chunk_len == 0 or chunk_len > source_len:
        return None, None

    def _matches(pos: int) -> bool:
        return 0 <= pos <= source_len - chunk_len and source_text[pos:pos + chunk_len] == chunk_text

    if isinstance(suggested_start, int) and _matches(suggested_start):
        if prev_start is None or suggested_start >= prev_start:
            return suggested_start, suggested_start + chunk_len

    search_candidates: list[int] = []
    if prev_end is not None and chunk_overlap >= 0:
        search_candidates.append(max(prev_end - chunk_overlap, (prev_start + 1) if prev_start is not None else 0))
    if prev_start is not None:
        search_candidates.append(prev_start)
    search_candidates.append(0)

    seen_starts: set[int] = set()
    for base in search_candidates:
        pos = max(0, base)
        if pos in seen_starts:
            continue
        seen_starts.add(pos)
        found = source_text.find(chunk_text, pos)
        if found >= 0 and _matches(found):
            if prev_start is None or found >= prev_start:
                return found, found + chunk_len

    return None, None


def _split_segments(
    document_id: str,
    content_version: int,
    file_name: str,
    segments: list[LoadedSegment],
    chunk_size: int,
    chunk_overlap: int,
) -> list[ChunkMetadata]:
    """切分文档段并为每个 chunk 生成可持久化引用元数据。"""
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        add_start_index=True,
    )
    chunk_metas: list[ChunkMetadata] = []
    for segment in segments:
        docs = splitter.create_documents([segment.content])
        prev_start: int | None = None
        prev_end: int | None = None
        for doc in docs:
            chunk_index = len(chunk_metas)
            content = doc.page_content
            suggested_start = doc.metadata.get("start_index") if doc.metadata else None
            start_offset, end_offset = _resolve_chunk_offsets(
                segment.content,
                content,
                suggested_start,
                prev_start,
                prev_end,
                chunk_overlap,
            )
            if start_offset is not None and end_offset is not None:
                prev_start = start_offset
                prev_end = end_offset
            metadata = dict(segment.metadata)
            metadata.pop("start_index", None)
            entities, relations = _extract_graph_metadata(content)
            metadata["entities"] = entities
            metadata["relations"] = relations
            metadata["chunk_content"] = content
            chunk_metas.append(ChunkMetadata(
                document_id=document_id,
                chunk_id=f"{document_id}:{content_version}:{chunk_index}",
                chunk_index=chunk_index,
                file_name=file_name,
                page_no=metadata.get("page_no"),
                sheet_name=metadata.get("sheet_name"),
                section_title=metadata.get("section_title") or None,
                start_offset=start_offset,
                end_offset=end_offset,
                token_count=len(content.split()),
                quote=_quote(content),
                source_kind=str(metadata.get("source_kind") or "text"),
                metadata=metadata,
            ))
    return chunk_metas


async def build_embedding(req: EmbeddingBuildRequest) -> EmbeddingBuildResponse:
    """构建单文档索引，确保向量索引与关键词索引最终对应同一批切片。"""
    # 先初始化嵌入客户端，避免配置缺失时清掉已有可用索引。
    embeddings = get_embeddings()

    segments = await asyncio.to_thread(_load_document, req.file_path, req.file_name)
    chunk_metas = _split_segments(
        req.document_id,
        req.content_version,
        req.file_name,
        segments,
        req.chunk_size,
        req.chunk_overlap,
    )
    if not chunk_metas:
        raise ValueError("文档未生成可用切片，请检查文件内容和 OCR 结果")

    pg_repo = get_pgvector_repository(settings)
    resolved_space_id: str | None = None
    embedding_provider = resolve_embedding_provider(settings)

    total = 0
    keyword_batches: list[tuple[int, list[MeiliChunk]]] = []
    all_entities: dict[str, GraphEntity] = {}
    all_relations: dict[str, GraphRelation] = {}
    for start in range(0, len(chunk_metas), EMBED_BATCH_SIZE):
        batch = chunk_metas[start:start + EMBED_BATCH_SIZE]
        # content 不持久化在 ChunkMetadata，避免 Go 侧重复落库；这里从 quote 回退不够用于 embedding，
        # 因此按 segment 重新切出的原文保存在 metadata["chunk_content"]。
        texts_batch = [str(chunk.metadata.get("chunk_content") or chunk.quote) for chunk in batch]
        vectors = await embeddings.aembed_documents(texts_batch)
        pg_records: list[ChunkRecord] = []
        for idx, chunk in enumerate(batch):
            entities = [str(entity) for entity in chunk.metadata.get("entities") or []]
            relations = [dict(relation) for relation in chunk.metadata.get("relations") or []]
            for entity in entities:
                all_entities.setdefault(
                    f"{chunk.chunk_id}:{entity}",
                    GraphEntity(
                        name=entity,
                        document_id=req.document_id,
                        chunk_id=chunk.chunk_id,
                        metadata={
                            "file_name": req.file_name,
                            "quote": chunk.quote,
                            "page_no": chunk.page_no,
                        },
                    ),
                )
            for relation in relations:
                key = f"{chunk.chunk_id}:{relation.get('source')}:{relation.get('target')}:{relation.get('relation_type')}"
                all_relations.setdefault(
                    key,
                    GraphRelation(
                        source=str(relation.get("source", "")),
                        target=str(relation.get("target", "")),
                        relation_type=str(relation.get("relation_type", "co_occurs")),
                        document_id=req.document_id,
                        chunk_id=chunk.chunk_id,
                        metadata={
                            "file_name": req.file_name,
                            "quote": chunk.quote,
                            "page_no": chunk.page_no,
                        },
                    ),
                )
            pg_meta = {
                "file_name": req.file_name,
                "chunk_index": chunk.chunk_index,
                "chunk_id": chunk.chunk_id,
                "page_no": chunk.page_no,
                "sheet_name": chunk.sheet_name,
                "section_title": chunk.section_title,
                "start_offset": chunk.start_offset,
                "end_offset": chunk.end_offset,
                "token_count": chunk.token_count,
                "quote": chunk.quote,
                "source_kind": chunk.source_kind,
                "entities": entities,
                "relations": relations,
            }
            pg_records.append(
                ChunkRecord(
                    chunk_index=chunk.chunk_index,
                    chunk_id=chunk.chunk_id,
                    content=texts_batch[idx],
                    embedding=vectors[idx],
                    metadata={key: value for key, value in pg_meta.items() if value is not None},
                )
            )
        if resolved_space_id is None and vectors:
            resolved_space_id = resolve_embedding_space_id(
                len(vectors[0]),
                current_settings=settings,
                provider=embedding_provider,
            )
        accepted = await pg_repo.upsert_chunks(
            space_id=resolved_space_id or "",
            provider=embedding_provider,
            model=settings.embedding_model,
            kb_id=req.kb_id,
            document_id=req.document_id,
            content_version=req.content_version,
            operation_id=req.operation_id,
            fencing_token=req.fencing_token,
            chunks=pg_records,
            preprocessing_version=settings.pgvector_preprocessing_version,
        )

        if accepted != len(batch):
            raise RuntimeError(f"pgvector rejected document batch ({accepted}/{len(batch)} accepted)")

        # 同步写入关键词索引；失败时降级为纯向量检索。
        keyword_chunks = [
            MeiliChunk(
                kb_id=req.kb_id,
                document_id=req.document_id,
                chunk_id=batch[index].chunk_id,
                chunk_index=batch[index].chunk_index,
                file_name=req.file_name,
                content=texts_batch[index],
                page_no=batch[index].page_no,
                sheet_name=batch[index].sheet_name,
                section_title=batch[index].section_title,
                start_offset=batch[index].start_offset,
                end_offset=batch[index].end_offset,
                token_count=batch[index].token_count,
                quote=batch[index].quote,
                source_kind=batch[index].source_kind,
                content_version=req.content_version,
                operation_id=req.operation_id,
                fencing_token=req.fencing_token,
                entities=[str(entity) for entity in batch[index].metadata.get("entities") or []],
                relations=[dict(relation) for relation in batch[index].metadata.get("relations") or []],
            )
            for index in range(len(batch))
        ]
        total += accepted
        keyword_batches.append((start, keyword_chunks))

    # Publish secondary indices only after every vector batch has been accepted.
    for start, keyword_chunks in keyword_batches:
        try:
            await upsert_chunks(keyword_chunks)
        except Exception as exc:  # noqa: BLE001 - MeiliSearch 不可用时保持嵌入任务可完成。
            logger.warning("meili upsert failed for document %s batch %s: %r", req.document_id, start, str(exc)[:200])

    public_chunks = [
        chunk.model_copy(update={"metadata": {key: value for key, value in chunk.metadata.items() if key not in {"chunk_content", "entities", "relations"}}})
        for chunk in chunk_metas
    ]
    response = EmbeddingBuildResponse(
        document_id=req.document_id,
        chunk_count=total,
        status="success",
        space_id=resolved_space_id,
        chunks=public_chunks,
        entities=list(all_entities.values()),
        relations=list(all_relations.values()),
    )
    graph_store = build_graph_store_from_settings(settings)
    try:
        graph_store.upsert_document_graph(
            kb_id=req.kb_id,
            document_id=req.document_id,
            file_name=req.file_name,
            content_version=req.content_version,
            operation_id=req.operation_id,
            fencing_token=req.fencing_token,
            entities=response.entities,
            relations=response.relations,
        )
    finally:
        graph_store.close()
    return response
