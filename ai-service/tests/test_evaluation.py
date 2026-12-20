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


if __name__ == "__main__":
    unittest.main()
