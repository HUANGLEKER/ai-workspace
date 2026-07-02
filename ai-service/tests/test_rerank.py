import unittest
from unittest.mock import patch

from app.rag import rerank


class _Response:
    """模拟 rerank API 响应对象。"""

    def __init__(self, payload=None):
        self.payload = payload or {}

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class _RerankClient:
    """模拟 httpx.AsyncClient，仅覆盖 rerank 测试需要的异步上下文和 post。"""

    def __init__(self, response=None, error=None):
        self.response = response or _Response()
        self.error = error

    async def __aenter__(self):
        if self.error:
            raise self.error
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return None

    async def post(self, *args, **kwargs):
        return self.response


class RerankFallbackTests(unittest.IsolatedAsyncioTestCase):
    """覆盖 rerank 调用失败时的 fail-open 行为。"""

    async def test_rerank_falls_back_to_original_order_when_api_fails(self):
        """rerank API 异常时，应返回原始顺序的前 top_n 个下标。"""
        client = _RerankClient(error=RuntimeError("rerank down"))

        with (
            patch.object(rerank.settings, "rerank_enabled", True),
            patch.object(rerank.httpx, "AsyncClient", return_value=client),
        ):
            result = await rerank.rerank("alpha", ["doc-a", "doc-b", "doc-c"], top_n=2)

        self.assertEqual(result, [0, 1])

    async def test_rerank_falls_back_when_api_returns_no_valid_indexes(self):
        """rerank API 返回空结果或越界下标时，也应回退到原始顺序。"""
        client = _RerankClient(response=_Response({"results": [{"index": 10}, {"index": -1}, {}]}))

        with (
            patch.object(rerank.settings, "rerank_enabled", True),
            patch.object(rerank.httpx, "AsyncClient", return_value=client),
        ):
            result = await rerank.rerank("alpha", ["doc-a", "doc-b", "doc-c"], top_n=2)

        self.assertEqual(result, [0, 1])


if __name__ == "__main__":
    unittest.main()
