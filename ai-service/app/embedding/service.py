"""文档嵌入管道。

流程：从 MinIO 下载文档原文，解析并切片，写入 ChromaDB 向量索引；
同时写入 MeiliSearch 关键词索引，供 Hybrid Search 召回融合使用。
"""
import logging
import os
import tempfile
import uuid
from typing import Any

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_core.document_loaders import BaseLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from minio import Minio

from app.config.settings import settings
from app.llm.provider import get_embeddings
from app.models.embedding import EmbeddingBuildRequest, EmbeddingBuildResponse
from app.vectorstore.chroma_client import get_or_create_collection, delete_by_document as delete_vectors_by_document
from app.vectorstore.meili_client import MeiliChunk, delete_by_document as delete_keyword_by_document, upsert_chunks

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


def _load_excel(tmp_path: str, suffix: str) -> list[str]:
    """将 Excel 工作簿解析为纯文本，每个工作表作为一个文本段。"""
    texts: list[str] = []
    if suffix == "xlsx":
        import openpyxl

        wb = openpyxl.load_workbook(tmp_path, read_only=True, data_only=True)
        try:
            for ws in wb.worksheets:
                lines: list[str] = []
                for row in ws.iter_rows(values_only=True):
                    cells = ["" if value is None else str(value) for value in row]
                    if any(cell.strip() for cell in cells):
                        lines.append("\t".join(cells))
                if lines:
                    texts.append(f"# {ws.title}\n" + "\n".join(lines))
        finally:
            wb.close()
    else:
        import xlrd

        wb = xlrd.open_workbook(tmp_path)
        for ws in wb.sheets():
            lines = []
            for row_index in range(ws.nrows):
                cells = ["" if value is None else str(value) for value in ws.row_values(row_index)]
                if any(cell.strip() for cell in cells):
                    lines.append("\t".join(cells))
            if lines:
                texts.append(f"# {ws.name}\n" + "\n".join(lines))
    return texts


def _load_document(file_path: str, file_name: str) -> list[str]:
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
        loader: BaseLoader
        if suffix in ("xlsx", "xls"):
            # Excel 需要保留工作表结构，因此走自定义解析逻辑。
            return _load_excel(tmp_path, suffix)
        if suffix == "pdf":
            loader = PyPDFLoader(tmp_path)
        elif suffix in ("docx", "doc"):
            loader = Docx2txtLoader(tmp_path)
        else:
            loader = TextLoader(tmp_path, encoding="utf-8")

        docs = loader.load()
        return [doc.page_content for doc in docs]
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


async def build_embedding(req: EmbeddingBuildRequest) -> EmbeddingBuildResponse:
    """构建单文档索引，确保向量索引与关键词索引最终对应同一批切片。"""
    # 先初始化嵌入客户端，避免配置缺失时清掉已有可用索引。
    embeddings = get_embeddings()

    # 重建前先删除旧索引，避免同一文档重复切片影响召回结果。
    delete_vectors_by_document(req.kb_id, req.document_id)
    try:
        await delete_keyword_by_document(req.kb_id, req.document_id)
    except Exception as exc:  # noqa: BLE001 - 关键词索引失败不应阻断向量索引重建。
        logger.warning("meili delete failed for document %s: %r", req.document_id, str(exc)[:200])

    texts = _load_document(req.file_path, req.file_name)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=req.chunk_size,
        chunk_overlap=req.chunk_overlap,
    )
    chunks = splitter.create_documents(texts)

    collection = get_or_create_collection(req.kb_id)

    total = 0
    for start in range(0, len(chunks), EMBED_BATCH_SIZE):
        batch = chunks[start:start + EMBED_BATCH_SIZE]
        texts_batch = [chunk.page_content for chunk in batch]
        vectors = await embeddings.aembed_documents(texts_batch)
        # ChromaDB 与 MeiliSearch 共用 chunk_id，便于 RRF 融合时去重。
        ids = [f"{req.document_id}_{start + index}" for index in range(len(batch))]
        metas: list[dict[str, Any]] = [
            {"document_id": req.document_id, "file_name": req.file_name, "chunk_index": start + index, "chunk_id": ids[index]}
            for index in range(len(batch))
        ]
        collection.upsert(ids=ids, documents=texts_batch, embeddings=vectors, metadatas=metas)  # type: ignore

        # 同步写入关键词索引；失败时降级为纯向量检索。
        keyword_chunks = [
            MeiliChunk(
                id=ids[index],
                kb_id=req.kb_id,
                document_id=req.document_id,
                chunk_id=ids[index],
                chunk_index=start + index,
                file_name=req.file_name,
                content=texts_batch[index],
            )
            for index in range(len(batch))
        ]
        try:
            await upsert_chunks(keyword_chunks)
        except Exception as exc:  # noqa: BLE001 - MeiliSearch 不可用时保持嵌入任务可完成。
            logger.warning("meili upsert failed for document %s batch %s: %r", req.document_id, start, str(exc)[:200])
        total += len(batch)

    return EmbeddingBuildResponse(
        document_id=req.document_id,
        chunk_count=total,
        status="success",
    )
