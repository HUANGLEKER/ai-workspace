import unittest
from unittest.mock import AsyncMock, patch


class AgentTeamRuntimeTest(unittest.IsolatedAsyncioTestCase):
    async def test_run_agent_team_emits_ordered_steps_and_stops_at_max_steps(self):
        from app.agent.service import run_agent_team
        from app.models.agent import AgentTeamRunRequest, AgentRunResponse

        worker = AsyncMock(return_value=AgentRunResponse(session_id="test",output="real member output"))
        self.enterContext(patch("app.agent.service.run_agent", new=worker))
        result = await run_agent_team(
            AgentTeamRunRequest(
                run_id=7,
                team_id=3,
                input="实现登录测试",
                routing_mode="sequential",
                config={
                    "agents": [
                        {"id": 11, "role": "planner", "name": "Planner"},
                        {"id": 12, "role": "coder", "name": "Coder"},
                        {"id": 13, "role": "reviewer", "name": "Reviewer"},
                    ],
                    "max_steps": 2,
                },
            )
        )

        self.assertEqual(result.run_id, 7)
        self.assertEqual(result.output, "real member output")
        self.assertEqual(worker.await_count, 2)
        self.assertEqual(result.status, "FAILED")
        self.assertIn("max_steps", result.error_msg)
        self.assertEqual([s.step_type for s in result.steps], ["planner", "coder"])
        self.assertEqual(result.steps[0].agent_id, 11)
        self.assertEqual(result.steps[1].step_no, 2)


if __name__ == "__main__":
    unittest.main()
