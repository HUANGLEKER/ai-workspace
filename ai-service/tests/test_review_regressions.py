import unittest
from unittest.mock import AsyncMock, patch


class ReviewRuntimeRegressionTest(unittest.IsolatedAsyncioTestCase):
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
