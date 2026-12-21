"""ForgeIQ HTTP API & OpenAI-compatible enterprise gateway server."""

from __future__ import annotations

import json
import mimetypes
import os
import random
import sqlite3
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from analytics import compute_deep_analytics, run_shadow_replay
from dataset_compiler import compile_dataset
from db import (
    BASE_MODEL_CATALOG,
    PROVIDER_PRESETS,
    clear_all_data,
    generate_api_key,
    get_connection,
    hash_api_key,
    init_db,
    log_audit,
    new_id,
    seed_demo_data,
    utc_now,
)
from eval_engine import execute_eval_suite
from guardrails import apply_guardrails, dispatch_webhooks
from providers import (
    deploy_ollama_modelfile,
    iter_sse_chunks,
    run_chat_completion,
    test_openai_compat_endpoint,
)
from synthesizer import synthesize_training_dataset
from trainer_export import build_colab_notebook, build_lora_script, train_owned_adapter

FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return dict(row)


class ForgeIQApp:
    def __init__(self, db_path: str | Path | None = None, seed: bool = True) -> None:
        self.db_path = db_path
        conn = get_connection(db_path)
        init_db(conn, seed=seed)
        conn.close()

    def conn(self) -> sqlite3.Connection:
        return get_connection(self.db_path)


def create_handler(app: ForgeIQApp):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            if os.environ.get("FORGEIQ_QUIET") != "1":
                super().log_message(format, *args)

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-ForgeIQ-Workflow")

        def _send_json(self, status: int, payload: Any) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_text(self, status: int, content: str, content_type: str, filename: str | None = None) -> None:
            body = content.encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            if filename:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8") or "{}")

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(HTTPStatus.NO_CONTENT)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            try:
                if path == "/api/health":
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "service": "ForgeIQ - Own Your Intelligence",
                            "auth_required": os.environ.get("FORGEIQ_REQUIRE_AUTH", "0") == "1",
                        },
                    )
                elif path == "/api/catalog":
                    self._handle_catalog()
                elif path == "/api/overview":
                    self._handle_overview()
                elif path == "/api/analytics/deep":
                    self._handle_deep_analytics()
                elif path == "/api/models":
                    self._handle_list_models()
                elif path == "/api/prompts":
                    self._handle_list_prompts()
                elif path == "/api/deployments":
                    self._handle_list_deployments()
                elif path == "/api/replays":
                    self._handle_list_replays()
                elif path == "/api/guardrails":
                    self._handle_list_guardrails()
                elif path == "/api/webhooks":
                    self._handle_list_webhooks()
                elif path == "/api/keys":
                    self._handle_list_keys()
                elif path == "/api/traces":
                    self._handle_list_traces(query)
                elif path == "/api/arena":
                    self._handle_list_arena()
                elif path == "/api/evals/suites":
                    self._handle_list_suites()
                elif path.startswith("/api/evals/runs/"):
                    self._handle_get_run(path.split("/")[-1])
                elif path == "/api/datasets":
                    self._handle_list_datasets()
                elif path.startswith("/api/datasets/") and path.endswith("/download"):
                    ds_id = path.split("/")[-2]
                    fmt = (query.get("format") or ["sft"])[0]
                    self._handle_download_dataset(ds_id, fmt)
                elif path.startswith("/api/datasets/"):
                    self._handle_get_dataset(path.split("/")[-1])
                elif path == "/api/finetune/jobs":
                    self._handle_list_jobs()
                else:
                    self._serve_static_or_404(path)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_POST(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json()
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body"})
                return

            try:
                if path == "/v1/chat/completions":
                    self._handle_chat_completions(body)
                elif path == "/api/workspace/reset":
                    self._handle_workspace_reset(body)
                elif path == "/api/models":
                    self._handle_create_model(body)
                elif path.startswith("/api/models/") and path.endswith("/test"):
                    self._handle_test_model(path.split("/")[-2])
                elif path == "/api/prompts":
                    self._handle_create_prompt(body)
                elif path.startswith("/api/prompts/") and path.endswith("/activate"):
                    self._handle_activate_prompt(path.split("/")[-2])
                elif path == "/api/deployments":
                    self._handle_upsert_deployment(body)
                elif path.startswith("/api/deployments/") and path.endswith("/promote"):
                    alias = urllib.parse.unquote(path.split("/")[-2])
                    self._handle_promote_deployment(alias, body)
                elif path.startswith("/api/deployments/") and path.endswith("/replay"):
                    alias = urllib.parse.unquote(path.split("/")[-2])
                    self._handle_replay_deployment(alias, body)
                elif path == "/api/guardrails":
                    self._handle_create_guardrail(body)
                elif path == "/api/webhooks":
                    self._handle_create_webhook(body)
                elif path.startswith("/api/webhooks/") and path.endswith("/test"):
                    self._handle_test_webhook(path.split("/")[-2])
                elif path == "/api/keys":
                    self._handle_create_key(body)
                elif path == "/api/traces/import":
                    self._handle_import_traces(body)
                elif path.startswith("/api/traces/") and path.endswith("/review"):
                    self._handle_review_trace(path.split("/")[-2], body)
                elif path == "/api/arena/match":
                    self._handle_arena_match(body)
                elif path == "/api/arena/vote":
                    self._handle_arena_vote(body)
                elif path == "/api/evals/suites":
                    self._handle_create_suite(body)
                elif path.startswith("/api/evals/suites/") and path.endswith("/cases"):
                    self._handle_add_case(path.split("/")[-2], body)
                elif path.startswith("/api/evals/suites/") and path.endswith("/run"):
                    self._handle_run_suite(path.split("/")[-2], body)
                elif path == "/api/datasets/compile":
                    self._handle_compile_dataset(body)
                elif path == "/api/datasets/synthesize":
                    self._handle_synthesize_dataset(body)
                elif path == "/api/finetune/export":
                    self._handle_export_finetune(body)
                elif path == "/api/finetune/train":
                    self._handle_train_adapter(body)
                elif path == "/api/finetune/deploy-ollama":
                    self._handle_deploy_ollama(body)
                elif path == "/api/finetune/carry-forward":
                    self._handle_carry_forward(body)
                else:
                    self._send_json(404, {"error": f"Unknown route: {path}"})
            except PermissionError as exc:
                self._send_json(401, {"error": str(exc)})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except RuntimeError as exc:
                self._send_json(502, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

        def do_PATCH(self) -> None:  # noqa: N802
            path = urllib.parse.urlparse(self.path).path
            try:
                body = self._read_json()
                if path.startswith("/api/models/"):
                    self._handle_update_model(path.split("/")[-1], body)
                elif path.startswith("/api/guardrails/"):
                    self._handle_update_guardrail(path.split("/")[-1], body)
                else:
                    self._send_json(404, {"error": f"Unknown route: {path}"})
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})

        def do_DELETE(self) -> None:  # noqa: N802
            path = urllib.parse.urlparse(self.path).path
            conn = app.conn()
            try:
                if path.startswith("/api/models/"):
                    cur = conn.execute("DELETE FROM models WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/prompts/"):
                    cur = conn.execute("DELETE FROM prompts WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/deployments/"):
                    alias = urllib.parse.unquote(path.split("/")[-1])
                    cur = conn.execute("DELETE FROM deployments WHERE alias = ?", (alias,))
                elif path.startswith("/api/guardrails/"):
                    cur = conn.execute("DELETE FROM guardrail_policies WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/webhooks/"):
                    cur = conn.execute("DELETE FROM webhooks WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/keys/"):
                    cur = conn.execute("DELETE FROM api_keys WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/traces/"):
                    cur = conn.execute("DELETE FROM traces WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/evals/suites/"):
                    cur = conn.execute("DELETE FROM eval_suites WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/evals/cases/"):
                    cur = conn.execute("DELETE FROM eval_cases WHERE id = ?", (path.split("/")[-1],))
                elif path.startswith("/api/datasets/"):
                    cur = conn.execute("DELETE FROM datasets WHERE id = ?", (path.split("/")[-1],))
                else:
                    self._send_json(404, {"error": f"Unknown route: {path}"})
                    return
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Record not found"})
                else:
                    self._send_json(200, {"deleted": True})
            finally:
                conn.close()

        # --- Handlers ---

        def _handle_catalog(self) -> None:
            conn = app.conn()
            try:
                wf_rows = conn.execute(
                    "SELECT DISTINCT workflow FROM traces UNION SELECT DISTINCT workflow FROM eval_suites UNION SELECT DISTINCT workflow FROM deployments UNION SELECT DISTINCT workflow FROM prompts"
                ).fetchall()
                workflows = sorted({r["workflow"] for r in wf_rows if r["workflow"]})
                case_rows = conn.execute(
                    "SELECT ec.title, es.workflow, ec.system_prompt, ec.user_prompt FROM eval_cases ec JOIN eval_suites es ON es.id = ec.suite_id ORDER BY ec.created_at DESC LIMIT 8"
                ).fetchall()
                templates = [_row_to_dict(r) for r in case_rows]
                self._send_json(
                    200,
                    {
                        "base_models": BASE_MODEL_CATALOG,
                        "provider_presets": PROVIDER_PRESETS,
                        "workflows": workflows,
                        "templates": templates,
                    },
                )
            finally:
                conn.close()

        def _handle_workspace_reset(self, body: dict[str, Any]) -> None:
            mode = body.get("mode", "blank")
            conn = app.conn()
            try:
                clear_all_data(conn)
                if mode == "demo":
                    seed_demo_data(conn)
                self._send_json(200, {"ok": True, "mode": mode})
            finally:
                conn.close()

        def _handle_overview(self) -> None:
            conn = app.conn()
            try:
                models = [_row_to_dict(r) for r in conn.execute("SELECT * FROM models ORDER BY created_at ASC").fetchall()]
                traces = conn.execute("SELECT status, estimated_cost_usd, rented_equiv_cost_usd, workflow FROM traces").fetchall()
                suites_cnt = conn.execute("SELECT COUNT(*) AS c FROM eval_suites").fetchone()["c"]
                cases_cnt = conn.execute("SELECT COUNT(*) AS c FROM eval_cases").fetchone()["c"]
                datasets_cnt = conn.execute("SELECT COUNT(*) AS c FROM datasets").fetchone()["c"]
                jobs_cnt = conn.execute("SELECT COUNT(*) AS c FROM training_jobs").fetchone()["c"]
                deployments_cnt = conn.execute("SELECT COUNT(*) AS c FROM deployments").fetchone()["c"]
                prompts_cnt = conn.execute("SELECT COUNT(*) AS c FROM prompts").fetchone()["c"]
                latest_run = conn.execute("SELECT * FROM eval_runs ORDER BY created_at DESC LIMIT 1").fetchone()

                total_traces = len(traces)
                corrected_count = sum(1 for t in traces if t["status"] == "corrected")
                failed_count = sum(1 for t in traces if t["status"] == "failed")
                passed_count = sum(1 for t in traces if t["status"] == "passed")
                unreviewed_count = sum(1 for t in traces if t["status"] == "unreviewed")
                actual_cost = sum(float(t["estimated_cost_usd"] or 0) for t in traces)
                rented_cost = sum(float(t["rented_equiv_cost_usd"] or 0) for t in traces)
                savings_pct = round(((rented_cost - actual_cost) / rented_cost) * 100.0, 1) if rented_cost > 0 else 0.0

                wf_rows = conn.execute(
                    "SELECT DISTINCT workflow FROM traces UNION SELECT DISTINCT workflow FROM eval_suites UNION SELECT DISTINCT workflow FROM deployments UNION SELECT DISTINCT workflow FROM prompts"
                ).fetchall()
                workflows = sorted({r["workflow"] for r in wf_rows if r["workflow"]})

                self._send_json(
                    200,
                    {
                        "metrics": {
                            "total_traces": total_traces,
                            "corrected_count": corrected_count,
                            "failed_count": failed_count,
                            "passed_count": passed_count,
                            "unreviewed_count": unreviewed_count,
                            "eval_suites": suites_cnt,
                            "eval_cases": cases_cnt,
                            "datasets_compiled": datasets_cnt,
                            "training_jobs": jobs_cnt,
                            "deployments_count": deployments_cnt,
                            "prompts_count": prompts_cnt,
                            "owned_models": sum(1 for m in models if m["tier"] == "owned_lora"),
                            "actual_cost_usd": round(actual_cost, 6),
                            "rented_equiv_cost_usd": round(rented_cost, 6),
                            "savings_pct": savings_pct,
                        },
                        "workflows": workflows,
                        "latest_eval_run": {
                            "id": latest_run["id"],
                            "suite_id": latest_run["suite_id"],
                            "summary": json.loads(latest_run["summary_json"]),
                            "created_at": latest_run["created_at"],
                        }
                        if latest_run
                        else None,
                    },
                )
            finally:
                conn.close()

        def _handle_deep_analytics(self) -> None:
            conn = app.conn()
            try:
                self._send_json(200, compute_deep_analytics(conn))
            finally:
                conn.close()

        def _handle_list_models(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    """
                    SELECT m.*, ma.dataset_id AS adapter_dataset_id, ma.modelfile_text
                    FROM models m
                    LEFT JOIN model_adapters ma ON ma.model_id = m.id
                    ORDER BY m.created_at ASC
                    """
                ).fetchall()
                self._send_json(200, {"models": [_row_to_dict(r) for r in rows]})
            finally:
                conn.close()

        def _handle_create_model(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            base_model = (body.get("base_model") or "").strip()
            if not name or not base_model:
                raise ValueError("Both 'name' and 'base_model' are required")
            model_id = (body.get("id") or "").strip() or new_id("mdl")
            conn = app.conn()
            try:
                conn.execute(
                    """
                    INSERT INTO models (
                        id, name, base_model, provider_type, endpoint_url, api_key_env,
                        tier, status, cost_per_1m_input, cost_per_1m_output, avg_latency_ms,
                        adapter_version, parent_model_id, notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        model_id,
                        name,
                        base_model,
                        body.get("provider_type", "simulator"),
                        body.get("endpoint_url", ""),
                        body.get("api_key_env", ""),
                        body.get("tier", "open_base"),
                        body.get("status", "active"),
                        float(body.get("cost_per_1m_input", 0.08)),
                        float(body.get("cost_per_1m_output", 0.16)),
                        int(body.get("avg_latency_ms", 220)),
                        body.get("adapter_version", "v1"),
                        body.get("parent_model_id", ""),
                        body.get("notes", ""),
                        utc_now(),
                    ),
                )
                log_audit(conn, "model.created", model_id, {"name": name, "base_model": base_model})
                conn.commit()
                row = conn.execute("SELECT * FROM models WHERE id = ?", (model_id,)).fetchone()
                self._send_json(201, {"model": _row_to_dict(row)})
            finally:
                conn.close()

        def _handle_update_model(self, model_id: str, body: dict[str, Any]) -> None:
            allowed = {"name", "status", "endpoint_url", "api_key_env", "tier", "notes", "adapter_version", "cost_per_1m_input", "cost_per_1m_output"}
            updates = {k: v for k, v in body.items() if k in allowed}
            if not updates:
                raise ValueError("No valid fields to update")
            sets = ", ".join(f"{k} = ?" for k in updates)
            vals = list(updates.values()) + [model_id]
            conn = app.conn()
            try:
                cur = conn.execute(f"UPDATE models SET {sets} WHERE id = ?", vals)
                conn.commit()
                if cur.rowcount == 0:
                    self._send_json(404, {"error": "Model not found"})
                    return
                row = conn.execute("SELECT * FROM models WHERE id = ?", (model_id,)).fetchone()
                self._send_json(200, {"model": _row_to_dict(row)})
            finally:
                conn.close()

        def _handle_test_model(self, model_id: str) -> None:
            conn = app.conn()
            try:
                row = conn.execute("SELECT * FROM models WHERE id = ?", (model_id,)).fetchone()
                if not row:
                    self._send_json(404, {"error": "Model not found"})
                    return
                model = dict(row)
                if model["provider_type"] == "simulator":
                    self._send_json(200, {"ok": True, "latency_ms": model["avg_latency_ms"], "mode": "simulator"})
                    return
                result = test_openai_compat_endpoint(model)
                self._send_json(200, result)
            finally:
                conn.close()

        # --- Prompts ---
        def _handle_list_prompts(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute("SELECT * FROM prompts ORDER BY workflow ASC, version DESC").fetchall()
                items = [{**_row_to_dict(r), "output_schema": json.loads(r["output_schema_json"] or "{}")} for r in rows]
                self._send_json(200, {"prompts": items})
            finally:
                conn.close()

        def _handle_create_prompt(self, body: dict[str, Any]) -> None:
            workflow = (body.get("workflow") or "").strip()
            name = (body.get("name") or "").strip()
            system_prompt = (body.get("system_prompt") or "").strip()
            if not workflow or not name or not system_prompt:
                raise ValueError("'workflow', 'name', and 'system_prompt' are required")
            conn = app.conn()
            try:
                max_v = conn.execute("SELECT COALESCE(MAX(version), 0) AS v FROM prompts WHERE workflow = ?", (workflow,)).fetchone()["v"]
                next_v = int(max_v) + 1
                pid = new_id("prm")
                schema_obj = body.get("output_schema") or {}
                if isinstance(schema_obj, str):
                    schema_obj = json.loads(schema_obj or "{}")
                if body.get("activate", True):
                    conn.execute("UPDATE prompts SET is_active = 0 WHERE workflow = ?", (workflow,))
                conn.execute(
                    """
                    INSERT INTO prompts (
                        id, workflow, version, name, system_prompt, output_schema_json,
                        temperature, max_tokens, is_active, changelog, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pid,
                        workflow,
                        next_v,
                        name,
                        system_prompt,
                        json.dumps(schema_obj),
                        float(body.get("temperature", 0.1)),
                        int(body.get("max_tokens", 512)),
                        1 if body.get("activate", True) else 0,
                        body.get("changelog", ""),
                        utc_now(),
                    ),
                )
                log_audit(conn, "prompt.created", pid, {"workflow": workflow, "version": next_v})
                conn.commit()
                row = conn.execute("SELECT * FROM prompts WHERE id = ?", (pid,)).fetchone()
                self._send_json(201, {"prompt": {**_row_to_dict(row), "output_schema": schema_obj}})
            finally:
                conn.close()

        def _handle_activate_prompt(self, prompt_id: str) -> None:
            conn = app.conn()
            try:
                row = conn.execute("SELECT * FROM prompts WHERE id = ?", (prompt_id,)).fetchone()
                if not row:
                    self._send_json(404, {"error": "Prompt not found"})
                    return
                conn.execute("UPDATE prompts SET is_active = 0 WHERE workflow = ?", (row["workflow"],))
                conn.execute("UPDATE prompts SET is_active = 1 WHERE id = ?", (prompt_id,))
                log_audit(conn, "prompt.activated", prompt_id, {"workflow": row["workflow"], "version": row["version"]})
                conn.commit()
                self._send_json(200, {"activated": prompt_id})
            finally:
                conn.close()

        # --- Guardrails & Webhooks ---
        def _handle_list_guardrails(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute("SELECT * FROM guardrail_policies ORDER BY created_at DESC").fetchall()
                self._send_json(200, {"policies": [_row_to_dict(r) for r in rows]})
            finally:
                conn.close()

        def _handle_create_guardrail(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            rule_type = (body.get("rule_type") or "regex").strip()
            if not name:
                raise ValueError("'name' is required")
            gid = new_id("grd")
            conn = app.conn()
            try:
                conn.execute(
                    "INSERT INTO guardrail_policies (id, name, rule_type, pattern, action, enabled, hits_count, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)",
                    (gid, name, rule_type, body.get("pattern", ""), body.get("action", "redact"), utc_now()),
                )
                conn.commit()
                row = conn.execute("SELECT * FROM guardrail_policies WHERE id = ?", (gid,)).fetchone()
                self._send_json(201, {"policy": _row_to_dict(row)})
            finally:
                conn.close()

        def _handle_update_guardrail(self, gid: str, body: dict[str, Any]) -> None:
            allowed = {"enabled", "action", "pattern", "name"}
            updates = {k: v for k, v in body.items() if k in allowed}
            if not updates:
                raise ValueError("No valid fields")
            sets = ", ".join(f"{k} = ?" for k in updates)
            vals = list(updates.values()) + [gid]
            conn = app.conn()
            try:
                conn.execute(f"UPDATE guardrail_policies SET {sets} WHERE id = ?", vals)
                conn.commit()
                row = conn.execute("SELECT * FROM guardrail_policies WHERE id = ?", (gid,)).fetchone()
                self._send_json(200, {"policy": _row_to_dict(row)})
            finally:
                conn.close()

        def _handle_list_webhooks(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute("SELECT * FROM webhooks ORDER BY created_at DESC").fetchall()
                items = [{**_row_to_dict(r), "events": json.loads(r["events_json"] or "[]")} for r in rows]
                self._send_json(200, {"webhooks": items})
            finally:
                conn.close()

        def _handle_create_webhook(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            url = (body.get("url") or "").strip()
            if not name or not url:
                raise ValueError("'name' and 'url' are required")
            wid = new_id("whk")
            events = body.get("events") or ["*"]
            conn = app.conn()
            try:
                conn.execute(
                    "INSERT INTO webhooks (id, name, url, events_json, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)",
                    (wid, name, url, json.dumps(events), utc_now()),
                )
                conn.commit()
                row = conn.execute("SELECT * FROM webhooks WHERE id = ?", (wid,)).fetchone()
                self._send_json(201, {"webhook": {**_row_to_dict(row), "events": events}})
            finally:
                conn.close()

        def _handle_test_webhook(self, wid: str) -> None:
            conn = app.conn()
            try:
                row = conn.execute("SELECT * FROM webhooks WHERE id = ?", (wid,)).fetchone()
                if not row:
                    self._send_json(404, {"error": "Webhook not found"})
                    return
                dispatch_webhooks(conn, "webhook.test", {"webhook_id": wid, "timestamp": utc_now()})
                updated = conn.execute("SELECT * FROM webhooks WHERE id = ?", (wid,)).fetchone()
                self._send_json(200, {"webhook": _row_to_dict(updated)})
            finally:
                conn.close()

        # --- Deployments & Replays ---
        def _handle_list_deployments(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    """
                    SELECT d.*,
                           pm.name AS primary_model_name,
                           cm.name AS canary_model_name,
                           fm.name AS fallback_model_name,
                           es.name AS eval_suite_name,
                           pr.name AS prompt_name,
                           pr.version AS prompt_version
                    FROM deployments d
                    LEFT JOIN models pm ON pm.id = d.primary_model_id
                    LEFT JOIN models cm ON cm.id = d.canary_model_id
                    LEFT JOIN models fm ON fm.id = d.fallback_model_id
                    LEFT JOIN eval_suites es ON es.id = d.eval_suite_id
                    LEFT JOIN prompts pr ON pr.id = d.prompt_id
                    ORDER BY d.updated_at DESC
                    """
                ).fetchall()
                self._send_json(200, {"deployments": [_row_to_dict(r) for r in rows]})
            finally:
                conn.close()

        def _handle_upsert_deployment(self, body: dict[str, Any]) -> None:
            alias = (body.get("alias") or "").strip()
            workflow = (body.get("workflow") or "").strip() or alias
            primary_model_id = (body.get("primary_model_id") or "").strip()
            if not alias or not primary_model_id:
                raise ValueError("'alias' and 'primary_model_id' are required")

            conn = app.conn()
            try:
                conn.execute(
                    """
                    INSERT INTO deployments (
                        alias, workflow, primary_model_id, canary_model_id, canary_pct,
                        fallback_model_id, eval_suite_id, min_pass_rate, prompt_id, guardrail_mode, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(alias) DO UPDATE SET
                        workflow = excluded.workflow,
                        primary_model_id = excluded.primary_model_id,
                        canary_model_id = excluded.canary_model_id,
                        canary_pct = excluded.canary_pct,
                        fallback_model_id = excluded.fallback_model_id,
                        eval_suite_id = excluded.eval_suite_id,
                        min_pass_rate = excluded.min_pass_rate,
                        prompt_id = excluded.prompt_id,
                        guardrail_mode = excluded.guardrail_mode,
                        updated_at = excluded.updated_at
                    """,
                    (
                        alias,
                        workflow,
                        primary_model_id,
                        (body.get("canary_model_id") or "").strip(),
                        max(0, min(100, int(body.get("canary_pct") or 0))),
                        (body.get("fallback_model_id") or "").strip(),
                        (body.get("eval_suite_id") or "").strip(),
                        float(body.get("min_pass_rate") or 90.0),
                        (body.get("prompt_id") or "").strip(),
                        (body.get("guardrail_mode") or "redact").strip(),
                        utc_now(),
                    ),
                )
                log_audit(conn, "deployment.saved", alias, {"primary": primary_model_id, "guardrail": body.get("guardrail_mode", "redact")})
                conn.commit()
                row = conn.execute("SELECT * FROM deployments WHERE alias = ?", (alias,)).fetchone()
                self._send_json(201, {"deployment": _row_to_dict(row)})
            finally:
                conn.close()

        def _handle_promote_deployment(self, alias: str, body: dict[str, Any]) -> None:
            candidate_id = (body.get("candidate_model_id") or "").strip()
            if not candidate_id:
                raise ValueError("'candidate_model_id' is required")

            conn = app.conn()
            try:
                dep = conn.execute("SELECT * FROM deployments WHERE alias = ?", (alias,)).fetchone()
                if not dep:
                    self._send_json(404, {"error": f"Deployment route '{alias}' not found"})
                    return

                gate_run = None
                if dep["eval_suite_id"] and not body.get("skip_eval_gate"):
                    gate_run = execute_eval_suite(conn, dep["eval_suite_id"], [candidate_id])
                    score = gate_run["summary"][candidate_id]["pass_rate"]
                    if score < float(dep["min_pass_rate"]):
                        log_audit(conn, "deployment.gate_blocked", alias, {"candidate": candidate_id, "score": score})
                        conn.commit()
                        dispatch_webhooks(conn, "eval_gate.failed", {"alias": alias, "candidate": candidate_id, "score": score})
                        self._send_json(
                            409,
                            {
                                "error": f"Promotion blocked by Eval Gate: {score}% < required {dep['min_pass_rate']}%",
                                "eval_run": gate_run,
                            },
                        )
                        return

                conn.execute(
                    """
                    UPDATE deployments
                    SET primary_model_id = ?, canary_model_id = '', canary_pct = 0, updated_at = ?
                    WHERE alias = ?
                    """,
                    (candidate_id, utc_now(), alias),
                )
                log_audit(conn, "deployment.promoted", alias, {"candidate": candidate_id})
                conn.commit()
                dispatch_webhooks(conn, "deployment.promoted", {"alias": alias, "candidate": candidate_id})
                updated = conn.execute("SELECT * FROM deployments WHERE alias = ?", (alias,)).fetchone()
                self._send_json(200, {"promoted": True, "deployment": _row_to_dict(updated), "eval_run": gate_run})
            finally:
                conn.close()

        def _handle_list_replays(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    """
                    SELECT rr.*, m.name AS candidate_model_name
                    FROM replay_runs rr
                    LEFT JOIN models m ON m.id = rr.candidate_model_id
                    ORDER BY rr.created_at DESC LIMIT 20
                    """
                ).fetchall()
                items = [{**_row_to_dict(r), "details": json.loads(r["details_json"] or "[]")} for r in rows]
                self._send_json(200, {"replays": items})
            finally:
                conn.close()

        def _handle_replay_deployment(self, alias: str, body: dict[str, Any]) -> None:
            candidate_id = (body.get("candidate_model_id") or "").strip()
            limit = int(body.get("limit") or 10)
            if not candidate_id:
                raise ValueError("'candidate_model_id' is required")
            conn = app.conn()
            try:
                replay = run_shadow_replay(conn, alias, candidate_id, limit=limit)
                log_audit(conn, "deployment.replayed", alias, {"candidate": candidate_id, "replayed": replay["total_replayed"]})
                conn.commit()
                self._send_json(201, {"replay": replay})
            finally:
                conn.close()

        # --- API Keys ---
        def _handle_list_keys(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    "SELECT id, name, key_prefix, workflow_scope, requests_count, last_used_at, active, created_at FROM api_keys ORDER BY created_at DESC"
                ).fetchall()
                self._send_json(
                    200,
                    {
                        "keys": [_row_to_dict(r) for r in rows],
                        "auth_required": os.environ.get("FORGEIQ_REQUIRE_AUTH", "0") == "1",
                    },
                )
            finally:
                conn.close()

        def _handle_create_key(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            if not name:
                raise ValueError("'name' is required")
            raw_key, prefix, hashed = generate_api_key()
            key_id = new_id("key")
            conn = app.conn()
            try:
                conn.execute(
                    """
                    INSERT INTO api_keys (id, name, key_prefix, key_hash, workflow_scope, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (key_id, name, prefix, hashed, (body.get("workflow_scope") or "*").strip(), utc_now()),
                )
                log_audit(conn, "api_key.created", key_id, {"name": name})
                conn.commit()
                self._send_json(
                    201,
                    {
                        "key": {
                            "id": key_id,
                            "name": name,
                            "key_prefix": prefix,
                            "workflow_scope": (body.get("workflow_scope") or "*").strip(),
                            "raw_key": raw_key,
                        }
                    },
                )
            finally:
                conn.close()

        def _authenticate_gateway(self, conn: sqlite3.Connection) -> str:
            auth_header = (self.headers.get("Authorization") or "").strip()
            require_auth = os.environ.get("FORGEIQ_REQUIRE_AUTH", "0") == "1"
            token = ""
            if auth_header.lower().startswith("bearer "):
                token = auth_header[7:].strip()

            if token.startswith("fk_live_"):
                row = conn.execute(
                    "SELECT * FROM api_keys WHERE key_hash = ? AND active = 1",
                    (hash_api_key(token),),
                ).fetchone()
                if not row:
                    raise PermissionError("Invalid or revoked ForgeIQ API key")
                conn.execute(
                    "UPDATE api_keys SET requests_count = requests_count + 1, last_used_at = ? WHERE id = ?",
                    (utc_now(), row["id"]),
                )
                conn.commit()
                return row["name"]

            if require_auth:
                raise PermissionError("Missing or invalid Bearer fk_live_... API key (FORGEIQ_REQUIRE_AUTH=1)")
            return ""

        def _handle_chat_completions(self, body: dict[str, Any]) -> None:
            requested_model = (body.get("model") or "").strip()
            messages = list(body.get("messages") or [])
            if not messages:
                raise ValueError("'messages' array is required")
            temperature = float(body.get("temperature", 0.2))
            max_tokens = int(body.get("max_tokens", 512))
            stream = bool(body.get("stream", False))

            conn = app.conn()
            try:
                api_key_name = self._authenticate_gateway(conn)
                workflow = body.get("workflow") or self.headers.get("X-ForgeIQ-Workflow") or ""
                route_alias = ""
                fallback_model_id = ""
                guardrail_mode = "redact"
                linked_prompt_id = ""

                dep = conn.execute("SELECT * FROM deployments WHERE alias = ?", (requested_model,)).fetchone()
                if dep:
                    route_alias = dep["alias"]
                    if not workflow:
                        workflow = dep["workflow"]
                    fallback_model_id = dep["fallback_model_id"] or ""
                    guardrail_mode = dep["guardrail_mode"] or "redact"
                    linked_prompt_id = dep["prompt_id"] or ""
                    if dep["canary_model_id"] and int(dep["canary_pct"]) > 0 and random.randint(1, 100) <= int(dep["canary_pct"]):
                        target_model_id = dep["canary_model_id"]
                    else:
                        target_model_id = dep["primary_model_id"]
                else:
                    target_model_id = requested_model

                if not workflow:
                    workflow = "general"

                # Inject linked active prompt if client didn't pass a system message
                has_system = any(m.get("role") == "system" for m in messages)
                if not has_system:
                    prm = None
                    if linked_prompt_id:
                        prm = conn.execute("SELECT * FROM prompts WHERE id = ?", (linked_prompt_id,)).fetchone()
                    if not prm:
                        prm = conn.execute(
                            "SELECT * FROM prompts WHERE workflow = ? AND is_active = 1 LIMIT 1",
                            (workflow,),
                        ).fetchone()
                    if prm:
                        messages.insert(0, {"role": "system", "content": prm["system_prompt"]})
                        temperature = float(prm["temperature"])
                        max_tokens = int(prm["max_tokens"])

                # Apply input guardrails (PII / secrets)
                all_flags: list[dict[str, Any]] = []
                sanitized_messages = []
                for msg in messages:
                    txt, flags, blocked = apply_guardrails(conn, msg.get("content", ""), mode=guardrail_mode)
                    all_flags.extend(flags)
                    if blocked:
                        dispatch_webhooks(conn, "guardrail.blocked", {"workflow": workflow, "flags": flags})
                        raise ValueError(f"Request blocked by guardrail policy: {flags[0]['rule']}")
                    sanitized_messages.append({**msg, "content": txt})

                if target_model_id:
                    model_row = conn.execute("SELECT * FROM models WHERE id = ?", (target_model_id,)).fetchone()
                else:
                    model_row = conn.execute("SELECT * FROM models ORDER BY created_at ASC LIMIT 1").fetchone()
                if not model_row:
                    raise ValueError(f"Model or deployment route '{requested_model or 'default'}' not found")

                model_dict = dict(model_row)
                fallback_used = 0
                try:
                    res = run_chat_completion(model_dict, sanitized_messages, temperature=temperature, max_tokens=max_tokens, conn=conn)
                except RuntimeError:
                    if not fallback_model_id:
                        raise
                    fb_row = conn.execute("SELECT * FROM models WHERE id = ?", (fallback_model_id,)).fetchone()
                    if not fb_row:
                        raise
                    model_dict = dict(fb_row)
                    fallback_used = 1
                    res = run_chat_completion(model_dict, sanitized_messages, temperature=temperature, max_tokens=max_tokens, conn=conn)

                # Apply output guardrails
                clean_out, out_flags, _ = apply_guardrails(conn, res["content"], mode=guardrail_mode)
                all_flags.extend(out_flags)

                sys_prompt = "\n".join(m.get("content", "") for m in sanitized_messages if m.get("role") == "system")
                user_prompt = "\n".join(m.get("content", "") for m in sanitized_messages if m.get("role") == "user")
                trace_id = new_id("tr")
                created_at = utc_now()

                conn.execute(
                    """
                    INSERT INTO traces (
                        id, workflow, model_id, route_alias, fallback_used, api_key_name, guardrail_flags_json,
                        system_prompt, user_prompt, assistant_output,
                        latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd,
                        rented_equiv_cost_usd, status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?)
                    """,
                    (
                        trace_id,
                        workflow,
                        model_dict["id"],
                        route_alias,
                        fallback_used,
                        api_key_name,
                        json.dumps(all_flags),
                        sys_prompt,
                        user_prompt,
                        clean_out,
                        res["latency_ms"],
                        res["prompt_tokens"],
                        res["completion_tokens"],
                        res["estimated_cost_usd"],
                        res["rented_equiv_cost_usd"],
                        created_at,
                    ),
                )
                conn.commit()

                completion_id = f"chatcmpl-{trace_id}"
                if stream:
                    self.send_response(200)
                    self._send_cors_headers()
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    for chunk in iter_sse_chunks(completion_id, model_dict["id"], clean_out):
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    self.close_connection = True
                    return

                self._send_json(
                    200,
                    {
                        "id": completion_id,
                        "object": "chat.completion",
                        "model": model_dict["id"],
                        "choices": [
                            {
                                "index": 0,
                                "message": {"role": "assistant", "content": clean_out},
                                "finish_reason": "stop",
                            }
                        ],
                        "usage": {
                            "prompt_tokens": res["prompt_tokens"],
                            "completion_tokens": res["completion_tokens"],
                            "total_tokens": res["prompt_tokens"] + res["completion_tokens"],
                        },
                        "forgeiq": {
                            "trace_id": trace_id,
                            "workflow": workflow,
                            "route_alias": route_alias,
                            "routed_model_id": model_dict["id"],
                            "fallback_used": bool(fallback_used),
                            "guardrail_flags": all_flags,
                            "latency_ms": res["latency_ms"],
                            "estimated_cost_usd": res["estimated_cost_usd"],
                            "rented_equiv_cost_usd": res["rented_equiv_cost_usd"],
                        },
                    },
                )
            finally:
                conn.close()

        # --- Traces & Arena ---
        def _handle_list_traces(self, query: dict[str, list[str]]) -> None:
            status_filter = (query.get("status") or [""])[0]
            workflow_filter = (query.get("workflow") or [""])[0]
            search = (query.get("q") or [""])[0].strip().lower()
            clauses = []
            params: list[Any] = []
            if status_filter and status_filter != "all":
                clauses.append("t.status = ?")
                params.append(status_filter)
            if workflow_filter and workflow_filter != "all":
                clauses.append("t.workflow = ?")
                params.append(workflow_filter)
            if search:
                clauses.append("(LOWER(t.user_prompt) LIKE ? OR LOWER(t.assistant_output) LIKE ? OR LOWER(t.id) LIKE ?)")
                like = f"%{search}%"
                params.extend([like, like, like])

            where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
            sql = f"""
                SELECT t.*, m.name AS model_name, m.tier AS model_tier
                FROM traces t
                JOIN models m ON m.id = t.model_id
                {where_sql}
                ORDER BY t.created_at DESC
                LIMIT 200
            """
            conn = app.conn()
            try:
                rows = conn.execute(sql, params).fetchall()
                items = [{**_row_to_dict(r), "guardrail_flags": json.loads(r["guardrail_flags_json"] or "[]")} for r in rows]
                self._send_json(200, {"traces": items})
            finally:
                conn.close()

        def _handle_import_traces(self, body: dict[str, Any]) -> None:
            raw_jsonl = (body.get("jsonl") or "").strip()
            default_workflow = (body.get("workflow") or "imported").strip()
            default_model_id = (body.get("model_id") or "").strip()

            records: list[dict[str, Any]] = []
            if isinstance(body.get("records"), list):
                records = body["records"]
            elif raw_jsonl:
                if raw_jsonl.startswith("["):
                    records = json.loads(raw_jsonl)
                else:
                    for line in raw_jsonl.splitlines():
                        if line.strip():
                            records.append(json.loads(line))
            if not records:
                raise ValueError("Provide 'jsonl' lines or 'records' array")

            conn = app.conn()
            try:
                if not default_model_id:
                    first_m = conn.execute("SELECT id FROM models ORDER BY created_at ASC LIMIT 1").fetchone()
                    if not first_m:
                        raise ValueError("Register at least one model before importing traces")
                    default_model_id = first_m["id"]

                inserted = 0
                for rec in records:
                    user_prompt = str(rec.get("user_prompt") or rec.get("input") or rec.get("prompt") or "").strip()
                    output = str(rec.get("assistant_output") or rec.get("output") or rec.get("response") or "").strip()
                    if not user_prompt or not output:
                        continue
                    wf = str(rec.get("workflow") or default_workflow)
                    mid = str(rec.get("model_id") or default_model_id)
                    status = str(rec.get("status") or ("corrected" if rec.get("expert_correction") else "unreviewed"))
                    if status not in ("unreviewed", "passed", "failed", "corrected"):
                        status = "unreviewed"
                    conn.execute(
                        """
                        INSERT INTO traces (
                            id, workflow, model_id, system_prompt, user_prompt, assistant_output,
                            latency_ms, status, expert_correction, expert_notes, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            new_id("tr"),
                            wf,
                            mid,
                            str(rec.get("system_prompt") or ""),
                            user_prompt,
                            output,
                            int(rec.get("latency_ms") or 0),
                            status,
                            str(rec.get("expert_correction") or ""),
                            str(rec.get("expert_notes") or ""),
                            utc_now(),
                        ),
                    )
                    inserted += 1
                log_audit(conn, "traces.imported", default_workflow, {"count": inserted})
                conn.commit()
                self._send_json(201, {"imported": inserted})
            finally:
                conn.close()

        def _handle_review_trace(self, trace_id: str, body: dict[str, Any]) -> None:
            status = body.get("status")
            if status not in ("passed", "failed", "corrected", "unreviewed"):
                raise ValueError("Invalid trace status")
            failure_category = body.get("failure_category", "")
            expert_correction = body.get("expert_correction", "")
            expert_notes = body.get("expert_notes", "")
            promote_suite_id = (body.get("promote_to_suite_id") or "").strip()

            conn = app.conn()
            try:
                trace = conn.execute("SELECT * FROM traces WHERE id = ?", (trace_id,)).fetchone()
                if not trace:
                    self._send_json(404, {"error": "Trace not found"})
                    return

                promoted_case_id = trace["promoted_to_eval_id"] or ""
                if promote_suite_id and not promoted_case_id:
                    suite = conn.execute("SELECT * FROM eval_suites WHERE id = ?", (promote_suite_id,)).fetchone()
                    if not suite:
                        raise ValueError(f"Suite '{promote_suite_id}' not found")
                    promoted_case_id = new_id("case")
                    expected = expert_correction.strip() or trace["assistant_output"].strip()
                    assertions: list[dict[str, Any]] = body.get("assertions") or []
                    if not assertions:
                        try:
                            parsed = json.loads(expected)
                            assertions.append({"type": "json_valid", "strict": True})
                            if isinstance(parsed, dict) and parsed:
                                assertions.append({"type": "json_keys", "keys": list(parsed.keys())[:5]})
                                first_key = next(iter(parsed.keys()))
                                if isinstance(parsed[first_key], (str, bool, int, float)):
                                    assertions.append({"type": "exact_field", "key": first_key, "value": parsed[first_key]})
                        except json.JSONDecodeError:
                            snippet = expected[:40].strip()
                            if snippet:
                                assertions.append({"type": "must_contain", "text": snippet})

                    conn.execute(
                        """
                        INSERT INTO eval_cases (
                            id, suite_id, title, system_prompt, user_prompt,
                            reference_output, assertions_json, source_trace_id, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            promoted_case_id,
                            promote_suite_id,
                            body.get("eval_title") or f"Captured failure from {trace['workflow']} ({trace_id})",
                            trace["system_prompt"],
                            trace["user_prompt"],
                            expected,
                            json.dumps(assertions),
                            trace_id,
                            utc_now(),
                        ),
                    )

                conn.execute(
                    """
                    UPDATE traces
                    SET status = ?, failure_category = ?, expert_correction = ?,
                        expert_notes = ?, promoted_to_eval_id = ?
                    WHERE id = ?
                    """,
                    (status, failure_category, expert_correction, expert_notes, promoted_case_id, trace_id),
                )
                log_audit(conn, "trace.reviewed", trace_id, {"status": status, "promoted_case_id": promoted_case_id})
                conn.commit()
                updated = conn.execute(
                    "SELECT t.*, m.name AS model_name, m.tier AS model_tier FROM traces t JOIN models m ON m.id = t.model_id WHERE t.id = ?",
                    (trace_id,),
                ).fetchone()
                self._send_json(200, {"trace": _row_to_dict(updated), "promoted_case_id": promoted_case_id})
            finally:
                conn.close()

        def _handle_list_arena(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    """
                    SELECT am.*, ma.name AS model_a_name, mb.name AS model_b_name
                    FROM arena_matches am
                    LEFT JOIN models ma ON ma.id = am.model_a_id
                    LEFT JOIN models mb ON mb.id = am.model_b_id
                    ORDER BY am.created_at DESC LIMIT 30
                    """
                ).fetchall()
                models = [_row_to_dict(r) for r in conn.execute("SELECT id, name, tier, elo_rating FROM models ORDER BY elo_rating DESC").fetchall()]
                self._send_json(200, {"matches": [_row_to_dict(r) for r in rows], "leaderboard": models})
            finally:
                conn.close()

        def _handle_arena_match(self, body: dict[str, Any]) -> None:
            model_a_id = (body.get("model_a_id") or "").strip()
            model_b_id = (body.get("model_b_id") or "").strip()
            workflow = (body.get("workflow") or "general").strip()
            system_prompt = (body.get("system_prompt") or "").strip()
            user_prompt = (body.get("user_prompt") or "").strip()
            if not model_a_id or not model_b_id or not user_prompt:
                raise ValueError("'model_a_id', 'model_b_id', and 'user_prompt' are required")

            conn = app.conn()
            try:
                ma = conn.execute("SELECT * FROM models WHERE id = ?", (model_a_id,)).fetchone()
                mb = conn.execute("SELECT * FROM models WHERE id = ?", (model_b_id,)).fetchone()
                if not ma or not mb:
                    raise ValueError("Invalid model IDs")
                msgs = [{"role": "system", "content": system_prompt}] if system_prompt else []
                msgs.append({"role": "user", "content": user_prompt})
                res_a = run_chat_completion(dict(ma), msgs, conn=conn)
                res_b = run_chat_completion(dict(mb), msgs, conn=conn)
                self._send_json(
                    200,
                    {
                        "workflow": workflow,
                        "prompt_text": user_prompt,
                        "model_a_id": model_a_id,
                        "model_b_id": model_b_id,
                        "output_a": res_a["content"],
                        "output_b": res_b["content"],
                        "latency_a": res_a["latency_ms"],
                        "latency_b": res_b["latency_ms"],
                    },
                )
            finally:
                conn.close()

        def _handle_arena_vote(self, body: dict[str, Any]) -> None:
            winner = body.get("winner")
            if winner not in ("a", "b", "tie", "both_bad"):
                raise ValueError("'winner' must be a|b|tie|both_bad")
            model_a_id = body["model_a_id"]
            model_b_id = body["model_b_id"]
            conn = app.conn()
            try:
                ma = conn.execute("SELECT elo_rating FROM models WHERE id = ?", (model_a_id,)).fetchone()
                mb = conn.execute("SELECT elo_rating FROM models WHERE id = ?", (model_b_id,)).fetchone()
                if not ma or not mb:
                    raise ValueError("Invalid model IDs")

                ra, rb = float(ma["elo_rating"]), float(mb["elo_rating"])
                ea = 1.0 / (1.0 + 10.0 ** ((rb - ra) / 400.0))
                eb = 1.0 - ea
                if winner == "a":
                    sa, sb = 1.0, 0.0
                elif winner == "b":
                    sa, sb = 0.0, 1.0
                else:
                    sa, sb = 0.5, 0.5

                k = 32.0
                new_ra = round(ra + k * (sa - ea), 1)
                new_rb = round(rb + k * (sb - eb), 1)
                conn.execute("UPDATE models SET elo_rating = ? WHERE id = ?", (new_ra, model_a_id))
                conn.execute("UPDATE models SET elo_rating = ? WHERE id = ?", (new_rb, model_b_id))

                mid = new_id("arn")
                conn.execute(
                    """
                    INSERT INTO arena_matches (
                        id, workflow, prompt_text, model_a_id, model_b_id, output_a, output_b, winner, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        mid,
                        body.get("workflow", "general"),
                        body.get("prompt_text", ""),
                        model_a_id,
                        model_b_id,
                        body.get("output_a", ""),
                        body.get("output_b", ""),
                        winner,
                        utc_now(),
                    ),
                )

                # Optionally convert clear A/B win into a corrected trace for DPO training!
                if body.get("save_as_dpo") and winner in ("a", "b"):
                    chosen = body["output_a"] if winner == "a" else body["output_b"]
                    rejected = body["output_b"] if winner == "a" else body["output_a"]
                    loser_id = model_b_id if winner == "a" else model_a_id
                    conn.execute(
                        """
                        INSERT INTO traces (
                            id, workflow, model_id, user_prompt, assistant_output,
                            status, failure_category, expert_correction, expert_notes, created_at
                        ) VALUES (?, ?, ?, ?, ?, 'corrected', 'arena_preference', ?, 'Captured from Blind A/B Arena vote', ?)
                        """,
                        (new_id("tr"), body.get("workflow", "general"), loser_id, body.get("prompt_text", ""), rejected, chosen, utc_now()),
                    )

                conn.commit()
                self._send_json(201, {"match_id": mid, "elo": {model_a_id: new_ra, model_b_id: new_rb}})
            finally:
                conn.close()

        # --- Evals ---
        def _handle_list_suites(self) -> None:
            conn = app.conn()
            try:
                suites = [_row_to_dict(r) for r in conn.execute("SELECT * FROM eval_suites ORDER BY created_at DESC").fetchall()]
                for s in suites:
                    cases = conn.execute("SELECT * FROM eval_cases WHERE suite_id = ? ORDER BY created_at ASC", (s["id"],)).fetchall()
                    s["cases"] = [
                        {**_row_to_dict(c), "assertions": json.loads(c["assertions_json"] or "[]")}
                        for c in cases
                    ]
                    runs = conn.execute("SELECT * FROM eval_runs WHERE suite_id = ? ORDER BY created_at DESC LIMIT 8", (s["id"],)).fetchall()
                    s["recent_runs"] = [
                        {"id": r["id"], "summary": json.loads(r["summary_json"]), "created_at": r["created_at"]}
                        for r in runs
                    ]
                self._send_json(200, {"suites": suites})
            finally:
                conn.close()

        def _handle_create_suite(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            workflow = (body.get("workflow") or "general").strip()
            if not name:
                raise ValueError("Suite 'name' is required")
            suite_id = new_id("suite")
            conn = app.conn()
            try:
                conn.execute(
                    "INSERT INTO eval_suites (id, name, workflow, description, created_at) VALUES (?, ?, ?, ?, ?)",
                    (suite_id, name, workflow, body.get("description", ""), utc_now()),
                )
                conn.commit()
                row = conn.execute("SELECT * FROM eval_suites WHERE id = ?", (suite_id,)).fetchone()
                self._send_json(201, {"suite": {**_row_to_dict(row), "cases": [], "recent_runs": []}})
            finally:
                conn.close()

        def _handle_add_case(self, suite_id: str, body: dict[str, Any]) -> None:
            title = (body.get("title") or "").strip()
            user_prompt = (body.get("user_prompt") or "").strip()
            if not title or not user_prompt:
                raise ValueError("'title' and 'user_prompt' are required")
            case_id = new_id("case")
            assertions = body.get("assertions") or []
            conn = app.conn()
            try:
                suite = conn.execute("SELECT id FROM eval_suites WHERE id = ?", (suite_id,)).fetchone()
                if not suite:
                    self._send_json(404, {"error": "Eval suite not found"})
                    return
                conn.execute(
                    """
                    INSERT INTO eval_cases (
                        id, suite_id, title, system_prompt, user_prompt,
                        reference_output, assertions_json, source_trace_id, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        case_id,
                        suite_id,
                        title,
                        body.get("system_prompt", ""),
                        user_prompt,
                        body.get("reference_output", ""),
                        json.dumps(assertions),
                        body.get("source_trace_id", ""),
                        utc_now(),
                    ),
                )
                conn.commit()
                row = conn.execute("SELECT * FROM eval_cases WHERE id = ?", (case_id,)).fetchone()
                self._send_json(201, {"case": {**_row_to_dict(row), "assertions": assertions}})
            finally:
                conn.close()

        def _handle_run_suite(self, suite_id: str, body: dict[str, Any]) -> None:
            model_ids = body.get("model_ids") or []
            conn = app.conn()
            try:
                if not model_ids:
                    model_ids = [r["id"] for r in conn.execute("SELECT id FROM models WHERE status IN ('active', 'candidate')").fetchall()]
                run_payload = execute_eval_suite(conn, suite_id, model_ids)
                self._send_json(200, run_payload)
            finally:
                conn.close()

        def _handle_get_run(self, run_id: str) -> None:
            conn = app.conn()
            try:
                run = conn.execute("SELECT * FROM eval_runs WHERE id = ?", (run_id,)).fetchone()
                if not run:
                    self._send_json(404, {"error": "Eval run not found"})
                    return
                rows = conn.execute(
                    """
                    SELECT er.*, ec.title AS case_title, ec.user_prompt, m.name AS model_name
                    FROM eval_results er
                    JOIN eval_cases ec ON ec.id = er.case_id
                    JOIN models m ON m.id = er.model_id
                    WHERE er.run_id = ?
                    """,
                    (run_id,),
                ).fetchall()
                results = [
                    {**_row_to_dict(r), "assertion_details": json.loads(r["assertion_details_json"] or "[]")}
                    for r in rows
                ]
                self._send_json(
                    200,
                    {
                        "id": run["id"],
                        "suite_id": run["suite_id"],
                        "summary": json.loads(run["summary_json"]),
                        "created_at": run["created_at"],
                        "results": results,
                    },
                )
            finally:
                conn.close()

        # --- Datasets & Training ---
        def _handle_list_datasets(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    "SELECT id, name, workflow, sft_count, dpo_count, eval_holdout_count, quality_json, created_at, sft_jsonl, dpo_jsonl FROM datasets ORDER BY created_at DESC"
                ).fetchall()
                items = []
                for r in rows:
                    d = _row_to_dict(r)
                    d["quality"] = json.loads(d.pop("quality_json") or "{}")
                    d["sft_preview"] = [json.loads(line) for line in d["sft_jsonl"].splitlines()[:5] if line.strip()]
                    d["dpo_preview"] = [json.loads(line) for line in d["dpo_jsonl"].splitlines()[:5] if line.strip()]
                    del d["sft_jsonl"]
                    del d["dpo_jsonl"]
                    items.append(d)
                self._send_json(200, {"datasets": items})
            finally:
                conn.close()

        def _handle_get_dataset(self, ds_id: str) -> None:
            conn = app.conn()
            try:
                row = conn.execute("SELECT * FROM datasets WHERE id = ?", (ds_id,)).fetchone()
                if not row:
                    self._send_json(404, {"error": "Dataset not found"})
                    return
                d = _row_to_dict(row)
                d["quality"] = json.loads(d.pop("quality_json") or "{}")
                d["sft_records"] = [json.loads(line) for line in d["sft_jsonl"].splitlines()[:50] if line.strip()]
                d["dpo_records"] = [json.loads(line) for line in d["dpo_jsonl"].splitlines()[:50] if line.strip()]
                del d["sft_jsonl"]
                del d["dpo_jsonl"]
                self._send_json(200, {"dataset": d})
            finally:
                conn.close()

        def _handle_compile_dataset(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip() or f"Dataset {utc_now()[:10]}"
            workflow = (body.get("workflow") or "all").strip()
            exclude_eval = bool(body.get("exclude_eval_prompts", True))
            conn = app.conn()
            try:
                result = compile_dataset(conn, name=name, workflow=workflow, exclude_eval_prompts=exclude_eval)
                log_audit(conn, "dataset.compiled", result["id"], {"sft": result["sft_count"], "dpo": result["dpo_count"]})
                conn.commit()
                self._send_json(201, {"dataset": result})
            finally:
                conn.close()

        def _handle_synthesize_dataset(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip() or f"Synthetic Edge Cases {utc_now()[:10]}"
            workflow = (body.get("workflow") or "all").strip()
            teacher_id = (body.get("teacher_model_id") or "").strip()
            count = int(body.get("count") or 8)
            if not teacher_id:
                raise ValueError("'teacher_model_id' is required")
            conn = app.conn()
            try:
                result = synthesize_training_dataset(conn, name=name, workflow=workflow, teacher_model_id=teacher_id, count=count)
                log_audit(conn, "dataset.synthesized", result["id"], {"sft": result["sft_count"], "teacher": teacher_id})
                conn.commit()
                self._send_json(201, {"dataset": result})
            finally:
                conn.close()

        def _handle_download_dataset(self, ds_id: str, fmt: str) -> None:
            conn = app.conn()
            try:
                row = conn.execute("SELECT * FROM datasets WHERE id = ?", (ds_id,)).fetchone()
                if not row:
                    self._send_json(404, {"error": "Dataset not found"})
                    return
                content = row["dpo_jsonl"] if fmt == "dpo" else row["sft_jsonl"]
                filename = f"{row['id']}_{fmt}.jsonl"
                self._send_text(200, content + ("\n" if content else ""), "application/x-ndjson; charset=utf-8", filename=filename)
            finally:
                conn.close()

        def _handle_list_jobs(self) -> None:
            conn = app.conn()
            try:
                rows = conn.execute(
                    """
                    SELECT tj.*, m.name AS model_name, d.name AS dataset_name
                    FROM training_jobs tj
                    JOIN models m ON m.id = tj.model_id
                    LEFT JOIN datasets d ON d.id = tj.dataset_id
                    ORDER BY tj.created_at DESC
                    """
                ).fetchall()
                self._send_json(200, {"jobs": [_row_to_dict(r) for r in rows]})
            finally:
                conn.close()

        def _handle_export_finetune(self, body: dict[str, Any]) -> None:
            base_model = (body.get("base_model") or "Qwen/Qwen2.5-3B-Instruct").strip()
            dataset_id = (body.get("dataset_id") or "").strip()
            lora_rank = int(body.get("lora_rank", 16))
            epochs = int(body.get("epochs", 3))

            conn = app.conn()
            try:
                sft_jsonl = ""
                dataset_name = "custom-workflow-dataset"
                if dataset_id:
                    ds = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
                    if ds:
                        sft_jsonl = ds["sft_jsonl"]
                        dataset_name = ds["name"]
                script = build_lora_script(base_model, dataset_name, lora_rank=lora_rank, epochs=epochs)
                notebook = build_colab_notebook(base_model, dataset_name, sft_jsonl, lora_rank=lora_rank, epochs=epochs)
                self._send_json(
                    200,
                    {
                        "base_model": base_model,
                        "dataset_name": dataset_name,
                        "train_script": script,
                        "notebook_json": json.dumps(notebook, indent=2),
                    },
                )
            finally:
                conn.close()

        def _handle_train_adapter(self, body: dict[str, Any]) -> None:
            name = (body.get("name") or "").strip()
            base_model = (body.get("base_model") or "").strip()
            dataset_id = (body.get("dataset_id") or "").strip()
            if not name or not base_model or not dataset_id:
                raise ValueError("'name', 'base_model', and 'dataset_id' are required")

            conn = app.conn()
            try:
                result = train_owned_adapter(
                    conn=conn,
                    name=name,
                    base_model=base_model,
                    dataset_id=dataset_id,
                    parent_model_id=(body.get("parent_model_id") or "").strip(),
                    lora_rank=int(body.get("lora_rank", 16)),
                    epochs=int(body.get("epochs", 3)),
                    provider_type=body.get("provider_type", "simulator"),
                    endpoint_url=body.get("endpoint_url", ""),
                    api_key_env=body.get("api_key_env", ""),
                )
                suite_id = (body.get("suite_id") or "").strip()
                eval_run = None
                if suite_id:
                    compare_ids = [result["model"]["id"]]
                    if body.get("parent_model_id"):
                        compare_ids.insert(0, body["parent_model_id"])
                    eval_run = execute_eval_suite(conn, suite_id, compare_ids)
                log_audit(conn, "training.completed", result["model"]["id"], {"dataset": dataset_id, "loss": result["job"]["final_loss"]})
                conn.commit()
                dispatch_webhooks(conn, "training.completed", {"model": result["model"]["name"], "loss": result["job"]["final_loss"]})
                self._send_json(201, {**result, "eval_run": eval_run})
            finally:
                conn.close()

        def _handle_deploy_ollama(self, body: dict[str, Any]) -> None:
            model_id = (body.get("model_id") or "").strip()
            ollama_url = (body.get("ollama_url") or "http://127.0.0.1:11434").strip()
            ollama_name = (body.get("ollama_name") or "").strip()
            if not model_id or not ollama_name:
                raise ValueError("'model_id' and 'ollama_name' are required")
            conn = app.conn()
            try:
                ad = conn.execute("SELECT modelfile_text FROM model_adapters WHERE model_id = ?", (model_id,)).fetchone()
                if not ad or not ad["modelfile_text"]:
                    raise ValueError("Model does not have a generated Ollama Modelfile yet")
                result = deploy_ollama_modelfile(ollama_url, ollama_name, ad["modelfile_text"])
                if result.get("ok"):
                    conn.execute(
                        "UPDATE models SET provider_type = 'openai_compat', endpoint_url = ?, base_model = ? WHERE id = ?",
                        (ollama_url.rstrip("/") + "/v1", ollama_name, model_id),
                    )
                    conn.commit()
                self._send_json(200 if result.get("ok") else 502, result)
            finally:
                conn.close()

        def _handle_carry_forward(self, body: dict[str, Any]) -> None:
            new_name = (body.get("name") or "").strip()
            new_base_model = (body.get("base_model") or "").strip()
            parent_model_id = (body.get("parent_model_id") or "").strip()
            suite_id = (body.get("suite_id") or "").strip()
            if not new_name or not new_base_model:
                raise ValueError("'name' and 'base_model' are required")

            model_id = new_id("mdl")
            now = utc_now()
            conn = app.conn()
            try:
                conn.execute(
                    """
                    INSERT INTO models (
                        id, name, base_model, provider_type, endpoint_url, api_key_env,
                        tier, status, cost_per_1m_input, cost_per_1m_output, avg_latency_ms,
                        adapter_version, parent_model_id, notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 'owned_lora', 'candidate', ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        model_id,
                        new_name,
                        new_base_model,
                        body.get("provider_type", "simulator"),
                        body.get("endpoint_url", ""),
                        body.get("api_key_env", ""),
                        float(body.get("cost_per_1m_input", 0.06)),
                        float(body.get("cost_per_1m_output", 0.12)),
                        int(body.get("avg_latency_ms", 190)),
                        body.get("adapter_version", "carried-v1"),
                        parent_model_id,
                        body.get("notes", f"Intelligence carried forward onto {new_base_model}"),
                        now,
                    ),
                )
                if parent_model_id:
                    parent_adapter = conn.execute(
                        "SELECT * FROM model_adapters WHERE model_id = ?",
                        (parent_model_id,),
                    ).fetchone()
                    if parent_adapter:
                        conn.execute(
                            """
                            INSERT INTO model_adapters (
                                model_id, dataset_id, learned_examples_json, learned_rules_json, modelfile_text, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                model_id,
                                parent_adapter["dataset_id"],
                                parent_adapter["learned_examples_json"],
                                parent_adapter["learned_rules_json"],
                                parent_adapter["modelfile_text"],
                                now,
                            ),
                        )
                log_audit(conn, "model.carried_forward", model_id, {"parent": parent_model_id, "new_base": new_base_model})
                conn.commit()
                model_row = _row_to_dict(conn.execute("SELECT * FROM models WHERE id = ?", (model_id,)).fetchone())
                eval_run = None
                if suite_id:
                    compare_ids = [model_id]
                    if parent_model_id:
                        compare_ids.insert(0, parent_model_id)
                    eval_run = execute_eval_suite(conn, suite_id, compare_ids)
                self._send_json(201, {"model": model_row, "eval_run": eval_run})
            finally:
                conn.close()

        def _serve_static_or_404(self, path: str) -> None:
            if not FRONTEND_DIST.exists():
                self._send_json(
                    404,
                    {"error": "Frontend build not found yet. Run the Vite frontend or build frontend/dist."},
                )
                return
            rel = path.lstrip("/") or "index.html"
            candidate = (FRONTEND_DIST / rel).resolve()
            if not str(candidate).startswith(str(FRONTEND_DIST.resolve())) or not candidate.is_file():
                candidate = FRONTEND_DIST / "index.html"
            if not candidate.is_file():
                self._send_json(404, {"error": "Not found"})
                return
            ctype, _ = mimetypes.guess_type(str(candidate))
            data = candidate.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return Handler


def run_server(host: str = "127.0.0.1", port: int = 8000, db_path: str | Path | None = None) -> None:
    app = ForgeIQApp(db_path=db_path, seed=True)
    server = ThreadingHTTPServer((host, port), create_handler(app))
    print(f"ForgeIQ server listening on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    host = os.environ.get("FORGEIQ_HOST", "127.0.0.1")
    port = int(os.environ.get("FORGEIQ_PORT", "8000"))
    run_server(host=host, port=port)
