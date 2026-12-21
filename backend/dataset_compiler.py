"""Compile production failures, expert corrections, and golden traces into clean SFT & DPO datasets."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Any

from db import new_id, utc_now
from synthesizer import analyze_dataset_quality


def _normalize_prompt_key(system_prompt: str, user_prompt: str) -> str:
    raw = f"{system_prompt.strip()}||{user_prompt.strip()}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def compile_dataset(
    conn: sqlite3.Connection,
    name: str,
    workflow: str = "all",
    exclude_eval_prompts: bool = True,
) -> dict[str, Any]:
    """
    Build deduplicated SFT (ChatML) and DPO (chosen/rejected) JSONL datasets from traces.
    - Corrected traces yield BOTH an SFT example (expert_correction) AND a DPO pair (chosen=expert_correction, rejected=assistant_output).
    - Passed traces yield SFT examples.
    - Optionally excludes prompts already inside Eval Suites to avoid train/eval data leakage.
    """
    eval_keys: set[str] = set()
    if exclude_eval_prompts:
        eval_rows = conn.execute("SELECT system_prompt, user_prompt FROM eval_cases").fetchall()
        eval_keys = {_normalize_prompt_key(r["system_prompt"], r["user_prompt"]) for r in eval_rows}

    if workflow and workflow != "all":
        trace_rows = conn.execute(
            "SELECT * FROM traces WHERE workflow = ? AND status IN ('corrected', 'passed') ORDER BY created_at DESC",
            (workflow,),
        ).fetchall()
    else:
        trace_rows = conn.execute(
            "SELECT * FROM traces WHERE status IN ('corrected', 'passed') ORDER BY created_at DESC"
        ).fetchall()

    seen_sft_keys: set[str] = set()
    sft_records: list[str] = []
    dpo_records: list[str] = []
    holdout_skipped = 0

    for row in trace_rows:
        pkey = _normalize_prompt_key(row["system_prompt"], row["user_prompt"])
        if exclude_eval_prompts and pkey in eval_keys:
            holdout_skipped += 1
            continue

        if row["status"] == "corrected" and row["expert_correction"].strip():
            chosen = row["expert_correction"].strip()
            rejected = row["assistant_output"].strip()
            if pkey not in seen_sft_keys:
                seen_sft_keys.add(pkey)
                messages = []
                if row["system_prompt"].strip():
                    messages.append({"role": "system", "content": row["system_prompt"].strip()})
                messages.append({"role": "user", "content": row["user_prompt"].strip()})
                messages.append({"role": "assistant", "content": chosen})
                sft_records.append(json.dumps({"messages": messages, "metadata": {"workflow": row["workflow"], "source": "expert_correction"}}))

            if rejected and rejected != chosen:
                prompt_text = f"{row['system_prompt'].strip()}\n\n{row['user_prompt'].strip()}".strip()
                dpo_records.append(
                    json.dumps(
                        {
                            "prompt": prompt_text,
                            "chosen": chosen,
                            "rejected": rejected,
                            "metadata": {"workflow": row["workflow"], "failure_category": row["failure_category"]},
                        }
                    )
                )

        elif row["status"] == "passed" and row["assistant_output"].strip():
            if pkey not in seen_sft_keys:
                seen_sft_keys.add(pkey)
                messages = []
                if row["system_prompt"].strip():
                    messages.append({"role": "system", "content": row["system_prompt"].strip()})
                messages.append({"role": "user", "content": row["user_prompt"].strip()})
                messages.append({"role": "assistant", "content": row["assistant_output"].strip()})
                sft_records.append(json.dumps({"messages": messages, "metadata": {"workflow": row["workflow"], "source": "golden_trace"}}))

    dataset_id = new_id("ds")
    created_at = utc_now()
    sft_jsonl = "\n".join(sft_records)
    dpo_jsonl = "\n".join(dpo_records)

    sft_objs = [json.loads(line) for line in sft_records]
    dpo_objs = [json.loads(line) for line in dpo_records]
    quality = analyze_dataset_quality(sft_objs, dpo_objs)

    conn.execute(
        """
        INSERT INTO datasets (
            id, name, workflow, sft_count, dpo_count, eval_holdout_count,
            sft_jsonl, dpo_jsonl, quality_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            dataset_id,
            name,
            workflow or "all",
            len(sft_records),
            len(dpo_records),
            holdout_skipped,
            sft_jsonl,
            dpo_jsonl,
            json.dumps(quality),
            created_at,
        ),
    )
    conn.commit()

    return {
        "id": dataset_id,
        "name": name,
        "workflow": workflow or "all",
        "sft_count": len(sft_records),
        "dpo_count": len(dpo_records),
        "eval_holdout_count": holdout_skipped,
        "quality": quality,
        "created_at": created_at,
    }
