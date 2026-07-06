import os
import tempfile
import unittest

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

        chunks = _split_segments("42", "guide.pdf", [segment], chunk_size=20, chunk_overlap=0)

        self.assertGreater(len(chunks), 1)
        first = chunks[0]
        self.assertEqual(first.document_id, "42")
        self.assertEqual(first.file_name, "guide.pdf")
        self.assertEqual(first.page_no, 3)
        self.assertEqual(first.section_title, "Alpha")
        self.assertEqual(first.chunk_id, "42_0")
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


if __name__ == "__main__":
    unittest.main()
