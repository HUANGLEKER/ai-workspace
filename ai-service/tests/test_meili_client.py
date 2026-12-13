import unittest
from dataclasses import replace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from app.vectorstore import meili_client


class _Response:
    """模拟 httpx 响应对象，仅实现测试需要的方法。"""

    def __init__(self, payload=None, status_code=200):
        self.payload = payload or {}
        self.status_code = status_code

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class MeiliClientTests(unittest.IsolatedAsyncioTestCase):
    """覆盖 MeiliSearch 客户端的写入、删除和过滤表达式。"""

    def test_meilisearch_timeout_defaults_to_ten_seconds(self):
        self.assertEqual(meili_client.settings.meilisearch_timeout, 10.0)

    async def test_upsert_waits_for_task_terminal_success(self):
        task_statuses = iter(["enqueued", "processing", "succeeded"])
        task_gets = []
        client = MagicMock()

        async def fake_get(url, **_kwargs):
            if "/tasks/9" in url:
                task_gets.append(url)
                return _Response({"status": next(task_statuses)})
            return _Response()

        async def fake_post(url, **_kwargs):
            if url.endswith("/documents"):
                document = _kwargs["json"][0]
                self.assertRegex(document["id"], r"^[A-Za-z0-9_-]+$")
                self.assertEqual(document["chunk_id"], "doc1:2:0")
                return _Response({"taskUid": 9})
            return _Response()

        client.get = fake_get
        client.post = fake_post
        client.put = AsyncMock(return_value=_Response())
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)
        chunk = meili_client.MeiliChunk(
            kb_id="kb1",
            document_id="doc1",
            chunk_id="doc1:2:0",
            chunk_index=0,
            file_name="a.md",
            content="alpha",
            content_version=2,
            operation_id="123",
            fencing_token=4,
        )

        with (
            patch.object(meili_client.httpx, "AsyncClient", return_value=client),
            patch.object(meili_client.asyncio, "sleep", new=AsyncMock()),
        ):
            await meili_client.upsert_chunks([chunk])

        self.assertEqual(len(task_gets), 3)

    async def test_upsert_raises_when_task_fails(self):
        client = MagicMock()

        async def fake_get(url, **_kwargs):
            if "/tasks/9" in url:
                return _Response(
                    {"status": "failed", "error": {"message": "bad document"}}
                )
            return _Response()

        async def fake_post(url, **_kwargs):
            if url.endswith("/documents"):
                return _Response({"taskUid": 9})
            return _Response()

        client.get = fake_get
        client.post = fake_post
        client.put = AsyncMock(return_value=_Response())
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)
        chunk = meili_client.MeiliChunk(
            kb_id="kb1",
            document_id="doc1",
            chunk_id="doc1:2:0",
            chunk_index=0,
            file_name="a.md",
            content="alpha",
            content_version=2,
            operation_id="123",
            fencing_token=4,
        )

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            with self.assertRaisesRegex(RuntimeError, "bad document"):
                await meili_client.upsert_chunks([chunk])

    async def test_upsert_chunks_sends_expected_payload(self):
        """写入切片时应先确保索引配置，再提交文档 payload。"""
        post_calls = []
        patch_calls = []
        put_calls = []

        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())

        async def fake_post(url, **kwargs):
            post_calls.append((url, kwargs))
            return _Response()

        async def fake_patch(url, **kwargs):
            patch_calls.append((url, kwargs))
            return _Response()

        async def fake_put(url, **kwargs):
            put_calls.append((url, kwargs))
            return _Response()

        client.post = fake_post
        client.patch = fake_patch
        client.put = fake_put
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        chunks = [
            meili_client.MeiliChunk(
                kb_id="kb1",
                document_id="doc1",
                chunk_id="doc1_0",
                chunk_index=0,
                file_name="a.md",
                content="alpha",
            )
        ]

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            await meili_client.upsert_chunks(chunks)

        document_calls = [call for call in post_calls if call[0].endswith("/documents")]
        self.assertEqual(len(document_calls), 1)
        self.assertEqual(document_calls[0][1]["json"][0]["id"], chunks[0].id)
        self.assertEqual(document_calls[0][1]["json"][0]["chunk_id"], "doc1_0")
        self.assertEqual(chunks[0].id, replace(chunks[0], operation_id="new", fencing_token=2).id)
        self.assertNotEqual(chunks[0].id, replace(chunks[0], kb_id="other").id)
        self.assertNotEqual(chunks[0].id, replace(chunks[0], chunk_id="doc1:2:0").id)
        self.assertEqual(document_calls[0][1]["json"][0]["kb_id"], "kb1")
        self.assertTrue(any(call[0].endswith("/filterable-attributes") for call in put_calls))
        self.assertTrue(any(call[0].endswith("/searchable-attributes") for call in put_calls))

    async def test_delete_by_document_waits_for_task_success(self):
        client = MagicMock()

        async def fake_get(url, **_kwargs):
            if "/tasks/11" in url:
                return _Response({"status": "succeeded"})
            return _Response()

        async def fake_post(url, **_kwargs):
            return _Response({"taskUid": 11})

        client.get = fake_get
        client.post = fake_post
        client.put = AsyncMock(return_value=_Response())
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch.object(meili_client.httpx, "AsyncClient", return_value=client),
            patch.object(meili_client, "_wait_for_task", new=AsyncMock()) as wait,
        ):
            await meili_client.delete_by_document("kb1", "doc1")

        wait.assert_any_await(client, 11)

    async def test_delete_by_kb_waits_for_task_success(self):
        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())
        client.post = AsyncMock(return_value=_Response({"taskUid": 12}))
        client.put = AsyncMock(return_value=_Response())
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch.object(meili_client.httpx, "AsyncClient", return_value=client),
            patch.object(meili_client, "_wait_for_task", new=AsyncMock()) as wait,
        ):
            await meili_client.delete_by_kb("kb1")

        wait.assert_any_await(client, 12)

    async def test_delete_by_document_filters_by_kb_and_document(self):
        """按文档删除时必须同时限定 kb_id 与 document_id，避免误删其他知识库。"""
        post_calls = []
        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())
        client.patch = AsyncMock(return_value=_Response())
        client.put = AsyncMock(return_value=_Response())

        async def fake_post(url, **kwargs):
            post_calls.append((url, kwargs))
            return _Response()

        client.post = fake_post
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            await meili_client.delete_by_document("kb1", "doc1")

        self.assertEqual(post_calls[-1][1]["json"]["filter"], "kb_id = 'kb1' AND document_id = 'doc1'")

    async def test_delete_version_missing_index_is_idempotent_success(self):
        request = httpx.Request("GET", "http://meili.test/index")
        missing = httpx.Response(404, request=request)
        client = MagicMock()
        client.get = AsyncMock(return_value=missing)
        client.post = AsyncMock(return_value=_Response())
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            await meili_client.delete_by_document_version("kb1", "doc1", 2)

        client.post.assert_not_awaited()

    async def test_delete_version_propagates_non_not_found_error(self):
        request = httpx.Request("GET", "http://meili.test/index")
        unauthorized = httpx.Response(401, request=request)
        client = MagicMock()
        client.get = AsyncMock(return_value=unauthorized)
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            with self.assertRaises(httpx.HTTPStatusError):
                await meili_client.delete_by_document_version("kb1", "doc1", 2)

    async def test_delete_by_document_version_filters_exact_target(self):
        """版本删除必须同时限定知识库、文档和 content_version。"""
        post_calls = []
        put_calls = []
        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())

        async def fake_post(url, **kwargs):
            post_calls.append((url, kwargs))
            return _Response()

        async def fake_put(url, **kwargs):
            put_calls.append((url, kwargs))
            return _Response()

        client.post = fake_post
        client.put = fake_put
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            await meili_client.delete_by_document_version("kb1", "doc1", 2)

        self.assertEqual(
            post_calls[-1][1]["json"]["filter"],
            "kb_id = 'kb1' AND document_id = 'doc1' AND content_version = 2",
        )

    async def test_search_chunks_filters_active_versions_and_rejects_stale_hits(self):
        post_calls = []
        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())
        client.put = AsyncMock(return_value=_Response())

        async def fake_post(url, **kwargs):
            post_calls.append((url, kwargs))
            if url.endswith("/search"):
                return _Response(
                    {
                        "hits": [
                            {
                                "document_id": "doc1",
                                "content_version": 2,
                                "chunk_id": "doc1:2:0",
                                "content": "active",
                            },
                            {
                                "document_id": "doc1",
                                "content_version": 1,
                                "chunk_id": "doc1:1:0",
                                "content": "stale",
                            },
                        ]
                    }
                )
            return _Response()

        client.post = fake_post
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            sources = await meili_client.search_chunks(
                "kb1",
                "alpha",
                4,
                {"doc1": 2},
            )

        search_payload = next(
            call[1]["json"] for call in post_calls if call[0].endswith("/search")
        )
        self.assertIn("document_id = 'doc1'", search_payload["filter"])
        self.assertIn("content_version = 2", search_payload["filter"])
        self.assertEqual([source.chunk_id for source in sources], ["doc1:2:0"])

    async def test_search_chunks_empty_active_map_skips_request(self):
        with patch.object(meili_client.httpx, "AsyncClient") as client_cls:
            sources = await meili_client.search_chunks("kb1", "alpha", 4, {})

        self.assertEqual(sources, [])
        client_cls.assert_not_called()

        """按知识库删除时只限定 kb_id，清理该库下的全部关键词切片。"""
        post_calls = []
        client = MagicMock()
        client.get = AsyncMock(return_value=_Response())
        client.patch = AsyncMock(return_value=_Response())
        client.put = AsyncMock(return_value=_Response())

        async def fake_post(url, **kwargs):
            post_calls.append((url, kwargs))
            return _Response()

        client.post = fake_post
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with patch.object(meili_client.httpx, "AsyncClient", return_value=client):
            await meili_client.delete_by_kb("kb1")

        self.assertEqual(post_calls[-1][1]["json"]["filter"], "kb_id = 'kb1'")


if __name__ == "__main__":
    unittest.main()
