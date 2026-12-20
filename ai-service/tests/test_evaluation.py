import unittest
from unittest.mock import AsyncMock, patch


class EvaluationRunnerTest(unittest.IsolatedAsyncioTestCase):
    async def test_prompt_evaluation_invokes_llm_and_scores_expected_answer(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        fake_llm = AsyncMock()
        fake_llm.ainvoke.return_value.content = '{"answer":"Paris"}'

        with patch("app.evaluation.runner.get_chat_llm", return_value=fake_llm):
            summary, results = await run_evaluation_experiment(
                experiment_id=1,
                target_type="prompt",
                target_id=9,
                config={"prompt_template": "Answer: {{question}}", "model": "test-model"},
                cases=[
                    EvalCase(
                        id=101,
                        datasetId=3,
                        input='{"question":"Capital of France?"}',
                        expectedOutput='{"answer":"Paris"}',
                    )
                ],
            )

        self.assertEqual(summary["total_cases"], 1)
        self.assertEqual(summary["successful_cases"], 1)
        self.assertEqual(summary["average_score"], 1.0)
        self.assertEqual(results[0]["caseId"], 101)
        self.assertEqual(results[0]["metrics"]["exact_match"], 1.0)
        self.assertGreater(results[0]["latencyMs"], -1)
        fake_llm.ainvoke.assert_awaited_once()

    async def test_rag_agent_and_workflow_targets_call_runtime_services(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment
        from app.models.agent import AgentRunResponse
        from app.models.workflow import LegacyWorkflowRunResponse

        async def fake_rag(req):
            yield 'data: {"type":"sources","sources":[{"cited":true}]}\n\n'
            yield 'data: {"type":"token","token":"done"}\n\n'
            yield 'data: {"type":"usage","total_tokens":7}\n\n'
            yield "data: [DONE]\n\n"

        with (
            patch("app.evaluation.runner.stream_rag_chat", side_effect=fake_rag) as rag,
            patch("app.evaluation.runner.run_agent", new=AsyncMock(return_value=AgentRunResponse(session_id="eval", output="done", steps=[{"type": "tool_call"}]))) as agent,
            patch("app.evaluation.runner.run_workflow", new=AsyncMock(return_value=LegacyWorkflowRunResponse(session_id="eval", workflow_id="4", outputs={"answer": "done"}, status="completed"))) as workflow,
        ):
            for target_type in ("rag", "agent", "workflow"):
                summary, results = await run_evaluation_experiment(
                    experiment_id=2,
                    target_type=target_type,
                    target_id=4,
                    config={},
                    cases=[EvalCase(id=201, datasetId=5, input='{"question":"Do it"}')],
                )
                self.assertEqual(summary["successful_cases"], 1)
                self.assertEqual(results[0]["caseId"], 201)

        rag.assert_called_once()
        agent.assert_awaited_once()
        workflow.assert_awaited_once()

    async def test_judge_answer_returns_tuple_matching_with_usage_flag(self):
        from types import SimpleNamespace
        from app.evaluation.judge import judge_answer

        fake_llm = AsyncMock()
        fake_llm.ainvoke.return_value = SimpleNamespace(
            content='{"score": 0.9, "reason": "accurate"}',
            usage_metadata={"input_tokens": 12, "output_tokens": 6, "total_tokens": 18},
        )
        with patch("app.evaluation.judge.get_chat_llm", return_value=fake_llm):
            score_only = await judge_answer("q", "ref", "ans", with_usage=False)
            self.assertEqual(score_only, (0.9, "accurate"))
            score_with_usage = await judge_answer("q", "ref", "ans", with_usage=True)
            self.assertEqual(
                score_with_usage,
                (0.9, "accurate", {"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18}),
            )

    async def test_rag_evaluation_separates_answer_from_sources(self):
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        async def fake_rag_no_sources(req):
            yield 'data: {"type":"sources","sources":[]}\n\n'
            yield 'data: {"type":"token","token":"blue"}\n\n'
            yield "data: [DONE]\n\n"

        async def fake_rag_with_red_source(req):
            yield 'data: {"type":"sources","sources":[{"quote":"red herring","cited":false}]}\n\n'
            yield 'data: {"type":"token","token":"blue"}\n\n'
            yield "data: [DONE]\n\n"

        # Plain-text expected output must score only answer regardless of sources.
        for stream_fn in (fake_rag_no_sources, fake_rag_with_red_source):
            with patch("app.evaluation.runner.stream_rag_chat", side_effect=stream_fn):
                summary, results = await run_evaluation_experiment(
                    experiment_id=10,
                    target_type="rag",
                    target_id=1,
                    config={},
                    cases=[EvalCase(id=1, datasetId=1, input='{"question":"color?"}', expectedOutput="blue")],
                )
            self.assertEqual(results[0]["metrics"]["exact_match"], 1.0)
            self.assertEqual(summary["average_score"], 1.0)

        # Uncited source containing question must not trigger contains_input=1.
        with patch("app.evaluation.runner.stream_rag_chat", side_effect=fake_rag_with_red_source):
            _, results = await run_evaluation_experiment(
                experiment_id=11,
                target_type="rag",
                target_id=1,
                config={},
                cases=[EvalCase(id=2, datasetId=1, input='{"question":"red"}')],
            )
        self.assertEqual(results[0]["metrics"]["contains_input"], 0.0)
        self.assertEqual(results[0]["output"]["sources"][0]["quote"], "red herring")

        # Explicit structured expectation with sources continues to compare sources.
        with patch("app.evaluation.runner.stream_rag_chat", side_effect=fake_rag_with_red_source):
            _, results = await run_evaluation_experiment(
                experiment_id=12,
                target_type="rag",
                target_id=1,
                config={},
                cases=[
                    EvalCase(
                        id=3,
                        datasetId=1,
                        input='{"question":"color?"}',
                        expectedOutput='{"answer":"blue","sources":[]}',
                    )
                ],
            )
        self.assertEqual(results[0]["metrics"]["exact_match"], 0.0)

    async def test_exact_match_distinguishes_booleans_numbers_and_strings(self):
        from app.evaluation.metrics import calculate_exact_match
        from app.evaluation.runner import EvalCase, run_evaluation_experiment

        self.assertEqual(calculate_exact_match(True, 1), 0.0)
        self.assertEqual(calculate_exact_match(False, 0), 0.0)
        self.assertEqual(calculate_exact_match({"flag": False}, {"flag": 0}), 0.0)
        self.assertEqual(calculate_exact_match([True, 0], [1, False]), 0.0)
        self.assertEqual(calculate_exact_match('"1"', 1), 0.0)
        self.assertEqual(calculate_exact_match({"n": "1"}, {"n": 1}), 0.0)
        self.assertEqual(calculate_exact_match(1, 1.0), 1.0)
        self.assertEqual(calculate_exact_match(True, True), 1.0)

        fake_llm = AsyncMock()
        fake_llm.ainvoke.return_value.content = "1"
        with patch("app.evaluation.runner.get_chat_llm", return_value=fake_llm):
            _, results = await run_evaluation_experiment(
                experiment_id=20,
                target_type="prompt",
                target_id=1,
                config={},
                cases=[EvalCase(id=1, datasetId=1, input='{"question":"bool?"}', expectedOutput="true")],
            )
        self.assertEqual(results[0]["metrics"]["exact_match"], 0.0)


if __name__ == "__main__":
    unittest.main()
