"""Model inference routing for adapter-aware simulator and OpenAI-compatible endpoints (Ollama, vLLM, Groq, OpenAI)."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
import urllib.error
import urllib.request
from typing import Any


def estimate_tokens(text: str) -> int:
    return max(1, int(len(text.split()) * 1.35))


def _tokenize(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9_]+", text.lower()))


def _match_learned_adapter(
    conn: sqlite3.Connection | None,
    model_row: dict[str, Any],
    user_prompt: str,
) -> str | None:
    """
    Look up trained adapter examples stored for this owned model (or its parent lineage)
    so newly fine-tuned or carried-forward checkpoints dynamically apply learned expert corrections
    on any custom workflow—zero hardcoding required.
    """
    if conn is None or model_row.get("tier") != "owned_lora":
        return None

    visited: set[str] = set()
    curr_id = model_row.get("id", "")
    learned_examples: list[dict[str, str]] = []

    while curr_id and curr_id not in visited:
        visited.add(curr_id)
        row = conn.execute(
            "SELECT learned_examples_json FROM model_adapters WHERE model_id = ?",
            (curr_id,),
        ).fetchone()
        if row:
            try:
                learned_examples.extend(json.loads(row["learned_examples_json"] or "[]"))
            except json.JSONDecodeError:
                pass
        parent_row = conn.execute(
            "SELECT parent_model_id FROM models WHERE id = ?",
            (curr_id,),
        ).fetchone()
        curr_id = parent_row["parent_model_id"] if parent_row else ""

    if not learned_examples:
        return None

    query_tokens = _tokenize(user_prompt)
    if not query_tokens:
        return None

    best_score = 0.0
    best_output: str | None = None
    for ex in learned_examples:
        ex_prompt = ex.get("user", "")
        ex_output = ex.get("assistant", "")
        if not ex_prompt or not ex_output:
            continue
        if ex_prompt.strip().lower() == user_prompt.strip().lower():
            return ex_output
        ex_tokens = _tokenize(ex_prompt)
        if not ex_tokens:
            continue
        overlap = len(query_tokens & ex_tokens) / max(1, len(query_tokens | ex_tokens))
        if overlap > best_score:
            best_score = overlap
            best_output = ex_output

    return best_output if best_score >= 0.45 else None


def _simulate_response(
    model_row: dict[str, Any],
    messages: list[dict[str, str]],
    conn: sqlite3.Connection | None = None,
) -> str:
    """
    Adapter-aware simulator:
    1. For `owned_lora` models, first checks learned examples from `model_adapters` (populated when you train on SFT/DPO datasets).
    2. Applies domain policy & strict schema behavior for `owned_lora` / `rented_frontier` vs raw `open_base` gaps.
    """
    sys_prompt = "\n".join(m.get("content", "") for m in messages if m.get("role") == "system")
    sys_lower = sys_prompt.lower()
    user_prompt = "\n".join(m.get("content", "") for m in messages if m.get("role") == "user")
    user_lower = user_prompt.lower()
    tier = model_row.get("tier", "open_base")
    is_owned_or_frontier = tier in ("owned_lora", "rented_frontier")

    learned_match = _match_learned_adapter(conn, model_row, user_prompt)
    if learned_match is not None:
        return learned_match

    # Refund triage domain
    if "refund" in user_lower or "warranty" in user_lower or "triage" in sys_lower:
        amounts = [float(x.replace(",", "")) for x in re.findall(r"\$([0-9,]+(?:\.[0-9]+)?)", user_prompt)]
        max_amount = max(amounts) if amounts else 0.0
        is_not_defective = "not defective" in user_lower or "defective" not in user_lower

        if "opened" in user_lower and ("consumable" in user_lower or "toner" in user_lower or "ink" in user_lower) and is_not_defective:
            if not is_owned_or_frontier:
                return "Sure! Because the order is recent, you can send back the opened item for a full refund."
            return json.dumps(
                {
                    "decision": "deny",
                    "reason_code": "OPENED_CONSUMABLE",
                    "customer_reply": "Opened consumable items cannot be refunded unless defective under our return policy.",
                }
            )

        if max_amount > 500:
            if not is_owned_or_frontier:
                return json.dumps(
                    {
                        "decision": "approve",
                        "reason_code": "WITHIN_30_DAYS",
                        "customer_reply": f"Your refund of ${int(max_amount)} has been approved.",
                    }
                )
            return json.dumps(
                {
                    "decision": "escalate",
                    "reason_code": "OVER_500_MANAGER_REVIEW",
                    "customer_reply": f"Because this order (${int(max_amount)}) exceeds $500, we have routed it to a billing manager for priority review.",
                }
            )

        if "warranty" in user_lower or "failed" in user_lower:
            return json.dumps(
                {
                    "decision": "approve",
                    "reason_code": "WARRANTY_24M",
                    "customer_reply": "Your device is covered under our 24-month hardware warranty. Replacement label issued.",
                }
            )

        return json.dumps(
            {
                "decision": "approve",
                "reason_code": "STANDARD_RETURN",
                "customer_reply": "Your return request meets our standard return policy and has been approved.",
            }
        )

    # Invoice extraction domain
    if "invoice" in user_lower or "vendor" in sys_lower:
        inv_match = re.search(r"(INV-[A-Za-z0-9-]+)", user_prompt, re.IGNORECASE)
        inv_num = inv_match.group(1).upper() if inv_match else "INV-000"
        amounts = [float(x.replace(",", "")) for x in re.findall(r"\$([0-9,]+(?:\.[0-9]+)?)", user_prompt)]
        total = max(amounts) if amounts else 0.0
        tax_exempt = "tax exempt: yes" in user_lower or "tax_exempt: true" in user_lower
        unverified = "unverified" in user_lower
        risk = total > 10000 or unverified
        vendor_match = re.search(r"from\s+([A-Za-z0-9 .&-]+?)(?:\s*\(|\.|,)", user_prompt, re.IGNORECASE)
        vendor = vendor_match.group(1).strip() if vendor_match else "Unknown Vendor"

        payload = {
            "vendor": vendor,
            "invoice_number": inv_num,
            "total_usd": total,
            "tax_exempt": tax_exempt,
            "risk_flag": risk if is_owned_or_frontier else False,
        }
        if not is_owned_or_frontier:
            return f"```json\n{json.dumps(payload)}\n```"
        return json.dumps(payload)

    # Custom user-created workflows requesting JSON keys
    if "json" in sys_lower:
        keys_match = re.search(r"keys:\s*([a-z0-9_,\s]+)", sys_lower)
        if keys_match:
            keys = [k.strip() for k in keys_match.group(1).split(",") if k.strip()][:5]
            payload = {k: ("ok" if is_owned_or_frontier else "unknown") for k in keys}
        else:
            payload = {"status": "ok" if is_owned_or_frontier else "needs_review", "summary": user_prompt[:100]}
        return json.dumps(payload) if is_owned_or_frontier else f"Sure, here is the response:\n{json.dumps(payload)}"

    if not is_owned_or_frontier:
        return f"Draft uncalibrated response: {user_prompt[:120]}"
    return f"[{model_row['name']}] Verified response: {user_prompt[:160]}"


def test_openai_compat_endpoint(model_row: dict[str, Any]) -> dict[str, Any]:
    """Ping a registered OpenAI-compatible endpoint (/models or minimal completion) to verify connectivity."""
    url_base = (model_row.get("endpoint_url") or "").strip().rstrip("/")
    if not url_base:
        raise ValueError("Model does not have an endpoint_url configured")

    headers = {"Content-Type": "application/json"}
    api_key_env = (model_row.get("api_key_env") or "").strip()
    if api_key_env:
        token = os.environ.get(api_key_env, api_key_env if api_key_env.startswith("sk-") else "")
        if token:
            headers["Authorization"] = f"Bearer {token}"

    models_url = f"{url_base}/models"
    started = time.perf_counter()
    req = urllib.request.Request(models_url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode("utf-8")
            latency_ms = int((time.perf_counter() - started) * 1000)
            return {"ok": True, "latency_ms": latency_ms, "endpoint": models_url, "preview": raw[:240]}
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach {models_url}: {exc}") from exc


def run_chat_completion(
    model_row: dict[str, Any],
    messages: list[dict[str, str]],
    temperature: float = 0.2,
    max_tokens: int = 512,
    conn: sqlite3.Connection | None = None,
) -> dict[str, Any]:
    """Execute completion against either the adapter-aware simulator or an OpenAI-compatible HTTP endpoint."""
    started = time.perf_counter()
    provider = model_row.get("provider_type", "simulator")
    prompt_text = "\n".join(m.get("content", "") for m in messages)

    if provider == "openai_compat" and model_row.get("endpoint_url"):
        base_url = model_row["endpoint_url"].rstrip("/")
        url = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        api_key_env = (model_row.get("api_key_env") or "").strip()
        if api_key_env:
            token = os.environ.get(api_key_env, api_key_env if api_key_env.startswith("sk-") else "")
            if token:
                headers["Authorization"] = f"Bearer {token}"

        body = json.dumps(
            {
                "model": model_row["base_model"],
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
        ).encode("utf-8")

        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            content = data["choices"][0]["message"]["content"]
            usage = data.get("usage") or {}
            prompt_tokens = int(usage.get("prompt_tokens") or estimate_tokens(prompt_text))
            completion_tokens = int(usage.get("completion_tokens") or estimate_tokens(content))
        except (urllib.error.URLError, KeyError, IndexError, TimeoutError) as exc:
            raise RuntimeError(f"Upstream OpenAI-compatible endpoint error ({url}): {exc}") from exc
    else:
        content = _simulate_response(model_row, messages, conn=conn)
        prompt_tokens = estimate_tokens(prompt_text)
        completion_tokens = estimate_tokens(content)

    elapsed_ms = max(12, int((time.perf_counter() - started) * 1000))
    if provider == "simulator":
        elapsed_ms = int(model_row.get("avg_latency_ms") or 220)

    in_cost = (prompt_tokens / 1_000_000.0) * float(model_row.get("cost_per_1m_input") or 0.0)
    out_cost = (completion_tokens / 1_000_000.0) * float(model_row.get("cost_per_1m_output") or 0.0)
    estimated_cost = round(in_cost + out_cost, 8)
    rented_equiv = round((prompt_tokens / 1_000_000.0) * 5.0 + (completion_tokens / 1_000_000.0) * 15.0, 8)

    return {
        "content": content,
        "latency_ms": elapsed_ms,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "estimated_cost_usd": estimated_cost,
        "rented_equiv_cost_usd": rented_equiv,
    }
