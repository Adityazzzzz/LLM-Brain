"""End-to-end production tests for ForgeIQ (deployments, API keys, streaming SSE, bulk import, training)."""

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

    def test_catalog_and_streaming_completion(self) -> None:
        status, cat = self._req("GET", "/api/catalog")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(cat["base_models"]), 4)

        # Streaming SSE via Deployment Alias ("refund-triage-prod")
        url = f"http://127.0.0.1:{self.port}/v1/chat/completions"
        payload = json.dumps(
            {
                "model": "refund-triage-prod",
                "stream": True,
                "messages": [{"role": "user", "content": "Order #S-10: $700 refund request"}],
            }
        ).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw_sse = resp.read().decode("utf-8")
        self.assertIn("chat.completion.chunk", raw_sse)
        self.assertIn("data: [DONE]", raw_sse)

    def test_api_key_auth_and_deployment_promotion_gate(self) -> None:
        # 1. Create an API key & enforce auth
        status, key_res = self._req("POST", "/api/keys", {"name": "prod-billing", "workflow_scope": "*"})
        self.assertEqual(status, 201)
        raw_key = key_res["key"]["raw_key"]

        os.environ["FORGEIQ_REQUIRE_AUTH"] = "1"
        unauth_code, _ = self._req(
            "POST",
            "/v1/chat/completions",
            {"model": "refund-triage-prod", "messages": [{"role": "user", "content": "hello"}]},
        )
        self.assertEqual(unauth_code, 401)

        auth_code, auth_res = self._req(
            "POST",
            "/v1/chat/completions",
            {"model": "refund-triage-prod", "messages": [{"role": "user", "content": "Order #100 $600 refund"}]},
            headers={"Authorization": f"Bearer {raw_key}"},
        )
        self.assertEqual(auth_code, 200)
        self.assertEqual(auth_res["forgeiq"]["route_alias"], "refund-triage-prod")

        # 2. Eval Gate blocks promoting raw base model (33% < 95%)
        block_code, block_res = self._req(
            "POST",
            "/api/deployments/refund-triage-prod/promote",
            {"candidate_model_id": "qwen2.5-3b-base"},
        )
        self.assertEqual(block_code, 409)
        self.assertIn("Promotion blocked", block_res["error"])

        # 3. Eval Gate allows promoting carried owned model (100% >= 95%)
        ok_code, ok_res = self._req(
            "POST",
            "/api/deployments/refund-triage-prod/promote",
            {"candidate_model_id": "llama3.2-3b-carried-v2"},
        )
        self.assertEqual(ok_code, 200)
        self.assertTrue(ok_res["promoted"])
        self.assertEqual(ok_res["deployment"]["primary_model_id"], "llama3.2-3b-carried-v2")

    def test_blank_slate_bulk_import_train_and_carry_forward(self) -> None:
        self._req("POST", "/api/workspace/reset", {"mode": "blank"})
        _, base_res = self._req(
            "POST",
            "/api/models",
            {"name": "Raw Qwen 2.5 3B", "base_model": "Qwen/Qwen2.5-3B-Instruct", "tier": "open_base"},
        )
        base_id = base_res["model"]["id"]

        # Bulk import historical logs with expert corrections
        jsonl_logs = "\n".join(
            [
                json.dumps(
                    {
                        "workflow": "medical-prior-auth",
                        "system_prompt": "Return strict JSON with keys: auth_status, code.",
                        "user_prompt": "Patient #P-404 needs urgent MRI lumbar spine with 6 weeks physical therapy documented.",
                        "assistant_output": "Needs review.",
                        "expert_correction": json.dumps({"auth_status": "approved", "code": "CPT-72148"}),
                    }
                )
            ]
        )
        status, imp = self._req("POST", "/api/traces/import", {"jsonl": jsonl_logs, "model_id": base_id})
        self.assertEqual(status, 201)
        self.assertEqual(imp["imported"], 1)

        _, suite_res = self._req("POST", "/api/evals/suites", {"name": "Prior Auth Gate", "workflow": "medical-prior-auth"})
        suite_id = suite_res["suite"]["id"]
        self._req(
            "POST",
            f"/api/evals/suites/{suite_id}/cases",
            {
                "title": "MRI schema + approval",
                "system_prompt": "Return strict JSON with keys: auth_status, code.",
                "user_prompt": "Patient #P-404 needs urgent MRI lumbar spine with 6 weeks physical therapy documented today.",
                "assertions": [
                    {"type": "json_valid", "strict": True},
                    {"type": "json_schema", "types": {"auth_status": "string", "code": "string"}},
                    {"type": "exact_field", "key": "auth_status", "value": "approved"},
                ],
            },
        )

        _, ds_res = self._req("POST", "/api/datasets/compile", {"name": "Prior Auth v1", "workflow": "medical-prior-auth"})
        _, train_res = self._req(
            "POST",
            "/api/finetune/train",
            {
                "name": "Owned Prior-Auth v1",
                "base_model": "Qwen/Qwen2.5-3B-Instruct",
                "dataset_id": ds_res["dataset"]["id"],
                "parent_model_id": base_id,
                "suite_id": suite_id,
            },
        )
        owned_id = train_res["model"]["id"]
        self.assertEqual(train_res["eval_run"]["summary"][base_id]["pass_rate"], 0.0)
        self.assertEqual(train_res["eval_run"]["summary"][owned_id]["pass_rate"], 100.0)


if __name__ == "__main__":
    unittest.main()
