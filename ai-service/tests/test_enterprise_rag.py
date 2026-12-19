import os
import sys
import asyncio
import tempfile
import time
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

import openpyxl

from app.models.rag import SourceDocument


class EnterpriseRagTests(unittest.TestCase):
    """Sprint 14 Enterprise RAG metadata behavior."""

    def test_chunk_metadata_keeps_precise_citation_fields(self):
        from app.embedding.service import LoadedSegment, _split_segments

        segment = LoadedSegment(
            content="Alpha section has enough content for a precise citation.",
            metadata={"page_no": 3, "section_title": "Alpha", "source_kind": "text"},
        )

        chunks = _split_segments(
            "42", 2, "guide.pdf", [segment], chunk_size=20, chunk_overlap=0
        )

        self.assertGreater(len(chunks), 1)
        first = chunks[0]
        self.assertEqual(first.document_id, "42")
        self.assertEqual(first.file_name, "guide.pdf")
        self.assertEqual(first.page_no, 3)
        self.assertEqual(first.section_title, "Alpha")
        self.assertEqual(first.chunk_id, "42:2:0")
        self.assertEqual(first.chunk_index, 0)
        self.assertGreater(first.end_offset, first.start_offset)
        self.assertGreater(first.token_count, 0)
        self.assertTrue(first.quote)

    def test_excel_loader_emits_table_aware_segments(self):
        from app.embedding.service import _load_excel

        fd, path = tempfile.mkstemp(suffix=".xlsx")
        os.close(fd)
        try:
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "Revenue"
            ws.append(["Month", "Amount"])
            ws.append(["Jan", 120])
            ws.append(["Feb", 150])
            wb.save(path)
            wb.close()

            segments = _load_excel(path, "xlsx")
        finally:
            if os.path.exists(path):
                os.remove(path)

        self.assertEqual(len(segments), 1)
        self.assertEqual(segments[0].metadata["source_kind"], "table")
        self.assertEqual(segments[0].metadata["sheet_name"], "Revenue")
        self.assertEqual(segments[0].metadata["table_columns"], ["Month", "Amount"])
        self.assertIn("| Month | Amount |", segments[0].content)

    def test_source_document_accepts_graph_and_citation_metadata(self):
        source = SourceDocument(
            document_id="42",
            file_name="guide.pdf",
            content="Alpha relates to Beta.",
            score=0.9,
            chunk_id="42_0",
            page_no=3,
            start_offset=10,
            end_offset=32,
            quote="Alpha relates to Beta.",
            entities=["Alpha", "Beta"],
            relations=[{"source": "Alpha", "target": "Beta", "relation_type": "co_occurs"}],
        )

        self.assertEqual(source.page_no, 3)
        self.assertEqual(source.entities, ["Alpha", "Beta"])
        self.assertEqual(source.relations[0]["relation_type"], "co_occurs")

    def test_graph_metadata_extracts_entities_and_relations(self):
        from app.embedding.service import _extract_graph_metadata

        entities, relations = _extract_graph_metadata("Alpha Platform integrates Beta API and Alpha Platform.")

        self.assertIn("Alpha Platform", entities)
        self.assertIn("Beta API", entities)
        self.assertTrue(any(rel["source"] == "Alpha Platform" and rel["target"] == "Beta API" for rel in relations))

    def test_ocr_disabled_returns_no_extra_segments(self):
        from app.ocr.service import build_ocr_segments

        segments = build_ocr_segments("scan.pdf", "pdf", enabled=False)

        self.assertEqual(segments, [])

    def test_ocr_provider_output_becomes_citable_segments(self):
        from app.ocr.service import OCRBlock, build_ocr_segments

        blocks = [
            OCRBlock(text="ACME Invoice Total 1200", page_no=2, bbox=[10, 20, 200, 60], confidence=0.93),
            OCRBlock(text="   ", page_no=2, bbox=[0, 0, 1, 1], confidence=0.2),
        ]

        segments = build_ocr_segments("scan.pdf", "pdf", enabled=True, provider=lambda _path, _suffix: blocks)

        self.assertEqual(len(segments), 1)
        self.assertEqual(segments[0].content, "ACME Invoice Total 1200")
        self.assertEqual(segments[0].metadata["source_kind"], "ocr")
        self.assertEqual(segments[0].metadata["page_no"], 2)
        self.assertEqual(segments[0].metadata["ocr_bbox"], [10, 20, 200, 60])
        self.assertEqual(segments[0].metadata["ocr_confidence"], 0.93)

    def test_deepseek_ocr_provider_calls_api_with_base64_image(self):
        from app.ocr.service import deepseek_ocr_provider
        from unittest.mock import MagicMock, patch
        import tempfile

        # Create a tiny test image file
        fd, img_path = tempfile.mkstemp(suffix=".png")
        os.write(fd, b"\x89PNG\r\n\x1a\n" + b"\x00" * 50)
        os.close(fd)

        with patch("app.ocr.service._call_deepseek_ocr", return_value="识别出的文字内容") as mock_call:
            try:
                blocks = deepseek_ocr_provider(img_path, "png")
            finally:
                os.remove(img_path)

        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0].text, "识别出的文字内容")
        self.assertEqual(blocks[0].page_no, 1)
        self.assertEqual(blocks[0].confidence, 1.0)

        # Verify _call_deepseek_ocr was called with a base64 data URL
        mock_call.assert_called_once()
        data_url = mock_call.call_args[0][0]
        self.assertTrue(data_url.startswith("data:image/png;base64,"))

    def test_deepseek_ocr_pdf_keeps_original_page_numbers(self):
        from app.ocr.service import deepseek_ocr_provider

        with (
            patch("app.ocr.service._pdf_to_images", return_value=[(3, "page-3.png")]),
            patch("app.ocr.service._image_to_base64_url", return_value="data:image/png;base64,AA=="),
            patch("app.ocr.service._call_deepseek_ocr", return_value="第三页文字"),
            patch("app.ocr.service.os.remove"),
        ):
            blocks = deepseek_ocr_provider("scan.pdf", "pdf")

        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0].text, "第三页文字")
        self.assertEqual(blocks[0].page_no, 3)



    def test_graph_store_disabled_is_noop(self):
        from app.graphstore.neo4j_store import GraphStoreConfig, Neo4jGraphStore
        from app.models.embedding import GraphEntity, GraphRelation

        store = Neo4jGraphStore(GraphStoreConfig(enabled=False))

        store.upsert_document_graph(
            kb_id="kb1",
            document_id="doc1",
            file_name="guide.pdf",
            content_version=1,
            operation_id="123",
            fencing_token=1,
            entities=[GraphEntity(name="Alpha", document_id="doc1", chunk_id="doc1:1:0")],
            relations=[GraphRelation(source="Alpha", target="Beta", document_id="doc1", chunk_id="doc1:1:0")],
        )

        self.assertEqual(store.search("kb1", "Alpha", {"doc1": 1}), [])

    def test_graph_search_passes_active_versions_to_cypher(self):
        from app.graphstore.neo4j_store import Neo4jGraphStore

        tx = Mock()
        tx.run.return_value = []

        Neo4jGraphStore._search(
            tx,
            "kb1",
            "Alpha",
            {"doc1": 2},
            5,
        )

        query = tx.run.call_args.args[0]
        params = tx.run.call_args.kwargs
        self.assertIn("$active_versions[c.document_id]", query)
        self.assertIn("coalesce(c.content_version, 1)", query)
        self.assertEqual(params["active_versions"], {"doc1": 2})

    def test_graph_store_search_maps_records_to_sources(self):
        from app.graphstore.neo4j_store import graph_records_to_sources

        sources = graph_records_to_sources([
            {
                "document_id": "doc1",
                "file_name": "guide.pdf",
                "chunk_id": "doc1_0",
                "content": "Alpha depends on Beta.",
                "entity": "Alpha",
                "target": "Beta",
                "relation_type": "depends_on",
                "page_no": 4,
                "score": 0.77,
            }
        ])

        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0].source_kind, "graph")
        self.assertEqual(sources[0].entities, ["Alpha", "Beta"])
        self.assertEqual(sources[0].relations[0]["relation_type"], "depends_on")
        self.assertEqual(sources[0].page_no, 4)


class EnterpriseRagAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_build_embedding_offloads_blocking_document_load(self):
        from app.embedding.service import LoadedSegment, build_embedding
        from app.models.embedding import EmbeddingBuildRequest

        def slow_load_document(_file_path, _file_name):
            time.sleep(0.2)
            return [LoadedSegment(content="HELLO OCR 123", metadata={"source_kind": "ocr"})]

        fake_embeddings = Mock()
        fake_embeddings.aembed_documents = AsyncMock(return_value=[[0.1, 0.2, 0.3]])
        fake_pg_repo = Mock()
        fake_pg_repo.upsert_chunks = AsyncMock(side_effect=lambda **kw: len(kw["chunks"]))
        fake_pg_repo.delete_document_version = AsyncMock()
        fake_graph_store = Mock()
        fake_graph_store.close = Mock()
        fake_graph_store.upsert_document_graph = Mock()
        req = EmbeddingBuildRequest(
            kb_id="kb1",
            document_id="doc1",
            file_path="kb/1/image.png",
            file_name="image.png",
            operation_id="123",
            content_version=1,
            fencing_token=1,
        )

        with (
            patch("app.embedding.service.get_embeddings", return_value=fake_embeddings),
            patch("app.embedding.service._load_document", side_effect=slow_load_document),
            patch("app.embedding.service.get_pgvector_repository", return_value=fake_pg_repo),
            patch(
                "app.vectorstore.meili_client.delete_by_document_version",
                new=AsyncMock(),
            ),
            patch("app.embedding.service.upsert_chunks", new=AsyncMock()),
            patch("app.embedding.service.build_graph_store_from_settings", return_value=fake_graph_store),
        ):
            task = asyncio.create_task(build_embedding(req))
            started = time.perf_counter()
            await asyncio.sleep(0.05)
            elapsed = time.perf_counter() - started
            result = await task

        self.assertLess(elapsed, 0.15)
        self.assertEqual(result.chunk_count, 1)
        fake_pg_repo.upsert_chunks.assert_awaited_once()
        fake_pg_repo.delete_document_version.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
