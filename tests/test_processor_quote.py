import unittest

from fastapi import HTTPException
from fastapi.testclient import TestClient

from api_gateway.server import app
from api_gateway.middleware.auth_middleware import (
    require_processor_quote_access,
    require_pricing_access,
    require_admin_or_owner,
)


class ProcessorQuoteApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._original_overrides = app.dependency_overrides.copy()
        app.dependency_overrides[require_processor_quote_access] = (
            lambda: {"user_id": 789, "role": "PROCESSOR"}
        )
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(cls._original_overrides)

    def setUp(self):
        self.payload = {
            "fico": 740,
            "ltv": 75,
            "loan_amount": 250000,
            "property_type": "single_family",
            "occupancy": "primary",
            "purpose": "purchase",
            "state": "NY",
            "dti": 38,
        }

    def test_processor_can_generate_standalone_v2_quote(self):
        response = self.client.post(
            "/pricing/processor/quote",
            json=self.payload,
        )
        self.assertEqual(response.status_code, 200, response.text)

        result = response.json()["result"]
        self.assertEqual(result["version"], 2)
        self.assertEqual(result["rate"], result["final_rate"])
        self.assertEqual(result["rate_type"], "30yr_fixed")
        self.assertEqual(result["investor"], "SubstantialFunding")

    def test_processor_quote_rejects_unknown_or_privileged_fields(self):
        forbidden_payloads = [
            {**self.payload, "version": 1},
            {**self.payload, "investor": "Bayview"},
            {**self.payload, "product_type": "custom"},
            {**self.payload, "user_id": 123},
            {**self.payload, "application_id": "some-application"},
        ]

        for payload in forbidden_payloads:
            with self.subTest(extra_fields=set(payload) - set(self.payload)):
                response = self.client.post(
                    "/pricing/processor/quote",
                    json=payload,
                )
                self.assertEqual(response.status_code, 422, response.text)

    def test_processor_quote_rejects_invalid_loan_inputs(self):
        invalid_payloads = [
            {**self.payload, "fico": 851},
            {**self.payload, "fico": True},
            {**self.payload, "ltv": 0},
            {**self.payload, "loan_amount": 49999},
            {**self.payload, "dti": 66},
            {**self.payload, "dscr": 0},
            {**self.payload, "state": "New York"},
            {**self.payload, "occupancy": "commercial"},
        ]

        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                response = self.client.post(
                    "/pricing/processor/quote",
                    json=payload,
                )
                self.assertEqual(response.status_code, 422, response.text)


class ProcessorRoleBoundaryTests(unittest.TestCase):
    def test_only_processor_can_use_processor_quote_guard(self):
        processor = {"user_id": 789, "role": "PROCESSOR"}
        self.assertEqual(
            require_processor_quote_access(processor),
            processor,
        )

        for role in (
            "ADMIN",
            "OWNER",
            "STAFF",
            "LOAN_OFFICER",
            "UNDERWRITER",
            "INVESTOR",
            "BORROWER",
            "SERVICING",
        ):
            with self.subTest(role=role):
                with self.assertRaises(HTTPException) as context:
                    require_processor_quote_access(
                        {"user_id": 123, "role": role}
                    )
                self.assertEqual(context.exception.status_code, 403)

    def test_processor_does_not_gain_staff_or_admin_pricing_access(self):
        processor = {"user_id": 789, "role": "PROCESSOR"}

        with self.assertRaises(HTTPException) as staff_error:
            require_pricing_access(processor)
        self.assertEqual(staff_error.exception.status_code, 403)

        with self.assertRaises(HTTPException) as admin_error:
            require_admin_or_owner(processor)
        self.assertEqual(admin_error.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
