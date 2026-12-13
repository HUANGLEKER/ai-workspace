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
            with (
                self.subTest(loaded=loaded),
                patch("app.embedding.service.get_embeddings"),
                patch("app.embedding.service._load_document", return_value=loaded),
                patch("app.embedding.service.get_or_create_collection") as collection,
                patch("app.embedding.service.delete_by_document_version") as delete_vector,
                patch("app.embedding.service.delete_keyword_by_document_version") as delete_keyword,
                patch("app.embedding.service.build_graph_store_from_settings") as graph_store,
            ):
                with self.assertRaisesRegex(ValueError, "切片"):
                    await build_embedding(req)
                collection.assert_not_called()
                delete_vector.assert_not_called()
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
        graph_store = Mock()
        with (
            patch("app.embedding.router.delete_vectors_by_document") as chroma_delete,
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

        chroma_delete.assert_called_once_with("7", "42")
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
        graph_store = Mock()
        with (
            patch("app.embedding.router.delete_vectors_by_document") as chroma_all,
            patch(
                "app.embedding.router.delete_vectors_by_document_version"
            ) as chroma_version,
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

        chroma_all.assert_not_called()
        meili_all.assert_not_called()
        chroma_version.assert_called_once_with("7", "42", 1)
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
        collection = Mock()
        graph_store = Mock()
        keyword_upsert = AsyncMock()

        with (
            patch("app.embedding.service.get_embeddings", return_value=embeddings),
            patch(
                "app.embedding.service._load_document",
                return_value=[LoadedSegment(content="versioned content", metadata={})],
            ),
            patch("app.embedding.service.get_or_create_collection", return_value=collection),
            patch("app.embedding.service.delete_by_document_version"),
            patch(
                "app.embedding.service.delete_keyword_by_document_version",
                new=AsyncMock(),
            ),
            patch("app.embedding.service.upsert_chunks", new=keyword_upsert),
            patch("app.embedding.service.build_graph_store_from_settings", return_value=graph_store),
        ):
            await build_embedding(req)

        metadata = collection.upsert.call_args.kwargs["metadatas"][0]
        self.assertEqual(metadata["content_version"], 2)
        self.assertEqual(metadata["operation_id"], "123")
        self.assertEqual(metadata["fencing_token"], 4)
        keyword_chunk = keyword_upsert.await_args.args[0][0]
        self.assertRegex(keyword_chunk.id, r"^[A-Za-z0-9_-]+$")
        self.assertEqual(keyword_chunk.chunk_id, "42:2:0")
        self.assertEqual(keyword_chunk.chunk_id, metadata["chunk_id"])
        self.assertEqual(keyword_chunk.content_version, 2)
        self.assertEqual(keyword_chunk.operation_id, "123")
        self.assertEqual(keyword_chunk.fencing_token, 4)
        graph_kwargs = graph_store.upsert_document_graph.call_args.kwargs
        self.assertEqual(graph_kwargs["content_version"], 2)
        self.assertEqual(graph_kwargs["operation_id"], "123")
        self.assertEqual(graph_kwargs["fencing_token"], 4)
    async def test_retry_cleans_only_target_version_before_writing(self):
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
        collection = Mock()
        graph_store = Mock()
        call_order = []
        collection.upsert.side_effect = lambda **_kwargs: call_order.append("upsert")
        graph_store.delete_document_versions.side_effect = (
            lambda **_kwargs: call_order.append("neo4j-delete-v2")
        )

        with (
            patch("app.embedding.service.get_embeddings", return_value=embeddings),
            patch(
                "app.embedding.service._load_document",
                return_value=[LoadedSegment(content="versioned content", metadata={})],
            ),
            patch("app.embedding.service.get_or_create_collection", return_value=collection),
            patch(
                "app.embedding.service.delete_by_document_version",
                side_effect=lambda *_args: call_order.append("chroma-delete-v2"),
            ) as chroma_delete,
            patch(
                "app.embedding.service.delete_keyword_by_document_version",
                new=AsyncMock(side_effect=lambda *_args: call_order.append("meili-delete-v2")),
            ) as meili_delete,
            patch("app.embedding.service.upsert_chunks", new=AsyncMock()),
            patch("app.embedding.service.build_graph_store_from_settings", return_value=graph_store),
        ):
            await build_embedding(req)

        chroma_delete.assert_called_once_with("7", "42", 2)
        meili_delete.assert_awaited_once_with("7", "42", 2)
        graph_store.delete_document_versions.assert_called_once_with(
            kb_id="7",
            document_id="42",
            content_version=2,
        )
        self.assertEqual(
            call_order[:4],
            [
                "chroma-delete-v2",
                "meili-delete-v2",
                "neo4j-delete-v2",
                "upsert",
            ],
        )


if __name__ == "__main__":
    unittest.main()
