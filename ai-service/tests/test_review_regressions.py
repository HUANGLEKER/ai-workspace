import unittest
from unittest.mock import AsyncMock, patch


class ReviewRuntimeRegressionTest(unittest.IsolatedAsyncioTestCase):
    async def test_rag_stream_preserves_missing_fields_and_skips_nontext_chunks(self):
        import json
        from types import SimpleNamespace
        from app.rag.service import stream_rag_chat
        from app.models.rag import RagChatRequest

        async def stream(_messages, **kwargs):
            yield SimpleNamespace(content=[{"type": "metadata"}])
            yield SimpleNamespace(content="ok", usage_metadata={"input_tokens": 5})

        req = RagChatRequest(session_id="r1", kb_id="k1", question="hi", active_versions={"d1": 1})
        with (
            patch("app.rag.service.retrieve", new=AsyncMock(return_value=[])),
            patch("app.rag.service.get_chat_llm", return_value=SimpleNamespace(astream=stream)),
        ):
            chunks = [chunk async for chunk in stream_rag_chat(req)]
        frames = [json.loads(chunk.removeprefix("data: ")) for chunk in chunks[:-1]]
        self.assertEqual([f["type"] for f in frames], ["sources", "usage_round", "token", "usage"])
        self.assertEqual(frames[1]["round"], 1)
        self.assertEqual(frames[1]["status"], "started")
        self.assertEqual(frames[-1]["round"], 1)
        self.assertEqual(frames[-1]["session_id"], "r1")
        self.assertEqual(frames[-1]["prompt_tokens"], 5)
        self.assertIsNone(frames[-1]["completion_tokens"])
        self.assertIsNone(frames[-1]["total_tokens"])

    async def test_web_search_chat_emits_usage_round_for_incomplete_second_turn(self):
        import json
        from langchain_core.messages import AIMessageChunk
        from app.chat.service import stream_chat
        from app.models.chat import ChatRequest

        turn = 0

        async def stream(_messages, **kwargs):
            nonlocal turn
            turn += 1
            if turn == 1:
                yield AIMessageChunk(
                    content="",
                    tool_call_chunks=[{"name": "web_search", "args": '{"query":"x"}', "id": "tc1", "index": 0}],
                    usage_metadata={"input_tokens": 9, "output_tokens": 2, "total_tokens": 11},
                )
                return
            yield AIMessageChunk(content="partial")
            raise RuntimeError("second round failed")

        class FakeBound:
            def astream(self, messages, **kwargs):
                return stream(messages, **kwargs)

        fake_llm = AsyncMock()
        fake_llm.bind_tools = lambda _tools: FakeBound()
        fake_tool = AsyncMock()
        fake_tool.ainvoke.return_value = "search result"

        req = ChatRequest(
            session_id="s-web",
            messages=[{"role": "user", "content": "latest news"}],
            enable_web_search=True,
        )
        frames = []
        with (
            patch("app.chat.service.get_chat_llm", return_value=fake_llm),
            patch("app.utils.web_search.web_search", fake_tool),
            self.assertRaises(RuntimeError),
        ):
            async for chunk in stream_chat(req):
                if chunk.startswith("data: ") and chunk.strip() != "data: [DONE]":
                    frames.append(json.loads(chunk.removeprefix("data: ")))

        round_events = [(f.get("type"), f.get("round"), f.get("status")) for f in frames if f.get("type") in ("usage_round", "usage")]
        self.assertEqual(
            round_events,
            [("usage_round", 1, "started"), ("usage", 1, None), ("usage_round", 2, "started")],
        )

    async def test_chat_token_limit_applies_only_to_requested_stream(self):
        from langchain_core.messages import AIMessageChunk
        from app.chat.service import stream_chat
        from app.models.chat import ChatRequest

        calls = []

        async def stream(_messages, **kwargs):
            calls.append(kwargs)
            yield AIMessageChunk(content="ok")

        with patch("app.llm.provider._build_chat_llm") as factory:
            factory.return_value.astream = stream
            for limit in (32, None):
                req = ChatRequest(
                    session_id="s", messages=[{"role": "user", "content": "hi"}], max_tokens=limit
                )
                chunks = [chunk async for chunk in stream_chat(req)]
                self.assertEqual(chunks[-1], "data: [DONE]\n\n")
        self.assertEqual(calls, [{"stream_usage": True, "max_tokens": 32}, {"stream_usage": True}])

    async def test_rag_evaluation_accumulates_each_known_field(self):
        import json
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        async def fake_rag_stream(req):
            yield 'data: {"type":"token","token":"answer"}\n\n'
            yield 'data: {"type":"usage","prompt_tokens":3,"completion_tokens":2,"total_tokens":5}\n\n'
            usage = {"type": "usage", "prompt_tokens": 4, "completion_tokens": 0, "total_tokens": 4}
            if req.question == "partial":
                usage["completion_tokens"] = None
            yield f"data: {json.dumps(usage)}\n\n"
            yield "data: [DONE]\n\n"

        with patch("app.evaluation.runner.stream_rag_chat", new=fake_rag_stream):
            summary, rows = await run_evaluation_experiment(
                1, "rag", 1, {}, [
                    EvalCase(id=1, datasetId=1, input="complete"),
                    EvalCase(id=2, datasetId=1, input="partial"),
                ]
            )
        self.assertEqual(rows[0]["tokenUsage"], {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9})
        self.assertEqual(rows[1]["tokenUsage"], {"prompt_tokens": 7, "completion_tokens": None, "total_tokens": 9})
        self.assertFalse(summary["usage_complete"])

    async def test_supervisor_executes_selected_member_then_returns_final_answer(self):
        from app.agent.service import run_agent_team
        from app.models.agent import AgentTeamRunRequest, AgentRunResponse
        worker=AsyncMock(side_effect=[AgentRunResponse(session_id="x",output='{"next_agent_id":2}'),AgentRunResponse(session_id="x",output="worker result"),AgentRunResponse(session_id="x",output='{"output":"final result"}')])
        with patch("app.agent.service.run_agent",new=worker):
            result=await run_agent_team(AgentTeamRunRequest(run_id=1,team_id=1,input="build",routing_mode="supervisor",config={"agents":[{"id":1,"system_prompt":"planner"},{"id":2,"system_prompt":"worker"}],"max_steps":4}))
        self.assertEqual(result.status,"SUCCESS")
        self.assertEqual(result.output,"final result")
        self.assertEqual(worker.await_args_list[1].args[0].system_prompt,"worker")
        self.assertIn("worker result",worker.await_args_list[2].args[0].input)

    async def test_workflow_preserves_usage_and_provider_config(self):
        from app.workflow.service import run_workflow
        from app.models.workflow import LegacyWorkflowRunRequest
        from langchain_core.messages import AIMessage
        from app.llm.run_context import config_context
        llm=AsyncMock()
        llm.ainvoke.return_value=AIMessage(content="answer",usage_metadata={"input_tokens":3,"output_tokens":4,"total_tokens":7})
        def provider(**kwargs):
            self.assertEqual(config_context.get(),{"api_base":"https://example.invalid"})
            return llm
        with patch("app.workflow.engine.get_chat_llm",side_effect=provider):
            result=await run_workflow(LegacyWorkflowRunRequest(workflow_id="1",session_id="1",inputs={"input":"x"},llm_config={"api_base":"https://example.invalid"}))
        self.assertEqual(result.token_usage["total_tokens"],7)
        self.assertIsNone(config_context.get())

    async def test_missing_usage_is_not_reported_as_zero(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment
        from langchain_core.messages import AIMessage
        llm=AsyncMock();llm.ainvoke.return_value=AIMessage(content="answer")
        with patch("app.evaluation.runner.get_chat_llm",return_value=llm):
            summary,_=await run_evaluation_experiment(1,"prompt",1,{},[EvalCase(id=1,datasetId=1,input="task")])
        self.assertIsNone(summary["total_tokens"])
        self.assertFalse(summary["usage_complete"])

    async def test_failed_workflow_is_not_a_successful_case(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment
        from app.models.workflow import LegacyWorkflowRunResponse
        failed = LegacyWorkflowRunResponse(session_id="eval", workflow_id="1", status="failed", outputs={"error":"node failed"})
        with patch("app.evaluation.runner.run_workflow", new=AsyncMock(return_value=failed)):
            summary, rows = await run_evaluation_experiment(1,"workflow",1,{},[EvalCase(id=1,datasetId=1,input="task")])
        self.assertEqual(summary["successful_cases"],0)
        self.assertIn("node failed",rows[0]["errorMsg"])

    async def test_prompt_preserves_provider_usage(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment
        from langchain_core.messages import AIMessage
        llm=AsyncMock()
        llm.ainvoke.return_value=AIMessage(content="answer",usage_metadata={"input_tokens":11,"output_tokens":7,"total_tokens":18})
        with patch("app.evaluation.runner.get_chat_llm",return_value=llm):
            summary,rows=await run_evaluation_experiment(1,"prompt",1,{},[EvalCase(id=1,datasetId=1,input="task")])
        self.assertEqual(summary["total_tokens"],18)
        self.assertEqual(rows[0]["tokenUsage"]["total_tokens"],18)

    async def test_team_executes_members_and_passes_previous_output(self):
        from app.agent.service import run_agent_team
        from app.models.agent import AgentTeamRunRequest, AgentRunResponse
        worker=AsyncMock(side_effect=[AgentRunResponse(session_id="x",output="plan"),AgentRunResponse(session_id="x",output="implementation")])
        with patch("app.agent.service.run_agent",new=worker):
            result=await run_agent_team(AgentTeamRunRequest(run_id=1,team_id=1,input="build",routing_mode="sequential",config={"agents":[{"id":1,"system_prompt":"plan"},{"id":2,"system_prompt":"code"}],"max_steps":3}))
        self.assertEqual(worker.await_count,2)
        self.assertIn("plan",worker.await_args_list[1].args[0].input)
        self.assertEqual(result.output,"implementation")

    async def test_team_failure_is_returned_in_trace(self):
        from app.agent.service import run_agent_team
        from app.models.agent import AgentTeamRunRequest
        with patch("app.agent.service.run_agent",new=AsyncMock(side_effect=RuntimeError("provider down"))):
            result=await run_agent_team(AgentTeamRunRequest(run_id=1,team_id=1,input="build",routing_mode="sequential",config={"agents":[{"id":1}]}))
        self.assertEqual(result.status,"FAILED")
        self.assertEqual(result.steps[0].status,"FAILED")

    async def test_supervisor_parses_markdown_fenced_json_decision(self):
        from app.agent.service import run_agent_team
        from app.models.agent import AgentTeamRunRequest, AgentRunResponse
        worker = AsyncMock(
            side_effect=[
                AgentRunResponse(session_id="x", output="```json\n{\"next_agent_id\": 2}\n```"),
                AgentRunResponse(session_id="x", output="worker result"),
                AgentRunResponse(session_id="x", output="```json\n{\"output\": \"fenced final\"}\n```"),
            ]
        )
        with patch("app.agent.service.run_agent", new=worker):
            result = await run_agent_team(
                AgentTeamRunRequest(
                    run_id=1,
                    team_id=1,
                    input="build",
                    routing_mode="supervisor",
                    config={"agents": [{"id": 1, "system_prompt": "planner"}, {"id": 2, "system_prompt": "worker"}], "max_steps": 4},
                )
            )
        self.assertEqual(result.status, "SUCCESS")
        self.assertEqual(result.output, "fenced final")

    async def test_agent_stream_emits_null_usage_frame_when_usage_missing(self):
        from app.agent.service import run_agent_stream
        from app.models.agent import AgentRunRequest

        async def events(_req):
            yield ("usage_missing", None)
            yield ("answer", "done")

        chunks = []
        with patch("app.agent.service._agent_events", new=events):
            async for chunk in run_agent_stream(AgentRunRequest(session_id="s-null", input="hi")):
                chunks.append(chunk)
        joined = "".join(chunks)
        self.assertIn('"prompt_tokens": null', joined)
        self.assertIn('"completion_tokens": null', joined)
        self.assertIn('"total_tokens": null', joined)

    async def test_pgvector_query_sources_and_rrf_preserve_entities_and_relations(self):
        from unittest.mock import MagicMock
        from app.vectorstore.pgvector_repository import PgVectorRepository
        from app.rag.graph import _rrf_fuse
        from app.models.rag import SourceDocument

        repo = PgVectorRepository("postgresql://u:p@h/db")
        cur = MagicMock()
        cur.execute = AsyncMock()
        cur.fetchall = AsyncMock(
            return_value=[
                (
                    "d1",
                    "c1",
                    "chunk body",
                    {
                        "file_name": "a.md",
                        "entities": ["Alice", "Bob"],
                        "relations": [{"source": "Alice", "target": "Bob", "relation_type": "knows"}],
                    },
                    0.1,
                )
            ]
        )
        cur_cm = MagicMock()
        cur_cm.__aenter__ = AsyncMock(return_value=cur)
        cur_cm.__aexit__ = AsyncMock(return_value=False)
        conn = MagicMock()
        conn.cursor.return_value = cur_cm
        conn_cm = MagicMock()
        conn_cm.__aenter__ = AsyncMock(return_value=conn)
        conn_cm.__aexit__ = AsyncMock(return_value=False)
        pool = MagicMock()
        pool.connection.return_value = conn_cm
        repo._pool = pool

        sources = await repo.query_active_versions("kb1", [0.1, 0.2], {"d1": 2}, top_k=2, space_id="s1")
        self.assertEqual([s.content for s in sources], ["chunk body"])
        self.assertEqual(sources[0].entities, ["Alice", "Bob"])
        self.assertEqual(sources[0].relations, [{"source": "Alice", "target": "Bob", "relation_type": "knows"}])

        vec_doc = SourceDocument(document_id="d1", file_name="a.md", content="chunk body", score=0.9, chunk_id="c1")
        kw_doc = SourceDocument(
            document_id="d1",
            file_name="a.md",
            content="chunk body",
            score=0.8,
            chunk_id="c1",
            entities=["Alice"],
            relations=[{"source": "Alice", "target": "Bob", "relation_type": "knows"}],
        )
        fused = _rrf_fuse([vec_doc], [kw_doc], top_k=1, rrf_k=60)
        self.assertEqual(fused[0].entities, ["Alice"])
        self.assertEqual(fused[0].relations, [{"source": "Alice", "target": "Bob", "relation_type": "knows"}])

    async def test_rag_evaluation_preserves_null_usage_and_failed_target_keeps_null_judge_usage(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        async def fake_rag_stream(_req):
            yield 'data: {"type":"sources","session_id":"eval","sources":[]}\n\n'
            yield 'data: {"type":"token","session_id":"eval","token":"hello"}\n\n'
            yield 'data: {"type":"usage","session_id":"eval","prompt_tokens":null,"completion_tokens":null,"total_tokens":null}\n\n'
            yield "data: [DONE]\n\n"

        with patch("app.evaluation.runner.stream_rag_chat", new=fake_rag_stream):
            summary, rows = await run_evaluation_experiment(1, "rag", 1, {}, [EvalCase(id=1, datasetId=1, input="q")])
        self.assertIsNone(rows[0]["tokenUsage"])
        self.assertIsNone(summary["total_tokens"])
        self.assertFalse(summary["usage_complete"])

        with patch("app.evaluation.runner._invoke_target", new=AsyncMock(side_effect=RuntimeError("target boom"))):
            summary2, rows2 = await run_evaluation_experiment(
                2, "prompt", 1, {}, [EvalCase(id=2, datasetId=1, input="q", referenceAnswer="ref")]
            )
        self.assertIsNone(rows2[0]["judgeTokenUsage"])
        self.assertIsNone(summary2["judge_total_tokens"])

    def test_json_formatter_encodes_plain_strings_and_json_objects_validly(self):
        import json
        import logging
        from app.observability import JsonFormatter

        formatter = JsonFormatter(datefmt="%Y-%m-%dT%H:%M:%S")
        plain_record = logging.LogRecord("ai-service", logging.WARNING, __file__, 10, 'plain "quoted" warning', (), None)
        plain_record.rid = "req-1"
        parsed_plain = json.loads(formatter.format(plain_record))
        self.assertEqual(parsed_plain["msg"], 'plain "quoted" warning')
        self.assertEqual(parsed_plain["rid"], "req-1")

        obj_record = logging.LogRecord("llm", logging.INFO, __file__, 11, '{"event":"llm_call","status":"ok"}', (), None)
        obj_record.rid = "req-2"
        parsed_obj = json.loads(formatter.format(obj_record))
        self.assertEqual(parsed_obj["msg"], {"event": "llm_call", "status": "ok"})
