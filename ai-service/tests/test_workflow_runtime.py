import json
import unittest
from unittest.mock import AsyncMock, Mock, patch


class WorkflowRuntimeTest(unittest.IsolatedAsyncioTestCase):
    async def test_condition_routes_only_matching_branch(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "check", "type": "condition", "data": {"expression": "{{input}} == 'go'"}},
                {"id": "yes", "type": "transform", "data": {"template": "YES {{input}}"}},
                {"id": "no", "type": "transform", "data": {"template": "NO {{input}}"}},
                {"id": "end", "type": "end", "data": {}},
            ],
            "edges": [
                {"source": "start", "target": "check"},
                {"source": "check", "target": "yes", "sourceHandle": "true"},
                {"source": "check", "target": "no", "sourceHandle": "false"},
                {"source": "yes", "target": "end"},
                {"source": "no", "target": "end"},
            ],
        }

        result = await run_definition(json.dumps(definition), {"input": "stop"}, None)

        self.assertEqual(result["result"], "NO stop")
        self.assertIn("no", result["vars"])
        self.assertNotIn("yes", result["vars"])

    async def test_switch_routes_by_edge_label_with_default_fallback(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "route", "type": "switch", "data": {"value": "{{tier}}"}},
                {"id": "pro", "type": "transform", "data": {"template": "PRO"}},
                {"id": "fallback", "type": "transform", "data": {"template": "DEFAULT"}},
            ],
            "edges": [
                {"source": "start", "target": "route"},
                {"source": "route", "target": "pro", "label": "pro"},
                {"source": "route", "target": "fallback", "label": "default"},
            ],
        }

        result = await run_definition(json.dumps(definition), {"tier": "team"}, None)

        self.assertEqual(result["result"], "DEFAULT")
        self.assertNotIn("pro", result["vars"])

    async def test_transform_can_emit_json_output(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "shape",
                    "type": "transform",
                    "data": {"template": '{"message": "{{input}}", "ok": true}', "format": "json"},
                },
            ],
            "edges": [{"source": "start", "target": "shape"}],
        }

        result = await run_definition(json.dumps(definition), {"input": "hello"}, None)

        self.assertEqual(result["result"], {"message": "hello", "ok": True})

    async def test_loop_renders_each_item_and_join_merges_outputs(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "loop", "type": "loop", "data": {"items": ["a", "b"], "template": "{{item}}:{{input}}"}},
                {"id": "join", "type": "join", "data": {"separator": "|"}},
            ],
            "edges": [
                {"source": "start", "target": "loop"},
                {"source": "loop", "target": "join"},
            ],
        }

        result = await run_definition(json.dumps(definition), {"input": "ok"}, None)

        self.assertEqual(result["result"], "a:ok|b:ok")

    async def test_parallel_runs_branches_and_code_can_transform_result(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "parallel",
                    "type": "parallel",
                    "data": {
                        "branches": [
                            {"id": "left", "template": "L:{{input}}"},
                            {"id": "right", "template": "R:{{input}}"},
                        ]
                    },
                },
                {"id": "code", "type": "code", "data": {"expression": "len(parallel)"}},
            ],
            "edges": [
                {"source": "start", "target": "parallel"},
                {"source": "parallel", "target": "code"},
            ],
        }

        result = await run_definition(json.dumps(definition), {"input": "x"}, None)

        self.assertEqual(result["result"], 2)

    async def test_retry_retries_embedded_node_until_success(self):
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "retry",
                    "type": "retry",
                    "data": {
                        "maxRetries": 2,
                        "node": {
                            "id": "unstable",
                            "type": "code",
                            "data": {
                                "expression": "attempt if attempt >= 2 else fail('not yet')"
                            },
                        },
                    },
                },
            ],
            "edges": [{"source": "start", "target": "retry"}],
        }

        result = await run_definition(json.dumps(definition), {}, None)

        self.assertEqual(result["result"], 2)
        self.assertEqual(result["vars"]["retry"]["retry_count"], 1)

    async def test_wait_approval_memory_webhook_rag_and_agent_nodes_have_runtime_outputs(self):
        from app.models.memory import MemoryReference
        from app.workflow.engine import run_definition

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "wait", "type": "wait", "data": {"seconds": 0}},
                {"id": "approval", "type": "approval", "data": {"approverId": 1}},
                {"id": "memory", "type": "memory", "data": {}},
                {"id": "webhook", "type": "webhook", "data": {"url": "https://example.test/hook", "payload": "{\"ok\": true}"}},
                {"id": "rag", "type": "rag", "data": {"query": "{{input}}"}},
                {"id": "agent", "type": "agent", "data": {"input": "{{rag}}"}},
            ],
            "edges": [
                {"source": "start", "target": "wait"},
                {"source": "wait", "target": "approval"},
                {"source": "approval", "target": "memory"},
                {"source": "memory", "target": "webhook"},
                {"source": "webhook", "target": "rag"},
                {"source": "rag", "target": "agent"},
            ],
        }

        fake_response = Mock()
        fake_response.status_code = 200
        fake_response.text = "accepted"
        fake_response.json.return_value = {"data": {"status": "completed", "outputs": {"result": "agent done"}}}
        fake_response.raise_for_status.return_value = None

        with patch("httpx.AsyncClient.request", AsyncMock(return_value=fake_response)):
            result = await run_definition(
                json.dumps(definition),
                {"input": "question"},
                None,
                [MemoryReference(memory_id=1, content="Use concise answers.", score=0.9)],
            )

        self.assertEqual(result["vars"]["wait"]["status"], "WAITING_COMPLETED")
        self.assertEqual(result["vars"]["approval"]["status"], "APPROVAL_REQUIRED")
        self.assertIn("Use concise answers.", result["vars"]["memory"])
        self.assertEqual(result["vars"]["webhook"]["status_code"], 200)
        self.assertEqual(result["vars"]["rag"]["outputs"]["result"], "agent done")
        self.assertEqual(result["result"]["outputs"]["result"], "agent done")


if __name__ == "__main__":
    unittest.main()
