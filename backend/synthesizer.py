"""Synthetic edge-case generator, teacher distillation, and dataset quality analyzer."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from db import new_id, utc_now
from providers import run_chat_completion


def analyze_dataset_quality(sft_records: list[dict[str, Any]], dpo_records: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute token length distribution, workflow balance, and schema validity ratio."""
    wf_counts: dict[str, int] = {}
    json_valid_count = 0
    total_chars = 0

    for rec in sft_records:
        wf = (rec.get("metadata") or {}).get("workflow") or "unknown"
        wf_counts[wf] = wf_counts.get(wf, 0) + 1
        msgs = rec.get("messages") or []
        ans = next((m.get("content", "") for m in msgs if m.get("role") == "assistant"), "")
        total_chars += len(ans)
        try:
            json.loads(ans)
            json_valid_count += 1
        except json.JSONDecodeError:
            pass

    total = len(sft_records)
    return {
        "sft_count": total,
        "dpo_count": len(dpo_records),
        "json_valid_pct": round((json_valid_count / total) * 100.0, 1) if total else 0.0,
        "avg_assistant_chars": int(total_chars / total) if total else 0,
        "workflow_distribution": wf_counts,
    }


def _mutate_boundary_prompt(user_prompt: str, variant_idx: int) -> str:
    """Create realistic boundary-value mutations (numbers, amounts, phrasing) from seed prompts."""
    def _bump_dollar(match: re.Match[str]) -> str:
        val = float(match.group(1).replace(",", ""))
        multipliers = [0.75, 1.25, 2.5, 0.45, 1.8]
        new_val = max(10, int(round(val * multipliers[variant_idx % len(multipliers)])))
        return f"${new_val:,}"

    mutated = re.sub(r"\$([0-9,]+(?:\.[0-9]+)?)", _bump_dollar, user_prompt)
    if mutated == user_prompt:
        suffixes = [
            " (urgent priority customer)",
            " (submitted via mobile portal)",
            " (repeat enterprise account)",
            " (flagged for compliance check)",
            " (international billing address)",
        ]
        mutated = f"{user_prompt.rstrip('.')}{suffixes[variant_idx % len(suffixes)]}."
    return mutated


def synthesize_training_dataset(
    conn: sqlite3.Connection,
    name: str,
    workflow: str,
    teacher_model_id: str,
    count: int = 8,
) -> dict[str, Any]:
    """
    Generate synthetic boundary-value & teacher-distilled SFT + DPO pairs
    from existing workflow traces/cases so small teams can scale 5 corrections into 50+ training rows.
    """
    teacher = conn.execute("SELECT * FROM models WHERE id = ?", (teacher_model_id,)).fetchone()
    if not teacher:
        raise ValueError(f"Teacher model '{teacher_model_id}' not found")
    teacher_dict = dict(teacher)

    if workflow and workflow != "all":
        seeds = conn.execute(
            "SELECT system_prompt, user_prompt, workflow FROM traces WHERE workflow = ? LIMIT 10",
            (workflow,),
        ).fetchall()
    else:
        seeds = conn.execute("SELECT system_prompt, user_prompt, workflow FROM traces LIMIT 10").fetchall()

    if not seeds:
        seeds = conn.execute(
            "SELECT ec.system_prompt, ec.user_prompt, es.workflow FROM eval_cases ec JOIN eval_suites es ON es.id = ec.suite_id LIMIT 10"
        ).fetchall()

    if not seeds:
        raise ValueError("Need at least 1 seed trace or eval case in this workflow to synthesize variants.")

    weak_base = conn.execute("SELECT * FROM models WHERE tier = 'open_base' LIMIT 1").fetchone()
    weak_dict = dict(weak_base) if weak_base else None

    sft_items: list[dict[str, Any]] = []
    dpo_items: list[dict[str, Any]] = []
    sft_lines: list[str] = []
    dpo_lines: list[str] = []

    for i in range(max(1, min(30, count))):
        seed = seeds[i % len(seeds)]
        mutated_user = _mutate_boundary_prompt(seed["user_prompt"], i)
        sys_p = seed["system_prompt"] or "Follow workflow schema and business rules strictly."

        teacher_res = run_chat_completion(
            teacher_dict,
            [{"role": "system", "content": sys_p}, {"role": "user", "content": mutated_user}],
            conn=conn,
        )
        chosen = teacher_res["content"].strip()

        sft_obj = {
            "messages": [
                {"role": "system", "content": sys_p},
                {"role": "user", "content": mutated_user},
                {"role": "assistant", "content": chosen},
            ],
            "metadata": {"workflow": seed["workflow"], "source": "synthetic_distillation", "teacher": teacher_dict["id"]},
        }
        sft_items.append(sft_obj)
        sft_lines.append(json.dumps(sft_obj))

        if weak_dict:
            weak_res = run_chat_completion(
                weak_dict,
                [{"role": "system", "content": sys_p}, {"role": "user", "content": mutated_user}],
                conn=conn,
            )
            rejected = weak_res["content"].strip()
            if rejected and rejected != chosen:
                dpo_obj = {
                    "prompt": f"{sys_p}\n\n{mutated_user}",
                    "chosen": chosen,
                    "rejected": rejected,
                    "metadata": {"workflow": seed["workflow"], "source": "synthetic_hard_negative"},
                }
                dpo_items.append(dpo_obj)
                dpo_lines.append(json.dumps(dpo_obj))

    quality = analyze_dataset_quality(sft_items, dpo_items)
    ds_id = new_id("ds")
    created_at = utc_now()
    conn.execute(
        """
        INSERT INTO datasets (
            id, name, workflow, sft_count, dpo_count, eval_holdout_count,
            sft_jsonl, dpo_jsonl, quality_json, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
        """,
        (ds_id, name, workflow or "all", len(sft_items), len(dpo_items), "\n".join(sft_lines), "\n".join(dpo_lines), json.dumps(quality), created_at),
    )
    conn.commit()
    return {
        "id": ds_id,
        "name": name,
        "workflow": workflow or "all",
        "sft_count": len(sft_items),
        "dpo_count": len(dpo_items),
        "eval_holdout_count": 0,
        "quality": quality,
        "created_at": created_at,
    }
