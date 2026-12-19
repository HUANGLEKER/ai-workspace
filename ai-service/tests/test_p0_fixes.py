import asyncio
import io
import threading
import unittest
from unittest.mock import MagicMock, patch


class DocxLoaderRegressionTests(unittest.TestCase):
    def test_load_real_docx_extracts_content_with_docx2txt(self):
        from docx import Document

        from app.embedding.service import _load_document

        doc = Document()
        doc.add_paragraph("AI Workspace DOCX 解析回归测试内容。")
        doc.add_paragraph("第二段：支持 pgvector 1.0.0 检索。")
        buf = io.BytesIO()
        doc.save(buf)
        raw_bytes = buf.getvalue()

        fake_resp = MagicMock()
        fake_resp.read.return_value = raw_bytes
        fake_minio = MagicMock()
        fake_minio.get_object.return_value = fake_resp

        with (
            patch("app.embedding.service._get_minio_client", return_value=fake_minio),
            patch("app.embedding.service.settings.ocr_enabled", False),
        ):
            segments = _load_document("kb/sample.docx", "sample.docx")

        self.assertTrue(segments)
        combined = "\n".join(seg.content for seg in segments)
        self.assertIn("AI Workspace DOCX 解析回归测试内容。", combined)
        self.assertIn("第二段：支持 pgvector 1.0.0 检索。", combined)
        self.assertEqual(segments[0].metadata.get("source_kind"), "text")
        fake_resp.close.assert_called_once()
        fake_resp.release_conn.assert_called_once()


class WebSearchRegressionTests(unittest.IsolatedAsyncioTestCase):
    async def test_duckduckgo_uses_bounded_thread_pool_and_truncates(self):
        from app.utils import web_search as ws

        caller_thread = threading.get_ident()
        seen = {}

        class FakeDDGS:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def text(self, query, max_results=5):
                seen["thread"] = threading.get_ident()
                seen["query"] = query
                seen["max_results"] = max_results
                return [
                    {
                        "title": "Result 1",
                        "href": "https://example.com/1",
                        "body": "x" * 200,
                    },
                    {
                        "title": "Result 2",
                        "href": "https://example.com/2",
                        "body": "short body",
                    },
                ]

        with (
            patch.object(ws.settings, "web_search_max_content", 50),
            patch.object(ws.settings, "web_search_max_results", 5),
            patch.object(ws.settings, "web_search_timeout", 5.0),
            patch.object(ws, "_create_ddgs", return_value=FakeDDGS()),
        ):
            results = await ws.search_web_results("ai workspace", top_k=10)

        self.assertEqual(seen["query"], "ai workspace")
        self.assertEqual(seen["max_results"], 5)
        self.assertNotEqual(seen["thread"], caller_thread)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0].source_type, "web")
        self.assertEqual(results[0].file_name, "https://example.com/1")
        self.assertIn("…（已截断）", results[0].content)
        self.assertEqual(results[0].score, 1.0)
        self.assertEqual(results[1].score, 0.5)

    async def test_duckduckgo_fallback_on_timeout_and_exception(self):
        from app.utils import web_search as ws

        async def slow_provider(_query, _top_k):
            await asyncio.sleep(5)
            return []

        with (
            patch.object(ws.settings, "web_search_timeout", 0.05),
            patch.dict(ws._PROVIDERS, {"duckduckgo": slow_provider}),
        ):
            self.assertEqual(await ws.search_web_results("slow"), [])

        with (
            patch.object(ws.settings, "web_search_timeout", 5.0),
            patch.object(ws, "_create_ddgs", side_effect=RuntimeError("boom")),
        ):
            self.assertEqual(await ws.search_web_results("err"), [])

    async def test_duckduckgo_real_import_has_no_async_ddgs_mismatch(self):
        from app.utils import web_search as ws

        client = ws._create_ddgs()
        self.assertTrue(hasattr(client, "text"))


class SSEKeepaliveCancellationTests(unittest.IsolatedAsyncioTestCase):
    async def test_emits_keepalive_and_delivers_eventual_frame(self):
        from app.utils.sse import with_keepalive

        closed = False

        async def source():
            nonlocal closed
            try:
                await asyncio.sleep(0.08)
                yield "data: hello\n\n"
                yield "data: [DONE]\n\n"
            finally:
                closed = True

        frames = [chunk async for chunk in with_keepalive(source(), interval=0.025)]
        self.assertIn(": keepalive\n\n", frames)
        self.assertIn("data: hello\n\n", frames)
        self.assertEqual(frames[-1], "data: [DONE]\n\n")
        self.assertTrue(closed)

    async def test_cancel_during_keepalive_wait_cancels_task_and_closes_source(self):
        from app.utils.sse import with_keepalive

        started = asyncio.Event()
        cancelled = False
        closed = False

        async def source():
            nonlocal cancelled, closed
            try:
                started.set()
                await asyncio.sleep(10)
                yield "data: never\n\n"
            except asyncio.CancelledError:
                cancelled = True
                raise
            finally:
                closed = True

        stream = with_keepalive(source(), interval=0.02)
        first = await stream.__anext__()
        self.assertEqual(first, ": keepalive\n\n")
        self.assertTrue(started.is_set())

        await stream.aclose()
        # Allow any event-loop callbacks to flush
        await asyncio.sleep(0)
        self.assertTrue(cancelled, "underlying __anext__ task must be cancelled on disconnect")
        self.assertTrue(closed, "underlying async generator must be closed in finally")

    async def test_cancel_during_token_stream_cancels_and_closes_source(self):
        from app.utils.sse import with_keepalive

        cancelled = False
        closed = False
        token_blocked = asyncio.Event()

        async def source():
            nonlocal cancelled, closed
            try:
                yield "data: tok1\n\n"
                token_blocked.set()
                await asyncio.sleep(10)
                yield "data: tok2\n\n"
            except asyncio.CancelledError:
                cancelled = True
                raise
            finally:
                closed = True

        async def consumer():
            stream = with_keepalive(source(), interval=5.0)
            try:
                item = await stream.__anext__()
                self.assertEqual(item, "data: tok1\n\n")
                await stream.__anext__()
            finally:
                await stream.aclose()

        task = asyncio.create_task(consumer())
        await token_blocked.wait()
        await asyncio.sleep(0.01)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task

        self.assertTrue(cancelled)
        self.assertTrue(closed)

    async def test_cancel_during_tool_execution_cancels_awaited_tool(self):
        from app.utils.sse import with_keepalive

        tool_started = asyncio.Event()
        tool_cancelled = False
        source_closed = False

        async def fake_tool():
            nonlocal tool_cancelled
            try:
                tool_started.set()
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                tool_cancelled = True
                raise

        async def source():
            nonlocal source_closed
            try:
                await fake_tool()
                yield "data: tool_done\n\n"
            finally:
                source_closed = True

        stream = with_keepalive(source(), interval=0.02)
        keepalive = await stream.__anext__()
        self.assertEqual(keepalive, ": keepalive\n\n")
        self.assertTrue(tool_started.is_set())

        await stream.aclose()
        await asyncio.sleep(0)
        self.assertTrue(tool_cancelled, "in-flight tool coroutine must be cancelled")
        self.assertTrue(source_closed, "source generator must be closed")


if __name__ == "__main__":
    unittest.main()
