import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from api_gateway.server import app
from api_gateway.middleware.auth_middleware import (
    get_current_user,
    require_admin_or_owner,
)
import api_gateway.routes.pricing_routes as pricing_routes
from shared.engine_registry import get_engines
from shared.matrix_loader import load_matrix


class AdminMatrixSectionsApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def setUp(self):
        self.original_overrides = app.dependency_overrides.copy()
        app.dependency_overrides.clear()
        app.dependency_overrides[require_admin_or_owner] = (
            lambda: {"user_id": 123, "role": "ADMIN"}
        )

        self.temp_dir = tempfile.TemporaryDirectory()
        self.matrix_path = Path(self.temp_dir.name) / "pricing_matrix.json"
        self.original_matrix = load_matrix()
        self.original_bytes = json.dumps(
            self.original_matrix, indent=2
        ).encode("utf-8")
        self.matrix_path.write_bytes(self.original_bytes)

        self.path_patch = patch.object(
            pricing_routes,
            "resolve_matrix_path",
            return_value=self.matrix_path,
        )
        self.path_patch.start()

    def tearDown(self):
        self.path_patch.stop()
        self.temp_dir.cleanup()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.original_overrides)

    def assert_original_preserved(self):
        self.assertEqual(self.matrix_path.read_bytes(), self.original_bytes)

    def test_admin_can_read_both_sections(self):
        cases = (
            ("/pricing/admin/borrower-rules", "eligibilityRules"),
            ("/pricing/admin/llpa", "llpa"),
        )
        for url, key in cases:
            with self.subTest(section=key):
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(
                    response.json()["section"],
                    self.original_matrix[key],
                )

    def test_borrower_rules_update_persists_and_preserves_other_sections(self):
        updated = copy.deepcopy(self.original_matrix["eligibilityRules"])
        updated["maxDti"]["standard"] = 49

        response = self.client.put(
            "/pricing/admin/borrower-rules",
            json=updated,
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["section"], updated)

        saved = json.loads(self.matrix_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["eligibilityRules"], updated)
        for key, value in self.original_matrix.items():
            if key != "eligibilityRules":
                self.assertEqual(saved[key], value)

        reread = self.client.get("/pricing/admin/borrower-rules")
        self.assertEqual(reread.status_code, 200)
        self.assertEqual(reread.json()["section"], updated)

    def test_llpa_update_persists_and_preserves_other_sections(self):
        updated = copy.deepcopy(self.original_matrix["llpa"])
        updated["occupancy"]["primary"] = 0.125

        response = self.client.put(
            "/pricing/admin/llpa",
            json=updated,
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["section"], updated)

        saved = json.loads(self.matrix_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["llpa"], updated)
        for key, value in self.original_matrix.items():
            if key != "llpa":
                self.assertEqual(saved[key], value)

        reread = self.client.get("/pricing/admin/llpa")
        self.assertEqual(reread.status_code, 200)
        self.assertEqual(reread.json()["section"], updated)

    def test_both_engines_refresh_after_section_update(self):
        engine_v1_before, engine_v2_before = get_engines(self.matrix_path)
        updated = copy.deepcopy(self.original_matrix["llpa"])
        updated["occupancy"]["primary"] = 0.125

        response = self.client.put("/pricing/admin/llpa", json=updated)
        self.assertEqual(response.status_code, 200, response.text)

        engine_v1_after, engine_v2_after = get_engines(self.matrix_path)
        self.assertIsNot(engine_v1_before, engine_v1_after)
        self.assertIsNot(engine_v2_before, engine_v2_after)
        self.assertEqual(engine_v1_after.matrix["llpa"], updated)
        self.assertEqual(engine_v2_after.engine.matrix["llpa"], updated)

    def test_invalid_sections_are_rejected_without_changing_matrix(self):
        bad_rules = copy.deepcopy(self.original_matrix["eligibilityRules"])
        bad_rules["maxDti"]["standard"] = 0

        bad_llpa = copy.deepcopy(self.original_matrix["llpa"])
        bad_llpa["occupancy"]["primary"] = "invalid"

        cases = (
            ("/pricing/admin/borrower-rules", bad_rules),
            ("/pricing/admin/llpa", bad_llpa),
        )
        for url, payload in cases:
            with self.subTest(url=url):
                response = self.client.put(url, json=payload)
                self.assertEqual(response.status_code, 422, response.text)
                self.assert_original_preserved()

    def test_failed_activation_preserves_original_matrix(self):
        updated = copy.deepcopy(self.original_matrix["eligibilityRules"])
        updated["maxDti"]["standard"] = 49

        with patch.object(
            pricing_routes,
            "replace_matrix_and_refresh",
            side_effect=pricing_routes.MatrixActivationError(
                "Simulated activation failure"
            ),
        ):
            response = self.client.put(
                "/pricing/admin/borrower-rules",
                json=updated,
            )

        self.assertEqual(response.status_code, 500, response.text)
        self.assert_original_preserved()

    def test_missing_authentication_is_rejected(self):
        app.dependency_overrides.pop(require_admin_or_owner, None)
        response = self.client.get("/pricing/admin/llpa")
        self.assertEqual(response.status_code, 401)

    def test_borrower_is_rejected(self):
        app.dependency_overrides.pop(require_admin_or_owner, None)
        app.dependency_overrides[get_current_user] = (
            lambda: {"user_id": 456, "role": "BORROWER"}
        )
        response = self.client.get("/pricing/admin/borrower-rules")
        self.assertEqual(response.status_code, 403)

    def test_owner_can_read_and_update_sections(self):
        app.dependency_overrides[require_admin_or_owner] = (
            lambda: {"user_id": 789, "role": "OWNER"}
        )
        updated = copy.deepcopy(self.original_matrix["llpa"])
        updated["occupancy"]["primary"] = 0.125

        read_response = self.client.get("/pricing/admin/llpa")
        self.assertEqual(read_response.status_code, 200, read_response.text)

        write_response = self.client.put(
            "/pricing/admin/llpa",
            json=updated,
        )
        self.assertEqual(write_response.status_code, 200, write_response.text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
