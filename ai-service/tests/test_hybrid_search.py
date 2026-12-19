import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.models.rag import SourceDocument


class HybridSearchTests(unittest.IsolatedAsyncioTestCase):
    """覆盖 Hybrid Search 的 RRF 融合与降级行为。"""

    async def test_vector_recall_routes_to_pgvector_with_space_id(self):
        from app.rag import graph

        embeddings = MagicMock()
        embeddings.aembed_query = AsyncMock(return_value=[0.1, 0.2])
        repo = MagicMock()
        repo.query_active_versions = AsyncMock(return_value=[])

        with (
            patch.object(graph, "get_embeddings", return_value=embeddings),
            patch.object(graph, "get_pgvector_repository", return_value=repo),
            patch.object(graph, "resolve_embedding_space_id", return_value="space:d2:v1"),
        ):
            await graph._vector_recall("7", "q", 1, {"42": 1})

        repo.query_active_versions.assert_awaited_once_with(
            "7",
            [0.1, 0.2],
            {"42": 1},
            1,
            space_id="space:d2:v1",
            current_settings=graph.settings,
        )

    async def test_rrf_fuses_vector_and_keyword_rankings(self):
        """同一 chunk 同时命中向量和关键词时，RRF 分数应提升其排序。"""
        from app.rag.graph import _rrf_fuse

        vector_docs = [
            SourceDocument(document_id="doc1", file_name="a.md", content="alpha", score=0.9, chunk_id="doc1_0"),
            SourceDocument(document_id="doc2", file_name="b.md", content="beta", score=0.8, chunk_id="doc2_0"),
        ]
        keyword_docs = [
            SourceDocument(document_id="doc2", file_name="b.md", content="beta", score=0.7, chunk_id="doc2_0"),
            SourceDocument(document_id="doc3", file_name="c.md", content="gamma", score=0.6, chunk_id="doc3_0"),
        ]

        fused = _rrf_fuse(vector_docs, keyword_docs, top_k=3, rrf_k=60)

        self.assertEqual([doc.chunk_id for doc in fused], ["doc2_0", "doc1_0", "doc3_0"])
        self.assertGreater(fused[0].score, fused[1].score)
        self.assertGreater(fused[1].score, fused[2].score)

    async def test_rrf_handles_single_retrieval_path(self):
        """只有一路召回结果时，RRF 仍应保持原始排名顺序。"""
        from app.rag.graph import _rrf_fuse

        vector_docs = [
            SourceDocument(document_id="doc1", file_name="a.md", content="alpha", score=0.9, chunk_id="doc1_0"),
            SourceDocument(document_id="doc2", file_name="b.md", content="beta", score=0.8, chunk_id="doc2_0"),
        ]

        fused = _rrf_fuse(vector_docs, [], top_k=2, rrf_k=60)

        self.assertEqual([doc.chunk_id for doc in fused], ["doc1_0", "doc2_0"])

    async def test_recall_node_passes_authoritative_active_versions_to_vector_query(self):
        """向量召回只查询 Gateway 传入的 active document versions。"""
        from app.rag import graph

        fake_embeddings = MagicMock()
        fake_embeddings.aembed_query = AsyncMock(return_value=[0.1, 0.2])
        active_versions = {"doc1": 2}
        vector_docs = [
            SourceDocument(
                document_id="doc1",
                file_name="a.md",
                content="vector content",
                score=0.9,
                chunk_id="doc1:2:0",
            )
        ]
        fake_repo = MagicMock()
        fake_repo.query_active_versions = AsyncMock(return_value=vector_docs)

        with (
            patch.object(graph.settings, "hybrid_search_enabled", False),
            patch.object(graph.settings, "rerank_enabled", False),
            patch.object(graph, "get_embeddings", return_value=fake_embeddings),
            patch.object(graph, "get_pgvector_repository", return_value=fake_repo),
            patch.object(graph, "resolve_embedding_space_id", return_value="space:d2:v1"),
        ):
            result = await graph._recall_node(
                {
                    "question": "alpha",
                    "kb_id": "kb1",
                    "top_k": 4,
                    "active_versions": active_versions,
                }
            )

        self.assertEqual(result["local_docs"], vector_docs)
        fake_repo.query_active_versions.assert_awaited_once_with(
            "kb1",
            [0.1, 0.2],
            active_versions,
            4,
            space_id="space:d2:v1",
            current_settings=graph.settings,
        )

    async def test_recall_node_falls_back_to_vector_when_keyword_search_fails(self):
        """MeiliSearch 不可用时，本地召回应自动降级为纯向量结果。"""
        from app.rag import graph

        fake_embeddings = MagicMock()
        fake_embeddings.aembed_query = AsyncMock(return_value=[0.1, 0.2])
        vector_docs = [
            SourceDocument(
                document_id="doc1",
                file_name="a.md",
                content="vector content",
                score=0.9,
                chunk_id="doc1:2:0",
            )
        ]
        fake_repo = MagicMock()
        fake_repo.query_active_versions = AsyncMock(return_value=vector_docs)

        with (
            patch.object(graph.settings, "hybrid_search_enabled", True),
            patch.object(graph.settings, "rerank_enabled", False),
            patch.object(graph.settings, "hybrid_rrf_k", 60),
            patch.object(graph, "get_embeddings", return_value=fake_embeddings),
            patch.object(graph, "get_pgvector_repository", return_value=fake_repo),
            patch.object(graph, "search_chunks", new=AsyncMock(side_effect=RuntimeError("meili down"))),
        ):
            result = await graph._recall_node(
                {
                    "question": "alpha",
                    "kb_id": "kb1",
                    "top_k": 4,
                    "active_versions": {"doc1": 2},
                }
            )

        docs = result["local_docs"]
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0].content, "vector content")
        self.assertEqual(docs[0].chunk_id, "doc1:2:0")


if __name__ == "__main__":
    unittest.main()
