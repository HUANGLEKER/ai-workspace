import hashlib
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch


class WorkflowReportRegressionsTest(unittest.IsolatedAsyncioTestCase):
    async def test_parallel_write_retry_rejected_before_execution(self):
        from app.workflow.engine import WorkflowExecutionError, run_definition

        for kind in ("webhook", "agent"):
            child = {"type": "retry", "data": {"node": {"type": kind}}}
            data = {"maxRetries": 1, "branches": [{"node": child}]}
            graph = {"nodes": [{"id": "p", "type": "parallel", "data": data}]}
            with patch("app.workflow.engine._run_node", new_callable=AsyncMock) as run:
                with self.assertRaisesRegex(WorkflowExecutionError, "非幂等"):
                    await run_definition(json.dumps(graph), {}, None)
                run.assert_not_awaited()

    async def test_branch_without_routes_fails_before_execution(self):
        from app.workflow.engine import run_definition
        from app.workflow.service import run_workflow

        for kind in ("condition", "switch"):
            graph = {
                "nodes": [{"id": "a", "type": "start"}, {"id": "b", "type": kind}],
                "edges": [{"source": "a", "target": "b"}],
            }
            with patch("app.workflow.engine._run_node", new_callable=AsyncMock) as run:
                with self.assertRaisesRegex(ValueError, "出边"):
                    await run_definition(json.dumps(graph), {}, None)
                response = await run_workflow(self._reliable_request(graph))
                self.assertEqual(response.status, "FAILED")
                self.assertEqual(response.error.code, "INVALID_DEFINITION")
                run.assert_not_awaited()

    def test_quoted_placeholders_preserve_literal_content(self):
        from app.workflow.engine import _eval_expression

        for value in ("O'Brien", r"ab\ncd", 'a"b', "line\nbreak", "{{input}}"):
            self.assertTrue(_eval_expression("'{{input}}' == input", {"input": value}))
            self.assertEqual(_eval_expression('"prefix {{input}}"', {"input": value}), "prefix " + value)

    def _reliable_request(self, definition, inputs=None, checkpoint=None, resources=None):
        from app.models.workflow import WorkflowRunRequest

        canonical = json.dumps(definition, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return WorkflowRunRequest(
            workflow_id="wf-1",
            run_id="1",
            operation_id="2",
            generation=1,
            fencing_token=1,
            definition_hash=f"sha256:{hashlib.sha256(canonical.encode()).hexdigest()}",
            definition_snapshot=canonical,
            definition=definition,
            inputs=inputs if inputs is not None else {"input": "hi"},
            checkpoint=checkpoint or {},
            resources=resources or {},
        )

    def _linear_graph(self, count: int) -> dict:
        nodes = [{"id": f"n{i}", "type": "transform", "data": {"template": f"step-{i}"}} for i in range(count)]
        edges = [{"source": f"n{i}", "target": f"n{i+1}"} for i in range(count - 1)]
        return {"nodes": nodes, "edges": edges}

    async def test_49_50_51_node_linear_graphs(self):
        from app.workflow.engine import run_definition
        from app.workflow.service import run_workflow

        for count in (49, 50):
            graph = self._linear_graph(count)
            with self.subTest(mode="legacy", count=count):
                res = await run_definition(json.dumps(graph), {"input": "x"}, None)
                self.assertEqual(res["result"], f"step-{count - 1}")
            with self.subTest(mode="reliable", count=count):
                res = await run_workflow(self._reliable_request(graph))
                self.assertEqual(res.status, "SUCCEEDED", res.error)
                self.assertEqual(res.output, f"step-{count - 1}")

        # Checkpoint resume on the 50th node must also succeed cleanly.
        graph50 = self._linear_graph(50)
        cp = {
            "next_node_id": "n49",
            "variables": {"input": "x"},
            "completed_nodes": [f"n{i}" for i in range(49)],
            "resume_input": {},
        }
        res50 = await run_workflow(self._reliable_request(graph50, checkpoint=cp))
        self.assertEqual(res50.status, "SUCCEEDED", res50.error)
        self.assertEqual(res50.output, "step-49")

        # 51 nodes must be rejected at entry in both modes.
        graph51 = self._linear_graph(51)
        with self.assertRaises(ValueError):
            await run_definition(json.dumps(graph51), {"input": "x"}, None)
        res51 = await run_workflow(self._reliable_request(graph51))
        self.assertEqual(res51.status, "FAILED")

    async def test_condition_expression_evaluates_real_types_and_rejects_undefined(self):
        from app.workflow.engine import run_definition
        from app.workflow.service import run_workflow

        graph = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "check", "type": "condition", "data": {"expression": 'input != ""'}},
                {"id": "yes", "type": "transform", "data": {"template": "YES"}},
                {"id": "no", "type": "transform", "data": {"template": "NO"}},
            ],
            "edges": [
                {"source": "start", "target": "check"},
                {"source": "check", "target": "yes", "branch": "true"},
                {"source": "check", "target": "no", "branch": "false"},
            ],
        }
        for value, expected in (("", "NO"), ("hi", "YES"), (None, "YES")):
            with self.subTest(value=value):
                res = await run_definition(json.dumps(graph), {"input": value}, None)
                self.assertEqual(res["result"], expected)
                rres = await run_workflow(self._reliable_request(graph, inputs={"input": value}))
                self.assertEqual(rres.output, expected)

        # Falsy non-empty values 0 and False must not be erased by user_input extraction.
        bool_graph = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "check", "type": "condition", "data": {"expression": "bool(input)"}},
                {"id": "yes", "type": "transform", "data": {"template": "YES"}},
                {"id": "no", "type": "transform", "data": {"template": "NO"}},
            ],
            "edges": [
                {"source": "start", "target": "check"},
                {"source": "check", "target": "yes", "branch": "true"},
                {"source": "check", "target": "no", "branch": "false"},
            ],
        }
        for value in (0, False):
            with self.subTest(falsy=value):
                res = await run_definition(json.dumps(bool_graph), {"input": value}, None)
                self.assertEqual(res["result"], "NO")
                rres = await run_workflow(self._reliable_request(bool_graph, inputs={"input": value}))
                self.assertEqual(rres.output, "NO")

        # Undefined variable must error instead of being treated as a string literal.
        undef_graph = {
            "nodes": [
                {"id": "check", "type": "condition", "data": {"expression": 'missing_var != ""'}},
                {"id": "yes", "type": "transform", "data": {"template": "YES"}},
                {"id": "no", "type": "transform", "data": {"template": "NO"}},
            ],
            "edges": [
                {"source": "check", "target": "yes", "branch": "true"},
                {"source": "check", "target": "no", "branch": "false"},
            ],
        }
        with self.assertRaises(ValueError):
            await run_definition(json.dumps(undef_graph), {"input": "hi"}, None)

    async def test_edge_validation_rejects_multi_out_duplicate_and_incomplete(self):
        from app.workflow.engine import run_definition
        from app.workflow.service import run_workflow

        # Normal node with two outgoing edges must fail regardless of edge order.
        multi_out = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "a", "type": "transform", "data": {"template": "yes"}},
                {"id": "b", "type": "transform", "data": {"template": "no"}},
            ],
            "edges": [
                {"source": "start", "target": "a"},
                {"source": "start", "target": "b"},
            ],
        }
        for _ in range(2):
            with self.assertRaises(ValueError):
                await run_definition(json.dumps(multi_out), {"input": "x"}, None)
            res = await run_workflow(self._reliable_request(multi_out))
            self.assertEqual(res.status, "FAILED")
            multi_out["edges"].reverse()

        # Duplicate condition branch must fail.
        dup_cond = {
            "nodes": [
                {"id": "c", "type": "condition", "data": {"expression": "True"}},
                {"id": "a", "type": "transform", "data": {"template": "a"}},
                {"id": "b", "type": "transform", "data": {"template": "b"}},
            ],
            "edges": [
                {"source": "c", "target": "a", "branch": "true"},
                {"source": "c", "target": "b", "sourceHandle": "true"},
            ],
        }
        with self.assertRaises(ValueError):
            await run_definition(json.dumps(dup_cond), {"input": "x"}, None)

        # Incomplete condition branch (missing false and no default) must fail.
        inc_cond = {
            "nodes": [
                {"id": "c", "type": "condition", "data": {"expression": "True"}},
                {"id": "a", "type": "transform", "data": {"template": "a"}},
            ],
            "edges": [{"source": "c", "target": "a", "branch": "true"}],
        }
        res = await run_workflow(self._reliable_request(inc_cond))
        self.assertEqual(res.status, "FAILED")

    async def test_llm_node_model_and_max_retries_are_enforced(self):
        from app.workflow.service import run_workflow

        graph = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "llm-1",
                    "type": "llm",
                    "data": {"prompt": "hello", "model": "chosen", "maxRetries": 2},
                },
            ],
            "edges": [{"source": "start", "target": "llm-1"}],
        }
        llm = AsyncMock()
        llm.ainvoke.side_effect = [RuntimeError("transient"), SimpleNamespace(content="ok", usage_metadata=None)]
        resources = {"llm-1": {"model": "chosen", "llm_config": {"api_key": "k", "api_base": "https://example.test/v1"}}}
        with patch("app.workflow.engine.get_chat_llm", return_value=llm) as factory:
            res = await run_workflow(self._reliable_request(graph, resources=resources))

        self.assertEqual(res.status, "SUCCEEDED", res.error)
        self.assertEqual(res.output, "ok")
        self.assertEqual(factory.call_args.kwargs["model"], "chosen")
        self.assertEqual(factory.call_args.kwargs["api_key"], "k")
        self.assertEqual(factory.call_args.kwargs["inherit_config"], False)
        self.assertEqual(llm.ainvoke.await_count, 2)

    async def test_non_idempotent_write_forbids_node_max_retries(self):
        from app.workflow.service import run_workflow

        graph = {
            "nodes": [
                {
                    "id": "write",
                    "type": "http",
                    "data": {"method": "POST", "url": "https://example.test/x", "maxRetries": 2},
                }
            ],
            "edges": [],
        }
        res = await run_workflow(self._reliable_request(graph))
        self.assertEqual(res.status, "FAILED")
        self.assertEqual(res.error.code, "INVALID_DEFINITION")
