import unittest
from unittest.mock import patch


class AgentStreamUsageTest(unittest.IsolatedAsyncioTestCase):
    async def test_stream_reports_missing_usage_and_errors_without_provider_details(self):
        from app.agent.service import run_agent_stream
        from app.models.agent import AgentRunRequest

        async def events(_req):
            yield "usage_missing", None
            raise ValueError("internal provider details")

        req = AgentRunRequest(input="hello", session_id="s1", model="test")
        with patch("app.agent.service._agent_events", new=events):
            output = "".join([chunk async for chunk in run_agent_stream(req)])
        self.assertIn('"prompt_tokens": null', output)
        self.assertIn('"type": "error"', output)
        self.assertNotIn("internal provider details", output)
        self.assertTrue(output.endswith("data: [DONE]\n\n"))

    async def test_stream_emits_usage_before_done(self):
        from app.agent.service import run_agent_stream
        from app.models.agent import AgentRunRequest

        async def events(_req):
            yield "usage", {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}
            yield "answer", "done"

        req = AgentRunRequest(input="hello", session_id="s1", model="test")
        chunks = []
        with patch("app.agent.service._agent_events", new=events):
            async for chunk in run_agent_stream(req):
                chunks.append(chunk)

        output = "".join(chunks)
        self.assertIn('"type": "usage"', output)
        self.assertIn('"total_tokens": 5', output)
        self.assertTrue(output.endswith("data: [DONE]\n\n"))


if __name__ == "__main__":
    unittest.main()
