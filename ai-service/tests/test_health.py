import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from main import app


class HealthEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_live_is_available_without_external_dependencies(self):
        response = self.client.get("/health/live")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"code": 200, "message": "ok"})

    @patch("app.health.runtime_ready", return_value=(True, None))
    def test_ready_returns_success_when_runtime_is_ready(self, _runtime_ready):
        fake_repo = MagicMock()
        fake_repo.is_open = True
        fake_repo.ping = AsyncMock(return_value=True)
        with patch("app.vectorstore.pgvector_repository.get_pgvector_repository", return_value=fake_repo):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"code": 200, "message": "ready"})
        fake_repo.ping.assert_awaited_once()

    @patch("app.health.runtime_ready", return_value=(False, "embedding provider configuration is incomplete"))
    def test_ready_returns_sanitized_failure_when_runtime_is_not_ready(self, _runtime_ready):
        response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"code": 503, "message": "runtime is not ready"})
        self.assertNotIn("embedding provider", response.text)

    @patch("app.health.runtime_ready", return_value=(True, None))
    def test_ready_returns_503_when_pgvector_unreachable(self, _runtime_ready):
        fake_repo = MagicMock()
        fake_repo.is_open = True
        fake_repo.ping = AsyncMock(side_effect=RuntimeError("pg down"))
        with patch("app.vectorstore.pgvector_repository.get_pgvector_repository", return_value=fake_repo):
            response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"code": 503, "message": "runtime is not ready"})
        self.assertNotIn("pg down", response.text)

    def test_legacy_health_route_is_absent(self):
        self.assertEqual(self.client.get("/health").status_code, 404)


if __name__ == "__main__":
    unittest.main()
