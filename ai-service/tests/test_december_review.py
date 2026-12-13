import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from app.agent.service import run_agent
from app.models.agent import AgentRunRequest
from app.llm.run_context import normalize_usage, run_context
from app.workflow.engine import _next_node_id
from app.vectorstore import meili_client


class ReviewTests(unittest.IsolatedAsyncioTestCase):
    def test_branches(self):
        node = {"type": "switch"}
        edges = [{"case": "red", "target": "r"}, {"branch": "blue", "target": "b"}]
        self.assertEqual(_next_node_id(node, "blue", edges), "b")
        with self.assertRaises(ValueError):
            _next_node_id(node, "other", edges)
        with self.assertRaises(ValueError):
            _next_node_id(node, "red", edges * 2)
        for value in (False, 0):
            self.assertEqual(_next_node_id(node, value, edges + [{"condition": value, "target": "x"}]), "x")

    def test_partial_usage(self):
        usage = normalize_usage(SimpleNamespace(usage_metadata={"input_tokens": 5}))
        self.assertEqual(usage, {"prompt_tokens": 5, "completion_tokens": None, "total_tokens": None})

    async def test_default_child_and_text_blocks(self):
        llm = AsyncMock()
        llm.ainvoke.return_value = SimpleNamespace(content=[{"type": "tool_use", "text": "secret"},
                                                            {"type": "text", "text": "hello"}])
        with run_context({"api_key": "parent", "api_base": "https://parent.invalid"}), patch(
            "app.llm.provider._build_chat_llm", return_value=llm
        ) as factory:
            req = AgentRunRequest(input="q", session_id="1")
            self.assertEqual((await run_agent(req)).output, "hello")
            self.assertNotEqual(factory.call_args.kwargs["api_key"], "parent")
            llm.ainvoke.return_value = SimpleNamespace(content=" ")
            with self.assertRaises(ValueError):
                await run_agent(req)

    async def test_global_ranking(self):
        client = MagicMock()
        client.__aenter__.return_value = client
        versions = {str(i): 1 for i in range(65)}

        async def search(url, json):
            doc = "64" if "document_id = '64'" in json["filter"] else "0"
            result = MagicMock()
            result.json.return_value = {"hits": [{"document_id": doc, "chunk_id": doc,
                                                  "_rankingScore": .9 if doc == "64" else .1}]}
            return result

        client.post = search
        with patch.object(meili_client.httpx, "AsyncClient", return_value=client), patch.object(
            meili_client, "_ensure_index", new=AsyncMock()
        ):
            for mapping in (versions, dict(reversed(versions.items()))):
                result = await meili_client.search_chunks("1", "q", 1, mapping)
                self.assertEqual(result[0].chunk_id, "64")

    async def test_structured_rag_evaluation_counts_empty_answer_as_failure(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        async def stream(req):
            if req.question == "valid":
                yield 'data: {"type":"token","token":[{"type":"text","text":"hello"}]}\n\n'
            yield "data: [DONE]\n\n"

        cases = [EvalCase(id=i, datasetId=1, input=q) for i, q in enumerate(("valid", "empty"), 1)]
        with patch("app.evaluation.runner.stream_rag_chat", new=stream):
            summary, rows = await run_evaluation_experiment(1, "rag", 1, {}, cases)
        self.assertIn("hello", str(rows[0]))
        self.assertTrue(rows[1]["errorMsg"])
        self.assertEqual(summary["successful_cases"], 1)
