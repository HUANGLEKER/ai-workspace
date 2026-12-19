import unittest
from unittest.mock import AsyncMock, Mock, patch

from pydantic import ValidationError

from app.models.embedding import EmbeddingBuildRequest, EmbeddingDeleteRequest
from app.models.rag import RagChatRequest
from app.embedding.service import LoadedSegment, build_embedding


class KBVersionFencingModelTests(unittest.TestCase):
    def test_build_requires_operation_version_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingBuildRequest(
                kb_id="7",
                document_id="42",
                file_path="kb/x",
                file_name="x.txt",
            )

    def test_build_rejects_non_positive_version_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingBuildRequest(
                kb_id="7",
                document_id="42",
                file_path="kb/x",
                file_name="x.txt",
                operation_id="123",
                content_version=0,
                fencing_token=0,
            )

    def test_version_delete_requires_content_version(self):
        with self.assertRaises(ValidationError):
            EmbeddingDeleteRequest(
                kb_id="7",
                document_id="42",
                operation_id="123",
                fencing_token=1,
                delete_all_versions=False,
            )

    def test_document_delete_requires_operation_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingDeleteRequest(
                kb_id="7",
                document_id="42",
                delete_all_versions=True,
            )

    def test_kb_delete_rejects_document_operation_fields(self):
        with self.assertRaises(ValidationError):
            EmbeddingDeleteRequest(
                kb_id="7",
                operation_id="123",
                fencing_token=1,
                delete_all_versions=True,
            )

    def test_rag_requires_active_versions(self):
        with self.assertRaises(ValidationError):
            RagChatRequest(session_id="1", kb_id="7", question="q")

    def test_rag_rejects_non_positive_active_version(self):
        with self.assertRaises(ValidationError):
            RagChatRequest(
                session_id="1",
                kb_id="7",
                question="q",
                active_versions={"42": 0},
            )


class KBVersionFencingBuildTests(unittest.IsolatedAsyncioTestCase):
    async def test_empty_ocr_build_fails_before_any_index_mutation(self):
        req = EmbeddingBuildRequest(
            kb_id="7", document_id="42", file_path="kb/x", file_name="x.png",
            operation_id="123", content_version=2, fencing_token=4,
        )
        for loaded in ([], [LoadedSegment(content="  ", metadata={})]):
            pg_repo = Mock()
            pg_repo.upsert_chunks = AsyncMock()
            pg_repo.delete_document_version = AsyncMock()
            with (
                self.subTest(loaded=loaded),
                patch("app.embedding.service.get_embeddings"),
                patch("app.embedding.service._load_document", return_value=loaded),
                patch("app.embedding.service.get_pgvector_repository", return_value=pg_repo) as get_repo,
                patch("app.vectorstore.meili_client.delete_by_document_version") as delete_keyword,
                patch("app.embedding.service.build_graph_store_from_settings") as graph_store,
            ):
                with self.assertRaisesRegex(ValueError, "切片"):
                    await build_embedding(req)
                get_repo.assert_not_called()
                pg_repo.upsert_chunks.assert_not_awaited()
                pg_repo.delete_document_version.assert_not_awaited()
                delete_keyword.assert_not_called()
                graph_store.assert_not_called()

    async def test_document_delete_cleans_all_versions_in_required_stores(self):
        from app.embedding.router import delete

        req = EmbeddingDeleteRequest(
            kb_id="7",
            document_id="42",
            operation_id="456",
            fencing_token=2,
            delete_all_versions=True,
        )
        pg_repo = Mock()
        pg_repo.delete_document = AsyncMock()
        graph_store = Mock()
        with (
            patch("app.embedding.router.get_pgvector_repository", return_value=pg_repo),
            patch(
                "app.embedding.router.delete_keyword_by_document",
                new=AsyncMock(),
            ) as meili_delete,
            patch(
                "app.embedding.router.build_graph_store_from_settings",
                return_value=graph_store,
            ),
        ):
            await delete(req)

        pg_repo.delete_document.assert_awaited_once_with("7", "42")
        meili_delete.assert_awaited_once_with("7", "42")
        graph_store.delete_document_versions.assert_called_once_with(
            kb_id="7",
            document_id="42",
            content_version=None,
        )

    async def test_gc_deletes_only_requested_version(self):
        from app.embedding.router import delete

        req = EmbeddingDeleteRequest(
            kb_id="7",
            document_id="42",
            operation_id="789",
            fencing_token=1,
            content_version=1,
            delete_all_versions=False,
        )
        pg_repo = Mock()
        pg_repo.delete_document = AsyncMock()
        pg_repo.delete_document_version = AsyncMock()
        graph_store = Mock()
        with (
            patch("app.embedding.router.get_pgvector_repository", return_value=pg_repo),
            patch(
                "app.embedding.router.delete_keyword_by_document"
            ) as meili_all,
            patch(
                "app.embedding.router.delete_keyword_by_document_version",
                new=AsyncMock(),
            ) as meili_version,
            patch(
                "app.embedding.router.build_graph_store_from_settings",
                return_value=graph_store,
            ),
        ):
            await delete(req)

        pg_repo.delete_document.assert_not_awaited()
        meili_all.assert_not_called()
        pg_repo.delete_document_version.assert_awaited_once_with("7", "42", 1)
        meili_version.assert_awaited_once_with("7", "42", 1)
        graph_store.delete_document_versions.assert_called_once_with(
            kb_id="7",
            document_id="42",
            content_version=1,
        )

        req = EmbeddingBuildRequest(
            kb_id="7",
            document_id="42",
            file_path="kb/x",
            file_name="x.txt",
            operation_id="123",
            content_version=2,
            fencing_token=4,
        )
        embeddings = Mock()
        embeddings.aembed_documents = AsyncMock(return_value=[[0.1, 0.2]])
        pg_repo_build = Mock()
        pg_repo_build.upsert_chunks = AsyncMock(return_value=0)
        pg_repo_build.delete_document_version = AsyncMock()
        graph_store = Mock()
        keyword_upsert = AsyncMock()

        with (
            patch("app.embedding.service.get_embeddings", return_value=embeddings),
            patch(
                "app.embedding.service._load_document",
                return_value=[LoadedSegment(content="versioned content", metadata={})],
            ),
            patch("app.embedding.service.get_pgvector_repository", return_value=pg_repo_build),
            patch(
                "app.vectorstore.meili_client.delete_by_document_version",
                new=AsyncMock(),
            ),
            patch("app.embedding.service.upsert_chunks", new=keyword_upsert),
            patch("app.embedding.service.build_graph_store_from_settings", return_value=graph_store),
        ):
            with self.assertRaisesRegex(RuntimeError, "rejected"):
                await build_embedding(req)
            keyword_upsert.assert_not_awaited()
            self.assertFalse(graph_store.method_calls)
            pg_repo_build.upsert_chunks.return_value = 1
            await build_embedding(req)

        upsert_kwargs = pg_repo_build.upsert_chunks.await_args.kwargs
        self.assertEqual(upsert_kwargs["kb_id"], "7")
        self.assertEqual(upsert_kwargs["document_id"], "42")
        self.assertEqual(upsert_kwargs["content_version"], 2)
        self.assertEqual(upsert_kwargs["operation_id"], "123")
        self.assertEqual(upsert_kwargs["fencing_token"], 4)
        chunk_record = upsert_kwargs["chunks"][0]
        keyword_chunk = keyword_upsert.await_args.args[0][0]
        self.assertRegex(keyword_chunk.id, r"^[A-Za-z0-9_-]+$")
        self.assertEqual(keyword_chunk.chunk_id, "42:2:0")
        self.assertEqual(keyword_chunk.chunk_id, chunk_record.chunk_id)
        self.assertEqual(keyword_chunk.content_version, 2)
        self.assertEqual(keyword_chunk.operation_id, "123")
        self.assertEqual(keyword_chunk.fencing_token, 4)
        graph_kwargs = graph_store.upsert_document_graph.call_args.kwargs
        self.assertEqual(graph_kwargs["content_version"], 2)
        self.assertEqual(graph_kwargs["operation_id"], "123")
        self.assertEqual(graph_kwargs["fencing_token"], 4)
    async def test_retry_never_deletes_a_published_version(self):
        req = EmbeddingBuildRequest(
            kb_id="7",
            document_id="42",
            file_path="kb/x",
            file_name="x.txt",
            operation_id="123",
            content_version=2,
            fencing_token=4,
        )
        embeddings = Mock()
        embeddings.aembed_documents = AsyncMock(return_value=[[0.1, 0.2]])
        pg_repo = Mock()
        graph_store = Mock()
        call_order = []
        pg_repo.upsert_chunks = AsyncMock(side_effect=lambda **_kwargs: call_order.append("upsert") or len(_kwargs["chunks"]))
        pg_repo.delete_document_version = AsyncMock(
            side_effect=lambda *_args, **_kwargs: call_order.append("pgvector-delete-v2")
        )
        graph_store.delete_document_versions.side_effect = (
            lambda **_kwargs: call_order.append("neo4j-delete-v2")
        )

        with (
            patch("app.embedding.service.get_embeddings", return_value=embeddings),
            patch(
                "app.embedding.service._load_document",
                return_value=[LoadedSegment(content="versioned content", metadata={})],
            ),
            patch("app.embedding.service.get_pgvector_repository", return_value=pg_repo),
            patch(
                "app.vectorstore.meili_client.delete_by_document_version",
                new=AsyncMock(side_effect=lambda *_args: call_order.append("meili-delete-v2")),
            ) as meili_delete,
            patch("app.embedding.service.upsert_chunks", new=AsyncMock()),
            patch("app.embedding.service.build_graph_store_from_settings", return_value=graph_store),
        ):
            await build_embedding(req)

        pg_repo.delete_document_version.assert_not_awaited()
        meili_delete.assert_not_awaited()
        graph_store.delete_document_versions.assert_not_called()
        self.assertEqual(call_order, ["upsert"])


if __name__ == "__main__":
    unittest.main()
