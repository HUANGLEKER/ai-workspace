import json
import unittest
from unittest.mock import patch


class AgentStreamUsageTest(unittest.IsolatedAsyncioTestCase):
    async def test_unknown_round_survives_between_known_rounds(self):
        from app.agent.service import run_agent, run_agent_stream
        from app.models.agent import AgentRunRequest

        async def events(_req):
            yield "usage", {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}
            yield "usage_missing", None
            yield "usage", {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
            yield "answer", "done"

        req = AgentRunRequest(input="hello", session_id="s1")
        with patch("app.agent.service._agent_events", new=events):
            result = await run_agent(req)
            chunks = [chunk async for chunk in run_agent_stream(req)]
        self.assertIsNone(result.token_usage)
        self.assertEqual(chunks[-1], "data: [DONE]\n\n")
        frames = [json.loads(chunk.removeprefix("data: ")) for chunk in chunks[:-1]]
        self.assertEqual([f["type"] for f in frames], ["usage", "usage", "usage", "answer"])
        self.assertEqual([f["total_tokens"] for f in frames[:-1]], [5, None, 2])
        self.assertTrue(all(f["session_id"] == req.session_id for f in frames))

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
