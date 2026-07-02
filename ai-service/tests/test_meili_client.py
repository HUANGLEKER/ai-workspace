import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.vectorstore import meili_client


class _Response:
    """模拟 httpx 响应对象，仅实现测试需要的方法。"""

    def __init__(self, payload=None):
        self.payload = payload or {}

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class MeiliClientTests(unittest.IsolatedAsyncioTestCase):
    """覆盖 MeiliSearch 客户端的写入、删除和过滤表达式。"""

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
                id="doc1_0",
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
        self.assertEqual(document_calls[0][1]["json"][0]["id"], "doc1_0")
        self.assertEqual(document_calls[0][1]["json"][0]["kb_id"], "kb1")
        self.assertTrue(any(call[0].endswith("/filterable-attributes") for call in put_calls))
        self.assertTrue(any(call[0].endswith("/searchable-attributes") for call in put_calls))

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

    async def test_delete_by_kb_filters_by_kb(self):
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
