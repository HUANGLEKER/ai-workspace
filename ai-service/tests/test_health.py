import unittest
from unittest.mock import patch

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
        response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"code": 200, "message": "ready"})

    @patch("app.health.runtime_ready", return_value=(False, "embedding provider configuration is incomplete"))
    def test_ready_returns_sanitized_failure_when_runtime_is_not_ready(self, _runtime_ready):
        response = self.client.get("/health/ready")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"code": 503, "message": "runtime is not ready"})
        self.assertNotIn("embedding provider", response.text)

    def test_legacy_health_route_is_absent(self):
        self.assertEqual(self.client.get("/health").status_code, 404)


if __name__ == "__main__":
    unittest.main()
