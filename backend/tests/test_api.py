"""Deep enterprise integration tests for ForgeIQ."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from http.server import ThreadingHTTPServer  # noqa: E402
from server import ForgeIQApp, create_handler  # noqa: E402


class ForgeIQApiTests(unittest.TestCase):
    def setUp(self) -> None:
        os.environ["FORGEIQ_QUIET"] = "1"
        os.environ["FORGEIQ_REQUIRE_AUTH"] = "0"
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test.db"
        self.app = ForgeIQApp(db_path=self.db_path, seed=True)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), create_handler(self.app))
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        os.environ["FORGEIQ_REQUIRE_AUTH"] = "0"
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def _req(self, method: str, path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req_headers = {"Content-Type": "application/json", **(headers or {})} if body is not None else (headers or {})
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_deep_analytics_prompts_guardrails_and_shadow_replay(self) -> None:
        # 1. Deep analytics & failure clusters
        status, analytics = self._req("GET", "/api/analytics/deep")
        self.assertEqual(status, 200)
        self.assertIn("latency_percentiles", analytics)
        self.assertGreaterEqual(len(analytics["failure_clusters"]), 1)

        # 2. Prompt versioning
        status, prm = self._req(
            "POST",
            "/api/prompts",
            {
                "workflow": "refund-triage",
                "name": "Strict V3",
                "system_prompt": "You are Acme Support Triage v3. Reply in strict JSON.",
                "changelog": "Tightened JSON rule",
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(prm["prompt"]["version"], 3)

        # 3. Guardrail PII redaction on live /v1/chat/completions
        status, chat = self._req(
            "POST",
            "/v1/chat/completions",
            {
                "model": "refund-triage-prod",
                "messages": [{"role": "user", "content": "Order #12: reach me at john.doe@example.com for $650 refund"}],
            },
        )
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(chat["forgeiq"]["guardrail_flags"]), 1)

        # 4. Shadow Replay against historical production traces
        status, rep = self._req(
            "POST",
            "/api/deployments/refund-triage-prod/replay",
            {"candidate_model_id": "llama3.2-3b-carried-v2", "limit": 5},
        )
        self.assertEqual(status, 201)
        self.assertGreaterEqual(rep["replay"]["total_replayed"], 1)

    def test_blind_arena_elo_and_synthetic_distillation(self) -> None:
        # 1. Run arena match & vote
        status, match = self._req(
            "POST",
            "/api/arena/match",
            {
                "workflow": "refund-triage",
                "model_a_id": "qwen2.5-3b-base",
                "model_b_id": "qwen2.5-3b-owned-v1",
                "user_prompt": "Order #R-88: $720 refund request",
            },
        )
        self.assertEqual(status, 200)
        status, vote = self._req(
            "POST",
            "/api/arena/vote",
            {
                **match,
                "winner": "b",
                "save_as_dpo": True,
            },
        )
        self.assertEqual(status, 201)
        self.assertGreater(vote["elo"]["qwen2.5-3b-owned-v1"], 1240.0)

        # 2. Synthesize boundary edge-case dataset
        status, syn = self._req(
            "POST",
            "/api/datasets/synthesize",
            {
                "name": "Synthetic Refund Boundary Pack",
                "workflow": "refund-triage",
                "teacher_model_id": "frontier-gpt-rented",
                "count": 4,
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(syn["dataset"]["sft_count"], 4)
        self.assertEqual(syn["dataset"]["quality"]["json_valid_pct"], 100.0)

    def test_api_key_auth_and_promotion_gate(self) -> None:
        _, key_res = self._req("POST", "/api/keys", {"name": "prod-billing", "workflow_scope": "*"})
        raw_key = key_res["key"]["raw_key"]

        os.environ["FORGEIQ_REQUIRE_AUTH"] = "1"
        unauth_code, _ = self._req(
            "POST",
            "/v1/chat/completions",
            {"model": "refund-triage-prod", "messages": [{"role": "user", "content": "hello"}]},
        )
        self.assertEqual(unauth_code, 401)

        auth_code, _ = self._req(
            "POST",
            "/v1/chat/completions",
            {"model": "refund-triage-prod", "messages": [{"role": "user", "content": "Order #100 $600 refund"}]},
            headers={"Authorization": f"Bearer {raw_key}"},
        )
        self.assertEqual(auth_code, 200)

        block_code, _ = self._req(
            "POST",
            "/api/deployments/refund-triage-prod/promote",
            {"candidate_model_id": "qwen2.5-3b-base"},
        )
        self.assertEqual(block_code, 409)

        ok_code, ok_res = self._req(
            "POST",
            "/api/deployments/refund-triage-prod/promote",
            {"candidate_model_id": "llama3.2-3b-carried-v2"},
        )
        self.assertEqual(ok_code, 200)
        self.assertTrue(ok_res["promoted"])


if __name__ == "__main__":
    unittest.main()
