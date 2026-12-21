"""End-to-end tests for ForgeIQ backend (blank-slate custom workflow, proxy, train adapter, carry-forward)."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from http.server import ThreadingHTTPServer  # noqa: E402
from server import ForgeIQApp, create_handler  # noqa: E402


class ForgeIQApiTests(unittest.TestCase):
    def setUp(self) -> None:
        os.environ["FORGEIQ_QUIET"] = "1"
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test.db"
        self.app = ForgeIQApp(db_path=self.db_path, seed=True)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), create_handler(self.app))
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def _req(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_catalog_and_overview(self) -> None:
        status, cat = self._req("GET", "/api/catalog")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(cat["base_models"]), 4)
        self.assertGreaterEqual(len(cat["provider_presets"]), 4)

        status, overview = self._req("GET", "/api/overview")
        self.assertEqual(status, 200)
        self.assertGreater(overview["metrics"]["savings_pct"], 90.0)

    def test_blank_slate_end_to_end_custom_workflow_training_loop(self) -> None:
        # 1. Reset to 100% blank workspace (zero demo data)
        status, _ = self._req("POST", "/api/workspace/reset", {"mode": "blank"})
        self.assertEqual(status, 200)

        # 2. Register a raw open base model
        status, base_res = self._req(
            "POST",
            "/api/models",
            {
                "name": "Raw Qwen 2.5 3B",
                "base_model": "Qwen/Qwen2.5-3B-Instruct",
                "provider_type": "simulator",
                "tier": "open_base",
            },
        )
        self.assertEqual(status, 201)
        base_id = base_res["model"]["id"]

        # 3. Run a brand-new custom workflow ("medical-prior-auth") through proxy -> raw base fails strict output
        user_msg = "Patient #P-404 needs urgent MRI lumbar spine with 6 weeks physical therapy documented."
        sys_msg = "Return strict JSON with keys: auth_status, code, rationale."
        status, chat = self._req(
            "POST",
            "/v1/chat/completions",
            {
                "model": base_id,
                "workflow": "medical-prior-auth",
                "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}],
            },
        )
        self.assertEqual(status, 200)
        trace_id = chat["forgeiq"]["trace_id"]

        # 4. Create a new Eval Suite & Case for this custom workflow (using a held-out variant prompt)
        _, suite_res = self._req(
            "POST",
            "/api/evals/suites",
            {"name": "Prior Auth Compliance", "workflow": "medical-prior-auth", "description": "Verify strict auth JSON"},
        )
        suite_id = suite_res["suite"]["id"]
        _, case_res = self._req(
            "POST",
            f"/api/evals/suites/{suite_id}/cases",
            {
                "title": "Urgent MRI with 6 weeks PT approved",
                "system_prompt": sys_msg,
                "user_prompt": "Patient #P-404 needs urgent MRI lumbar spine with 6 weeks physical therapy documented today.",
                "assertions": [
                    {"type": "json_valid", "strict": True},
                    {"type": "exact_field", "key": "auth_status", "value": "approved"},
                ],
            },
        )
        self.assertIn("case", case_res)

        # 5. Expert fixes the captured production trace (without leaking exact eval wording)
        expert_json = json.dumps(
            {"auth_status": "approved", "code": "CPT-72148", "rationale": "Conservative PT >= 6 weeks satisfied."}
        )
        _, rev = self._req(
            "POST",
            f"/api/traces/{trace_id}/review",
            {
                "status": "corrected",
                "failure_category": "schema_violation",
                "expert_correction": expert_json,
                "expert_notes": "Must emit raw JSON with auth_status=approved",
            },
        )
        self.assertEqual(rev["trace"]["status"], "corrected")

        # 6. Compile dataset -> train owned model -> auto-benchmark suite!
        _, ds_res = self._req(
            "POST",
            "/api/datasets/compile",
            {"name": "Prior Auth Batch 1", "workflow": "medical-prior-auth", "exclude_eval_prompts": True},
        )
        ds_id = ds_res["dataset"]["id"]
        self.assertEqual(ds_res["dataset"]["sft_count"], 1)
        self.assertEqual(ds_res["dataset"]["dpo_count"], 1)

        status, train_res = self._req(
            "POST",
            "/api/finetune/train",
            {
                "name": "Owned Prior-Auth Qwen 3B v1",
                "base_model": "Qwen/Qwen2.5-3B-Instruct",
                "dataset_id": ds_id,
                "parent_model_id": base_id,
                "suite_id": suite_id,
            },
        )
        self.assertEqual(status, 201)
        owned_id = train_res["model"]["id"]
        self.assertEqual(train_res["eval_run"]["summary"][base_id]["pass_rate"], 0.0)
        self.assertEqual(train_res["eval_run"]["summary"][owned_id]["pass_rate"], 100.0)

        # 7. Carry forward to a newer base model -> preserves 100% pass rate!
        status, carry_res = self._req(
            "POST",
            "/api/finetune/carry-forward",
            {
                "name": "Owned Prior-Auth Qwen3 4B v2",
                "base_model": "Qwen/Qwen3-4B-Instruct",
                "parent_model_id": owned_id,
                "suite_id": suite_id,
            },
        )
        self.assertEqual(status, 201)
        carried_id = carry_res["model"]["id"]
        self.assertEqual(carry_res["eval_run"]["summary"][carried_id]["pass_rate"], 100.0)


if __name__ == "__main__":
    unittest.main()
