import hashlib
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

    async def test_canvas_cases_in_both_execution_modes(self):
        from app.workflow.engine import run_definition
        from app.workflow.service import run_workflow

        graph = {
            "nodes": [{"id": "route", "type": "switch"},
                      {"id": "a", "type": "transform", "data": {"template": "wrong"}},
                      {"id": "b", "type": "transform", "data": {"template": "right"}}],
            "edges": [{"source": "route", "target": "a", "branch": "red"},
                      {"source": "route", "target": "b", "case": "hello"}],
        }
        for _ in range(2):
            result = await run_definition(json.dumps(graph), {"input": "hello"}, None)
            self.assertEqual(result["result"], "right")
            response = await run_workflow(self._reliable_request(graph))
            self.assertEqual(response.output, "right", response)
            graph["edges"].reverse()

    def _reliable_request(self, definition, checkpoint=None, definition_hash=None):
        from app.models.workflow import WorkflowRunRequest

        canonical = json.dumps(definition, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return WorkflowRunRequest(
            workflow_id="workflow-1",
            run_id="123",
            operation_id="456",
            generation=2,
            fencing_token=7,
            definition_hash=definition_hash or f"sha256:{hashlib.sha256(canonical.encode()).hexdigest()}",
            definition_snapshot=canonical,
            definition=definition,
            inputs={"input": "hello"},
            checkpoint=checkpoint or {},
        )

    async def _run_prepared_write(self, definition):
        from app.workflow.service import run_workflow

        prepared = await run_workflow(self._reliable_request(definition))
        self.assertEqual(prepared.status, "CHECKPOINTED")
        self.assertTrue(prepared.checkpoint.prepared_actions)
        return await run_workflow(
            self._reliable_request(definition, checkpoint=prepared.checkpoint)
        )

    async def test_wait_returns_checkpoint_without_sleeping(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "wait-1", "type": "wait", "data": {"seconds": 30}},
                {"id": "after-wait", "type": "transform", "data": {"template": "done"}},
            ],
            "edges": [
                {"source": "start", "target": "wait-1"},
                {"source": "wait-1", "target": "after-wait"},
            ],
        }

        with patch("app.workflow.engine.asyncio.sleep", new=AsyncMock()) as sleep:
            result = await run_workflow(self._reliable_request(definition))

        sleep.assert_not_awaited()
        self.assertEqual(result.status, "WAITING")
        self.assertEqual(result.checkpoint.next_node_id, "after-wait")
        self.assertIn("wait-1", result.checkpoint.completed_nodes)
        self.assertIsNotNone(result.wake_at)

    async def test_legacy_approval_is_rejected_before_any_node(self):
        from app.evaluation.runner import TargetFailure, _invoke_workflow
        from app.workflow import engine

        approval = {"type": "approval", "data": {"approverId": 42}}
        for gate in (
            approval,
            {"type": "parallel", "data": {"branches": [{"node": {
                "type": "retry", "data": {"node": approval},
            }}]}},
        ):
            definition = {
                "nodes": [{"id": "before", "type": "transform"}, {"id": "gate", **gate},
                          {"id": "after", "type": "transform"}],
                "edges": [{"source": "before", "target": "gate"}, {"source": "gate", "target": "after"}],
            }
            with self.subTest(gate=gate), patch.object(engine, "_run_node", wraps=engine._run_node) as node:
                with self.assertRaisesRegex(TargetFailure, "approval"):
                    await _invoke_workflow(1, {}, {"definition": json.dumps(definition)})
                node.assert_not_awaited()

    async def test_reliable_retry_rejects_nested_pause_before_any_node(self):
        from app.workflow import engine
        from app.workflow.service import run_workflow

        for kind in ("approval", "wait", "parallel"):
            child = {"type": "retry", "data": {"node": {"data": {"kind": kind}}}}
            definition = {
                "nodes": [{"id": "before", "type": "transform"},
                          {"id": "retry", "type": "retry", "data": {"node": child}}],
                "edges": [{"source": "before", "target": "retry"}],
            }
            with self.subTest(kind=kind), patch.object(engine, "_run_node", wraps=engine._run_node) as node:
                result = await run_workflow(self._reliable_request(definition))
                self.assertEqual(result.status, "FAILED")
                self.assertEqual(result.error.code, "UNSUPPORTED_CONTROL_FLOW")
                node.assert_not_awaited()

    async def test_approval_stops_before_next_node(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "approval-1", "type": "approval", "data": {"approverId": 42}},
                {
                    "id": "after-approval",
                    "type": "http",
                    "data": {"method": "GET", "url": "https://example.test/after"},
                },
            ],
            "edges": [
                {"source": "start", "target": "approval-1"},
                {"source": "approval-1", "target": "after-approval"},
            ],
        }

        with patch("httpx.AsyncClient.request", new=AsyncMock()) as request:
            result = await run_workflow(self._reliable_request(definition))

        request.assert_not_awaited()
        self.assertEqual(result.status, "APPROVAL_REQUIRED")
        self.assertEqual(result.approval.node_id, "approval-1")
        self.assertEqual(result.approval.approver_id, 42)
        self.assertEqual(result.checkpoint.next_node_id, "after-approval")

    async def test_resume_starts_from_checkpoint_next_node(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "transform-1", "type": "transform", "data": {"template": "must-not-run"}},
                {"id": "transform-2", "type": "transform", "data": {"template": "{{transform-1}}:resumed"}},
                {"id": "end", "type": "end", "data": {}},
            ],
            "edges": [
                {"source": "start", "target": "transform-1"},
                {"source": "transform-1", "target": "transform-2"},
                {"source": "transform-2", "target": "end"},
            ],
        }
        checkpoint = {
            "next_node_id": "transform-2",
            "variables": {"input": "hello", "transform-1": "saved"},
            "completed_nodes": ["transform-1"],
            "resume_input": {},
        }

        result = await run_workflow(self._reliable_request(definition, checkpoint=checkpoint))

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertEqual(result.output, "saved:resumed")
        self.assertEqual(result.checkpoint.variables["transform-1"], "saved")
        self.assertIn("transform-2", result.checkpoint.completed_nodes)

    async def test_definition_hash_mismatch_is_rejected(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [{"id": "start", "type": "start", "data": {}}],
            "edges": [],
        }

        result = await run_workflow(
            self._reliable_request(definition, definition_hash="sha256:not-the-definition")
        )

        self.assertEqual(result.status, "FAILED")
        self.assertEqual(result.error.code, "CHECKPOINT_CONFLICT")

    async def test_definition_snapshot_hash_accepts_gateway_number_lexemes(self):
        from app.models.workflow import WorkflowRunRequest
        from app.workflow.service import run_workflow

        snapshot = '{"edges":[],"nodes":[{"data":{"topK":1e1},"id":"start","type":"start"}]}'
        request = WorkflowRunRequest(
            workflow_id="workflow-1",
            run_id="123",
            operation_id="456",
            generation=1,
            fencing_token=1,
            definition_hash=f"sha256:{hashlib.sha256(snapshot.encode()).hexdigest()}",
            definition_snapshot=snapshot,
            definition=json.loads(snapshot),
            inputs={"input": "hello"},
        )

        result = await run_workflow(request)

        self.assertEqual(result.status, "SUCCEEDED")

    async def test_reliable_mode_rejects_cycles(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "write", "type": "http", "data": {"method": "POST", "url": "https://example.test"}},
            ],
            "edges": [
                {"source": "start", "target": "write"},
                {"source": "write", "target": "start"},
            ],
        }

        result = await run_workflow(self._reliable_request(definition))

        self.assertEqual(result.status, "FAILED")
        self.assertEqual(result.error.code, "UNSUPPORTED_CONTROL_FLOW")

    async def test_reliable_mode_rejects_parallel_and_loop(self):
        from app.workflow.service import run_workflow

        for node_type in ("parallel", "loop"):
            with self.subTest(node_type=node_type):
                definition = {
                    "nodes": [
                        {"id": "start", "type": "start", "data": {}},
                        {"id": "unsupported", "type": node_type, "data": {}},
                    ],
                    "edges": [{"source": "start", "target": "unsupported"}],
                }

                result = await run_workflow(self._reliable_request(definition))

                self.assertEqual(result.status, "FAILED")
                self.assertEqual(result.error.code, "UNSUPPORTED_CONTROL_FLOW")

    async def test_idempotent_write_reuses_stable_action_key(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {
                        "method": "POST",
                        "url": "https://example.test/write",
                        "body": '{"value":"{{input}}"}',
                        "idempotent": True,
                    },
                },
                {"id": "after-write", "type": "transform", "data": {"template": "done"}},
            ],
            "edges": [
                {"source": "start", "target": "http-1"},
                {"source": "http-1", "target": "after-write"},
            ],
        }
        response = Mock(status_code=200, text="written")
        response.raise_for_status.return_value = None

        with patch("httpx.AsyncClient.request", new=AsyncMock(return_value=response)) as request:
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "CHECKPOINTED")
        self.assertEqual(result.checkpoint.next_node_id, "after-write")
        self.assertEqual(result.steps[-1].action_key, "workflow:123:http-1:a1")
        self.assertEqual(result.steps[-1].capability, "IDEMPOTENT_WRITE")
        self.assertEqual(
            request.await_args.kwargs["headers"],
            {"Idempotency-Key": "workflow:123:http-1:a1"},
        )

    async def test_non_idempotent_write_requires_persisted_intent_before_execution(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {"method": "POST", "url": "https://example.test/write"},
                },
            ],
            "edges": [{"source": "start", "target": "http-1"}],
        }

        with patch("httpx.AsyncClient.request", new=AsyncMock()) as request:
            prepared = await run_workflow(self._reliable_request(definition))

        self.assertEqual(prepared.status, "CHECKPOINTED")
        self.assertEqual(prepared.checkpoint.next_node_id, "http-1")
        self.assertEqual(
            prepared.checkpoint.prepared_actions,
            ["workflow:123:http-1:a1"],
        )
        self.assertEqual(prepared.steps[-1].side_effect_status, "INTENT_RECORDED")
        request.assert_not_awaited()

    async def test_non_idempotent_timeout_returns_unknown(self):
        import httpx

        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {"method": "POST", "url": "https://example.test/write"},
                },
            ],
            "edges": [{"source": "start", "target": "http-1"}],
        }

        with patch(
            "httpx.AsyncClient.request",
            new=AsyncMock(side_effect=httpx.TimeoutException("result unknown")),
        ):
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "UNKNOWN")
        self.assertEqual(result.steps[-1].capability, "NON_IDEMPOTENT_WRITE")
        self.assertEqual(result.steps[-1].side_effect_status, "UNKNOWN")
        self.assertEqual(result.error.side_effect, "UNKNOWN")

    async def test_non_idempotent_http_status_error_returns_unknown(self):
        import httpx

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {"method": "POST", "url": "https://example.test/write"},
                },
            ],
            "edges": [{"source": "start", "target": "http-1"}],
        }
        request = httpx.Request("POST", "https://example.test/write")
        response = httpx.Response(500, request=request)
        error = httpx.HTTPStatusError(
            "write response rejected",
            request=request,
            response=response,
        )

        with patch(
            "httpx.AsyncClient.request",
            new=AsyncMock(side_effect=error),
        ):
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "UNKNOWN")
        self.assertEqual(result.steps[-1].status, "UNKNOWN")
        self.assertEqual(result.steps[-1].side_effect_status, "UNKNOWN")
        self.assertEqual(result.error.side_effect, "UNKNOWN")

    async def test_idempotent_connect_error_returns_recoverable_checkpoint(self):
        import httpx

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {
                        "method": "POST",
                        "url": "https://example.test/write",
                        "idempotent": True,
                    },
                },
            ],
            "edges": [{"source": "start", "target": "http-1"}],
        }
        request = httpx.Request("POST", "https://example.test/write")

        with patch(
            "httpx.AsyncClient.request",
            new=AsyncMock(side_effect=httpx.ConnectError("connection lost", request=request)),
        ):
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "CHECKPOINTED")
        self.assertEqual(result.checkpoint.next_node_id, "http-1")
        self.assertEqual(result.steps[-1].status, "PENDING")
        self.assertEqual(result.steps[-1].side_effect_status, "EXECUTING")

    async def test_get_http_node_is_read_only(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "http-1",
                    "type": "http",
                    "data": {"method": "GET", "url": "https://example.test/read"},
                },
            ],
            "edges": [{"source": "start", "target": "http-1"}],
        }
        response = Mock(status_code=200, text="read")
        response.raise_for_status.return_value = None

        with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=response)):
            result = await run_workflow(self._reliable_request(definition))

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertEqual(result.steps[-1].capability, "READ_ONLY")
        self.assertEqual(result.output, "read")

    async def test_retry_does_not_replay_non_idempotent_write(self):
        import httpx

        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "retry-write",
                    "type": "retry",
                    "data": {
                        "maxRetries": 2,
                        "node": {
                            "id": "write",
                            "type": "http",
                            "data": {"method": "POST", "url": "https://example.test/write"},
                        },
                    },
                },
            ],
            "edges": [{"source": "start", "target": "retry-write"}],
        }

        with patch(
            "httpx.AsyncClient.request",
            new=AsyncMock(side_effect=httpx.TimeoutException("result unknown")),
        ) as request:
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "UNKNOWN")
        self.assertEqual(result.steps[-1].capability, "NON_IDEMPOTENT_WRITE")
        request.assert_awaited_once()

    async def test_terminal_write_returns_succeeded(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "write",
                    "type": "http",
                    "data": {
                        "method": "POST",
                        "url": "https://example.test/write",
                        "idempotent": True,
                    },
                },
            ],
            "edges": [{"source": "start", "target": "write"}],
        }
        response = Mock(status_code=200, text="written")
        response.raise_for_status.return_value = None

        with patch("httpx.AsyncClient.request", new=AsyncMock(return_value=response)):
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "SUCCEEDED")
        self.assertIsNone(result.checkpoint.next_node_id)
        self.assertEqual(result.output, "written")

    async def test_checkpoint_preserves_last_output_for_end_node(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "write",
                    "type": "http",
                    "data": {
                        "method": "POST",
                        "url": "https://example.test/write",
                        "idempotent": True,
                    },
                },
                {"id": "end", "type": "end", "data": {}},
            ],
            "edges": [
                {"source": "start", "target": "write"},
                {"source": "write", "target": "end"},
            ],
        }
        response = Mock(status_code=200, text="written")
        response.raise_for_status.return_value = None

        with patch("httpx.AsyncClient.request", new=AsyncMock(return_value=response)):
            checkpointed = await self._run_prepared_write(definition)
        resumed = await run_workflow(
            self._reliable_request(definition, checkpoint=checkpointed.checkpoint)
        )

        self.assertEqual(checkpointed.status, "CHECKPOINTED")
        self.assertEqual(resumed.status, "SUCCEEDED")
        self.assertEqual(resumed.output, "written")

    async def test_approval_resume_input_is_available_as_node_variable(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "approval-1", "type": "approval", "data": {"approverId": 42}},
                {
                    "id": "after-approval",
                    "type": "transform",
                    "data": {"template": "decision={{approval-1}}"},
                },
            ],
            "edges": [
                {"source": "start", "target": "approval-1"},
                {"source": "approval-1", "target": "after-approval"},
            ],
        }

        paused = await run_workflow(self._reliable_request(definition))
        checkpoint = paused.checkpoint.model_copy(deep=True)
        checkpoint.resume_input["approval-1"] = {"approved": True, "comment": "ok"}
        resumed = await run_workflow(self._reliable_request(definition, checkpoint=checkpoint))

        self.assertEqual(resumed.status, "SUCCEEDED")
        self.assertEqual(
            resumed.output,
            "decision={'approved': True, 'comment': 'ok'}",
        )

    def test_malformed_reliable_request_cannot_fall_back_to_legacy(self):
        from pydantic import TypeAdapter, ValidationError

        from app.models.workflow import LegacyWorkflowRunRequest, WorkflowRunRequest

        payload = {
            "workflow_id": "workflow-1",
            "session_id": "legacy-session",
            "run_id": "123",
            "operation_id": "456",
            "generation": 2,
            "fencing_token": 7,
            "definition": '{"nodes": [], "edges": []}',
            "inputs": {},
        }

        with self.assertRaises(ValidationError):
            TypeAdapter(WorkflowRunRequest | LegacyWorkflowRunRequest).validate_python(payload)

    async def test_terminal_wait_and_approval_resume_to_succeeded(self):
        from app.workflow.service import run_workflow

        cases = (
            ("wait", {"seconds": 1}, "WAITING"),
            ("approval", {"approverId": 42}, "APPROVAL_REQUIRED"),
        )
        for node_type, data, expected_status in cases:
            with self.subTest(node_type=node_type):
                definition = {
                    "nodes": [
                        {"id": "start", "type": "start", "data": {}},
                        {"id": "boundary", "type": node_type, "data": data},
                    ],
                    "edges": [{"source": "start", "target": "boundary"}],
                }

                paused = await run_workflow(self._reliable_request(definition))
                resumed = await run_workflow(
                    self._reliable_request(definition, checkpoint=paused.checkpoint)
                )

                self.assertEqual(paused.status, expected_status)
                self.assertEqual(resumed.status, "SUCCEEDED")
                self.assertIsNone(resumed.checkpoint.next_node_id)

    async def test_idempotent_retry_timeout_returns_recoverable_checkpoint(self):
        import httpx

        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {
                    "id": "retry-write",
                    "type": "retry",
                    "data": {
                        "maxRetries": 2,
                        "node": {
                            "id": "write",
                            "type": "http",
                            "data": {
                                "method": "POST",
                                "url": "https://example.test/write",
                                "idempotent": True,
                            },
                        },
                    },
                },
            ],
            "edges": [{"source": "start", "target": "retry-write"}],
        }

        with patch(
            "httpx.AsyncClient.request",
            new=AsyncMock(side_effect=httpx.TimeoutException("result unknown")),
        ) as request:
            result = await self._run_prepared_write(definition)

        self.assertEqual(result.status, "CHECKPOINTED")
        self.assertEqual(result.checkpoint.next_node_id, "retry-write")
        self.assertEqual(
            result.checkpoint.prepared_actions,
            ["workflow:123:retry-write:a1"],
        )
        self.assertEqual(result.steps[-1].status, "PENDING")
        self.assertEqual(result.steps[-1].side_effect_status, "EXECUTING")
        self.assertEqual(request.await_count, 3)

    async def test_reserved_end_cursor_cannot_be_used_as_node_id(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {
                    "id": "__workflow_end__",
                    "type": "transform",
                    "data": {"template": "must-not-be-skipped"},
                }
            ],
            "edges": [],
        }

        result = await run_workflow(self._reliable_request(definition))

        self.assertEqual(result.status, "FAILED")
        self.assertEqual(result.error.code, "INVALID_DEFINITION")

    async def test_first_write_intent_checkpoint_preserves_prior_batch_steps(self):
        from app.workflow.service import run_workflow

        definition = {
            "nodes": [
                {"id": "start", "type": "start", "data": {}},
                {"id": "hello", "type": "transform", "data": {"template": "hi {{input}}"}},
                {
                    "id": "send",
                    "type": "webhook",
                    "data": {"url": "https://example.com/hook", "body": "{{hello}}"},
                },
            ],
            "edges": [
                {"source": "start", "target": "hello"},
                {"source": "hello", "target": "send"},
            ],
        }

        with patch("httpx.AsyncClient.request", new=AsyncMock()) as request:
            result = await run_workflow(self._reliable_request(definition))

        request.assert_not_awaited()
        self.assertEqual(result.status, "CHECKPOINTED")
        self.assertEqual(result.checkpoint.completed_nodes, ["start", "hello"])
        self.assertEqual(
            [(s.node_id, s.status, s.side_effect_status) for s in result.steps],
            [
                ("start", "SUCCEEDED", "NONE"),
                ("hello", "SUCCEEDED", "NONE"),
                ("send", "PENDING", "INTENT_RECORDED"),
            ],
        )


if __name__ == "__main__":
    unittest.main()
