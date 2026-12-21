"""Deterministic + optional LLM-as-a-Judge workflow eval runner."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from db import new_id, utc_now
from providers import run_chat_completion


def _parse_json_output(output_text: str, strict: bool = True) -> tuple[Any | None, str | None]:
    candidate = output_text.strip()
    if not strict and candidate.startswith("```"):
        candidate = re.sub(r"^```(?:json)?\s*", "", candidate)
        candidate = re.sub(r"\s*```$", "", candidate)
    try:
        return json.loads(candidate), None
    except json.JSONDecodeError as exc:
        return None, f"Invalid JSON: {exc.msg}"


def _run_llm_judge(
    conn: sqlite3.Connection,
    judge_model_id: str,
    rubric: str,
    user_prompt: str,
    output_text: str,
) -> tuple[bool, str]:
    judge_row = conn.execute("SELECT * FROM models WHERE id = ?", (judge_model_id,)).fetchone()
    if not judge_row:
        return False, f"Judge model '{judge_model_id}' not found"
    judge_sys = (
        "You are a strict QA judge. Return JSON only: {\"pass\": true|false, \"reason\": \"short explanation\"}."
    )
    judge_user = (
        f"Rubric: {rubric}\n\nUser Input: {user_prompt}\n\nModel Output: {output_text}\n\nDoes output satisfy the rubric?"
    )
    res = run_chat_completion(
        dict(judge_row),
        [{"role": "system", "content": judge_sys}, {"role": "user", "content": judge_user}],
        conn=conn,
    )
    parsed, _ = _parse_json_output(res["content"], strict=False)
    if isinstance(parsed, dict) and "pass" in parsed:
        ok = bool(parsed["pass"])
        return ok, str(parsed.get("reason") or ("Judge passed" if ok else "Judge failed"))
    # Fallback heuristic if simulator judge returned structured answer
    ok = '"status": "ok"' in res["content"].lower() or "verified" in res["content"].lower()
    return ok, f"Judge response: {res['content'][:120]}"


def evaluate_assertions(
    output_text: str,
    assertions: list[dict[str, Any]],
    conn: sqlite3.Connection | None = None,
    user_prompt: str = "",
) -> tuple[bool, float, list[dict[str, Any]]]:
    """Evaluate all configured deterministic and optional LLM-judge assertions."""
    if not assertions:
        ok = bool(output_text.strip())
        return ok, 1.0 if ok else 0.0, [{"type": "non_empty", "passed": ok, "detail": "Non-empty check"}]

    details: list[dict[str, Any]] = []
    passed_count = 0

    for rule in assertions:
        rtype = rule.get("type", "")
        ok = False
        detail = ""

        if rtype == "json_valid":
            strict = bool(rule.get("strict", True))
            parsed, err = _parse_json_output(output_text, strict=strict)
            ok = parsed is not None
            detail = "Valid JSON" if ok else (err or "Invalid JSON")

        elif rtype == "json_keys":
            parsed, err = _parse_json_output(output_text, strict=False)
            required_keys = rule.get("keys") or []
            if not isinstance(parsed, dict):
                ok = False
                detail = err or "Expected JSON object"
            else:
                missing = [k for k in required_keys if k not in parsed]
                ok = len(missing) == 0
                detail = "All required keys present" if ok else f"Missing keys: {', '.join(missing)}"

        elif rtype == "json_schema":
            # Lightweight field-type verification: {"type": "json_schema", "types": {"total_usd": "number", "risk_flag": "boolean"}}
            parsed, err = _parse_json_output(output_text, strict=False)
            expected_types = rule.get("types") or {}
            if not isinstance(parsed, dict):
                ok = False
                detail = err or "Expected JSON object"
            else:
                mismatches = []
                for k, tname in expected_types.items():
                    if k not in parsed:
                        mismatches.append(f"missing {k}")
                        continue
                    v = parsed[k]
                    valid_type = (
                        (tname == "string" and isinstance(v, str))
                        or (tname == "number" and isinstance(v, (int, float)) and not isinstance(v, bool))
                        or (tname == "boolean" and isinstance(v, bool))
                        or (tname == "array" and isinstance(v, list))
                        or (tname == "object" and isinstance(v, dict))
                    )
                    if not valid_type:
                        mismatches.append(f"{k} expected {tname}")
                ok = len(mismatches) == 0
                detail = "Schema types matched" if ok else "; ".join(mismatches)

        elif rtype == "exact_field":
            parsed, err = _parse_json_output(output_text, strict=False)
            key = rule.get("key", "")
            expected = rule.get("value")
            if not isinstance(parsed, dict):
                ok = False
                detail = err or "Expected JSON object"
            else:
                actual = parsed.get(key)
                ok = actual == expected
                detail = f"{key}={actual!r}" if ok else f"Expected {key}={expected!r}, got {actual!r}"

        elif rtype == "must_contain":
            needle = str(rule.get("text", ""))
            ok = needle.lower() in output_text.lower()
            detail = f"Contains '{needle}'" if ok else f"Missing substring '{needle}'"

        elif rtype == "must_not_contain":
            needle = str(rule.get("text", ""))
            ok = needle.lower() not in output_text.lower()
            detail = f"Excludes '{needle}'" if ok else f"Forbidden substring found: '{needle}'"

        elif rtype == "regex_match":
            pattern = str(rule.get("pattern", ""))
            try:
                ok = bool(re.search(pattern, output_text, re.IGNORECASE | re.MULTILINE))
                detail = f"Matched /{pattern}/" if ok else f"Did not match /{pattern}/"
            except re.error as exc:
                ok = False
                detail = f"Invalid regex: {exc}"

        elif rtype == "max_chars":
            limit = int(rule.get("limit", 1000))
            ok = len(output_text) <= limit
            detail = f"Length {len(output_text)} <= {limit}" if ok else f"Length {len(output_text)} exceeds {limit}"

        elif rtype == "llm_judge" and conn is not None:
            judge_id = str(rule.get("judge_model_id") or "")
            rubric = str(rule.get("rubric") or rule.get("text") or "Accurate and policy-compliant")
            ok, detail = _run_llm_judge(conn, judge_id, rubric, user_prompt, output_text)

        else:
            ok = True
            detail = f"Skipped assertion type '{rtype}'"

        if ok:
            passed_count += 1
        details.append({"type": rtype, "passed": ok, "detail": detail})

    score = round(passed_count / len(assertions), 4)
    all_passed = passed_count == len(assertions)
    return all_passed, score, details


def execute_eval_suite(conn: sqlite3.Connection, suite_id: str, model_ids: list[str]) -> dict[str, Any]:
    suite = conn.execute("SELECT * FROM eval_suites WHERE id = ?", (suite_id,)).fetchone()
    if not suite:
        raise ValueError(f"Eval suite '{suite_id}' not found")

    cases = conn.execute("SELECT * FROM eval_cases WHERE suite_id = ? ORDER BY created_at ASC", (suite_id,)).fetchall()
    if not cases:
        raise ValueError("Eval suite has no cases yet. Add a case or promote a trace first.")

    models = []
    for mid in model_ids:
        row = conn.execute("SELECT * FROM models WHERE id = ?", (mid,)).fetchone()
        if row:
            models.append(dict(row))
    if not models:
        raise ValueError("No valid model_ids provided")

    run_id = new_id("run")
    summary: dict[str, Any] = {}
    results_to_insert = []
    created_at = utc_now()

    for model in models:
        passed_total = 0
        latency_sum = 0
        cost_sum = 0.0

        for case in cases:
            messages = []
            if case["system_prompt"]:
                messages.append({"role": "system", "content": case["system_prompt"]})
            messages.append({"role": "user", "content": case["user_prompt"]})

            completion = run_chat_completion(model, messages, conn=conn)
            assertions = json.loads(case["assertions_json"] or "[]")
            passed, score, details = evaluate_assertions(
                completion["content"],
                assertions,
                conn=conn,
                user_prompt=case["user_prompt"],
            )

            if passed:
                passed_total += 1
            latency_sum += completion["latency_ms"]
            cost_sum += completion["estimated_cost_usd"]

            results_to_insert.append(
                (
                    new_id("er"),
                    run_id,
                    case["id"],
                    model["id"],
                    completion["content"],
                    1 if passed else 0,
                    score,
                    completion["latency_ms"],
                    completion["estimated_cost_usd"],
                    json.dumps(details),
                )
            )

        total_cases = len(cases)
        summary[model["id"]] = {
            "model_name": model["name"],
            "tier": model["tier"],
            "pass_rate": round((passed_total / total_cases) * 100.0, 1),
            "passed": passed_total,
            "total": total_cases,
            "avg_latency_ms": int(latency_sum / total_cases),
            "total_cost_usd": round(cost_sum, 8),
        }

    conn.execute(
        "INSERT INTO eval_runs (id, suite_id, summary_json, created_at) VALUES (?, ?, ?, ?)",
        (run_id, suite_id, json.dumps(summary), created_at),
    )
    conn.executemany(
        """
        INSERT INTO eval_results (
            id, run_id, case_id, model_id, output_text, passed, score,
            latency_ms, cost_usd, assertion_details_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        results_to_insert,
    )
    conn.commit()

    return {
        "run_id": run_id,
        "suite_id": suite_id,
        "suite_name": suite["name"],
        "summary": summary,
        "created_at": created_at,
    }
