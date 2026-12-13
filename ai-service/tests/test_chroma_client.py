import unittest
from unittest.mock import Mock, patch

from chromadb.errors import NotFoundError

from app.vectorstore.chroma_client import (
    _active_where,
    delete_by_document,
    delete_by_document_version,
    query_active_versions,
)


class ChromaClientTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.client.get_or_create_collection = Mock()
        self.client_patch = patch(
            "app.vectorstore.chroma_client.get_chroma_client",
            return_value=self.client,
        )
        self.client_patch.start()
        self.addCleanup(self.client_patch.stop)

    def test_delete_missing_collection_does_not_create_collection(self):
        self.client.get_collection.side_effect = NotFoundError("collection not found")

        delete_by_document("7", "42")

        self.client.get_or_create_collection.assert_not_called()

    def test_delete_propagates_connection_error(self):
        self.client.get_collection.side_effect = RuntimeError("chroma unavailable")

        with self.assertRaisesRegex(RuntimeError, "unavailable"):
            delete_by_document("7", "42")

    def test_delete_version_two_keeps_version_one(self):
        collection = Mock()
        self.client.get_collection.return_value = collection
        collection.get.return_value = {
            "ids": ["42:1:0", "42:2:0"],
            "metadatas": [
                {"document_id": "42", "content_version": 1},
                {"document_id": "42", "content_version": 2},
            ],
        }

        delete_by_document_version("7", "42", 2)

        collection.delete.assert_called_once_with(ids=["42:2:0"])

    def test_delete_version_one_includes_legacy(self):
        collection = Mock()
        self.client.get_collection.return_value = collection
        collection.get.return_value = {
            "ids": ["42_0", "42:1:0", "42:2:0"],
            "metadatas": [
                {"document_id": "42"},
                {"document_id": "42", "content_version": 1},
                {"document_id": "42", "content_version": 2},
            ],
        }

        delete_by_document_version("7", "42", 1)

        collection.delete.assert_called_once_with(ids=["42_0", "42:1:0"])
    def test_active_where_uses_and_for_singleton_and_or_for_multiple(self):
        singleton = _active_where([("42", 2)])
        self.assertEqual(
            singleton,
            {
                "$and": [
                    {"document_id": {"$eq": "42"}},
                    {"content_version": {"$eq": 2}},
                ]
            },
        )
        multiple = _active_where([("42", 2), ("43", 3)])
        self.assertEqual(len(multiple["$or"]), 2)

    def test_query_active_versions_batches_and_skips_empty_map(self):
        collection = Mock()
        self.client.get_collection.return_value = collection
        collection.query.return_value = {
            "documents": [[]],
            "metadatas": [[]],
            "distances": [[]],
        }

        self.assertEqual(query_active_versions("7", [0.1], {}, 4), [])
        collection.query.assert_not_called()

        query_active_versions(
            "7",
            [0.1],
            {"42": 2, "43": 3, "44": 4},
            4,
            batch_size=2,
        )
        self.assertEqual(collection.query.call_count, 2)
        second_where = collection.query.call_args_list[1].kwargs["where"]
        self.assertNotIn("$or", second_where)

    def test_query_active_version_one_accepts_legacy_and_rejects_v2(self):
        collection = Mock()
        self.client.get_collection.return_value = collection
        collection.get.return_value = {
            "ids": ["42_0", "42:1:0", "42:2:0"],
            "metadatas": [
                {"document_id": "42"},
                {"document_id": "42", "content_version": 1},
                {"document_id": "42", "content_version": 2},
            ],
        }
        collection.query.return_value = {
            "documents": [["legacy", "v1", "v2"]],
            "metadatas": [[
                {"document_id": "42", "chunk_id": "42_0"},
                {"document_id": "42", "chunk_id": "42:1:0", "content_version": 1},
                {"document_id": "42", "chunk_id": "42:2:0", "content_version": 2},
            ]],
            "distances": [[0.3, 0.2, 0.1]],
        }

        sources = query_active_versions("7", [0.1], {"42": 1}, 4)

        self.assertEqual([source.chunk_id for source in sources], ["42:1:0", "42_0"])
        self.assertEqual(collection.query.call_args.kwargs["n_results"], 4)

    def test_query_never_treats_a_concurrent_v2_hit_as_legacy(self):
        collection = self.client.get_collection.return_value
        collection.get.return_value = {
            "ids": ["42:1:0"],
            "metadatas": [{"document_id": "42", "content_version": 1}],
        }
        collection.query.return_value = {
            "documents": [["unpublished"]],
            "metadatas": [[{"document_id": "42", "chunk_id": "42:2:0", "content_version": 2}]],
            "distances": [[0.1]],
        }
        self.assertEqual(query_active_versions("7", [0.1], {"42": 1}, 1), [])

    def test_query_batch_v1_uses_bounded_top_k_without_full_metadata_scan(self):
        collection = self.client.get_collection.return_value
        collection.query.return_value = {
            "documents": [["legacy", "current"]],
            "metadatas": [[
                {"document_id": "42", "chunk_id": "42_0"},
                {"document_id": "43", "chunk_id": "43:1:0", "content_version": 1},
            ]],
            "distances": [[0.2, 0.1]],
        }
        sources = query_active_versions("7", [0.1], {"42": 1, "43": 1}, 2)
        self.assertEqual([source.chunk_id for source in sources], ["43:1:0", "42_0"])
        collection.get.assert_not_called()
        collection.query.assert_called_once()
        self.assertEqual(collection.query.call_args.kwargs["n_results"], 2)

    def test_staged_v2_cannot_hide_nearest_legacy_hit(self):
        collection = self.client.get_collection.return_value
        collection.get.return_value = {
            "ids": ["42_0", "42:2:0"],
            "metadatas": [{"document_id": "42"}, {"document_id": "42", "content_version": 2}],
        }
        collection.query.side_effect = [
            {
                "documents": [["new"]],
                "metadatas": [[{"document_id": "42", "chunk_id": "42:2:0", "content_version": 2}]],
                "distances": [[0.1]],
            },
            {
                "documents": [["legacy"]],
                "metadatas": [[{"document_id": "42", "chunk_id": "42_0"}]],
                "distances": [[0.2]],
            },
        ]
        sources = query_active_versions("7", [0.1], {"42": 1}, 1)
        self.assertEqual([source.chunk_id for source in sources], ["42_0"])
        self.assertEqual(collection.query.call_args.kwargs["ids"], ["42_0"])

    def test_strict_query_rechecks_returned_document_and_version(self):
        self.client.get_collection.return_value.query.return_value = {
            "documents": [["old", "unknown", "wrong document"]],
            "metadatas": [[
                {"document_id": "42", "chunk_id": "42:2:0", "content_version": 2},
                {"document_id": "42", "chunk_id": "42_0"},
                {"document_id": "43", "chunk_id": "43:3:0", "content_version": 3},
            ]],
            "distances": [[0.1, 0.2, 0.3]],
        }
        self.assertEqual(query_active_versions("7", [0.1], {"42": 3}, 4), [])


if __name__ == "__main__":
    unittest.main()
