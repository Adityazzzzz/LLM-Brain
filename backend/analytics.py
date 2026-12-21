"""Deep observability: P50/P95/P99 latency, failure clustering, workflow cost attribution, and shadow replay."""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from typing import Any

from db import new_id, utc_now
from providers import run_chat_completion


def _percentile(sorted_vals: list[int], pct: float) -> int:
    if not sorted_vals:
        return 0
    idx = min(len(sorted_vals) - 1, max(0, int(round((pct / 100.0) * (len(sorted_vals) - 1)))))
    return sorted_vals[idx]


def compute_deep_analytics(conn: sqlite3.Connection) -> dict[str, Any]:
    traces = conn.execute(
        """
        SELECT t.*, m.name AS model_name, m.tier AS model_tier
        FROM traces t
        JOIN models m ON m.id = t.model_id
        ORDER BY t.created_at DESC
        """
    ).fetchall()

    latencies = sorted(int(t["latency_ms"] or 0) for t in traces)
    p50 = _percentile(latencies, 50)
    p95 = _percentile(latencies, 95)
    p99 = _percentile(latencies, 99)

    by_workflow: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "workflow": "",
            "total": 0,
            "failed_or_corrected": 0,
            "passed": 0,
            "actual_cost_usd": 0.0,
            "rented_equiv_usd": 0.0,
            "tokens": 0,
        }
    )

    clusters: dict[tuple[str, str, str], dict[str, Any]] = {}
    unpromoted_failures: list[dict[str, Any]] = []

    for t in traces:
        wf = t["workflow"]
        b = by_workflow[wf]
        b["workflow"] = wf
        b["total"] += 1
        b["actual_cost_usd"] += float(t["estimated_cost_usd"] or 0)
        b["rented_equiv_usd"] += float(t["rented_equiv_cost_usd"] or 0)
        b["tokens"] += int(t["prompt_tokens"] or 0) + int(t["completion_tokens"] or 0)
        if t["status"] in ("failed", "corrected"):
            b["failed_or_corrected"] += 1
            cat = t["failure_category"] or "uncategorized"
            ckey = (wf, cat, t["model_id"])
            if ckey not in clusters:
                clusters[ckey] = {
                    "workflow": wf,
                    "failure_category": cat,
                    "model_id": t["model_id"],
                    "model_name": t["model_name"],
                    "count": 0,
                    "unpromoted_count": 0,
                    "sample_trace_id": t["id"],
                    "sample_prompt": t["user_prompt"][:140],
                }
            clusters[ckey]["count"] += 1
            if not t["promoted_to_eval_id"]:
                clusters[ckey]["unpromoted_count"] += 1
                unpromoted_failures.append(
                    {
                        "trace_id": t["id"],
                        "workflow": wf,
                        "failure_category": cat,
                        "user_prompt": t["user_prompt"],
                        "expert_correction": t["expert_correction"],
                        "assistant_output": t["assistant_output"],
                    }
                )
        elif t["status"] == "passed":
            b["passed"] += 1

    workflow_breakdown = []
    for wf, row in sorted(by_workflow.items()):
        total = row["total"]
        err_rate = round((row["failed_or_corrected"] / total) * 100.0, 1) if total else 0.0
        workflow_breakdown.append(
            {
                **row,
                "actual_cost_usd": round(row["actual_cost_usd"], 6),
                "rented_equiv_usd": round(row["rented_equiv_usd"], 6),
                "error_rate_pct": err_rate,
            }
        )

    guardrail_hits = conn.execute("SELECT COALESCE(SUM(hits_count), 0) AS total FROM guardrail_policies").fetchone()["total"]
    models = [
        dict(r)
        for r in conn.execute("SELECT id, name, tier, elo_rating, avg_latency_ms FROM models ORDER BY elo_rating DESC").fetchall()
    ]
    audits = [
        {**dict(r), "details": json.loads(r["details_json"] or "{}")}
        for r in conn.execute("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 25").fetchall()
    ]

    return {
        "latency_percentiles": {"p50_ms": p50, "p95_ms": p95, "p99_ms": p99},
        "guardrail_total_hits": guardrail_hits,
        "workflow_breakdown": workflow_breakdown,
        "failure_clusters": sorted(clusters.values(), key=lambda x: x["count"], reverse=True),
        "suggested_eval_candidates": unpromoted_failures[:10],
        "elo_leaderboard": models,
        "audit_logs": audits,
    }


def run_shadow_replay(
    conn: sqlite3.Connection,
    route_alias: str,
    candidate_model_id: str,
    limit: int = 10,
) -> dict[str, Any]:
    """
    Replay recent production traces for a route/workflow against a candidate model
    to measure JSON validity, match/improvement rate, and latency delta before promotion.
    """
    dep = conn.execute("SELECT * FROM deployments WHERE alias = ?", (route_alias,)).fetchone()
    workflow = dep["workflow"] if dep else route_alias
    candidate = conn.execute("SELECT * FROM models WHERE id = ?", (candidate_model_id,)).fetchone()
    if not candidate:
        raise ValueError(f"Candidate model '{candidate_model_id}' not found")
    cand_dict = dict(candidate)

    traces = conn.execute(
        "SELECT * FROM traces WHERE workflow = ? ORDER BY created_at DESC LIMIT ?",
        (workflow, limit),
    ).fetchall()
    if not traces:
        raise ValueError(f"No historical traces found for workflow '{workflow}'")

    improved = 0
    unchanged = 0
    regressed = 0
    latency_sum = 0
    details = []

    for tr in traces:
        msgs = []
        if tr["system_prompt"]:
            msgs.append({"role": "system", "content": tr["system_prompt"]})
        msgs.append({"role": "user", "content": tr["user_prompt"]})

        res = run_chat_completion(cand_dict, msgs, conn=conn)
        cand_out = res["content"]
        latency_sum += res["latency_ms"]

        target = (tr["expert_correction"] or "").strip()
        orig = tr["assistant_output"].strip()

        def _is_valid_json(txt: str) -> bool:
            try:
                json.loads(txt)
                return True
            except json.JSONDecodeError:
                return False

        if target:
            cand_matches_target = cand_out.strip() == target or (_is_valid_json(cand_out) and not _is_valid_json(orig))
            verdict = "improved" if cand_matches_target and orig != target else ("unchanged" if cand_out.strip() == orig else "regressed")
        else:
            cand_json = _is_valid_json(cand_out)
            orig_json = _is_valid_json(orig)
            if cand_json and not orig_json:
                verdict = "improved"
            elif not cand_json and orig_json:
                verdict = "regressed"
            else:
                verdict = "unchanged"

        if verdict == "improved":
            improved += 1
        elif verdict == "regressed":
            regressed += 1
        else:
            unchanged += 1

        details.append(
            {
                "trace_id": tr["id"],
                "verdict": verdict,
                "user_prompt": tr["user_prompt"][:100],
                "original_output": orig[:140],
                "candidate_output": cand_out[:140],
                "latency_ms": res["latency_ms"],
            }
        )

    run_id = new_id("rep")
    avg_lat = int(latency_sum / len(traces))
    created_at = utc_now()
    conn.execute(
        """
        INSERT INTO replay_runs (
            id, route_alias, candidate_model_id, total_replayed,
            improved_count, unchanged_count, regressed_count, avg_latency_ms,
            details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (run_id, route_alias, candidate_model_id, len(traces), improved, unchanged, regressed, avg_lat, json.dumps(details), created_at),
    )
    conn.commit()
    return {
        "id": run_id,
        "route_alias": route_alias,
        "candidate_model_id": candidate_model_id,
        "total_replayed": len(traces),
        "improved_count": improved,
        "unchanged_count": unchanged,
        "regressed_count": regressed,
        "avg_latency_ms": avg_lat,
        "details": details,
        "created_at": created_at,
    }
