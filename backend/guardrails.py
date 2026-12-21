"""Real-time PII / Secret Guardrail scanner & webhook dispatcher."""

from __future__ import annotations

import json
import re
import sqlite3
import urllib.error
import urllib.request
from typing import Any

BUILTIN_PATTERNS: dict[str, tuple[re.Pattern[str], str]] = {
    "pii_email": (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
    "pii_ssn": (re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "[REDACTED_SSN]"),
    "pii_card": (re.compile(r"\b(?:\d[ -]*?){13,16}\b"), "[REDACTED_CARD]"),
    "secret_key": (re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|fk_live_[A-Za-z0-9]{16,})\b"), "[REDACTED_SECRET]"),
}


def apply_guardrails(
    conn: sqlite3.Connection,
    text: str,
    mode: str = "redact",
) -> tuple[str, list[dict[str, Any]], bool]:
    """
    Scan text against active guardrail_policies in SQLite.
    Returns (sanitized_text, matched_flags, should_block).
    """
    if mode == "off" or not text:
        return text, [], False

    policies = conn.execute("SELECT * FROM guardrail_policies WHERE enabled = 1").fetchall()
    updated_text = text
    flags: list[dict[str, Any]] = []
    should_block = False

    for p in policies:
        rtype = p["rule_type"]
        action = mode if mode in ("monitor", "redact", "block") else p["action"]
        if p["action"] == "block":
            action = "block"

        if rtype in BUILTIN_PATTERNS:
            pattern, replacement = BUILTIN_PATTERNS[rtype]
        elif p["pattern"]:
            try:
                pattern = re.compile(p["pattern"], re.IGNORECASE)
                replacement = "[REDACTED_POLICY]"
            except re.error:
                continue
        else:
            continue

        matches = pattern.findall(updated_text)
        if matches:
            conn.execute(
                "UPDATE guardrail_policies SET hits_count = hits_count + ? WHERE id = ?",
                (len(matches), p["id"]),
            )
            flags.append({"policy_id": p["id"], "rule": p["name"], "action": action, "matches": len(matches)})
            if action == "block":
                should_block = True
            elif action == "redact":
                updated_text = pattern.sub(replacement, updated_text)

    if flags:
        conn.commit()
    return updated_text, flags, should_block


def dispatch_webhooks(conn: sqlite3.Connection, event_name: str, payload: dict[str, Any]) -> None:
    """Fire non-blocking best-effort webhook notifications for subscribed events."""
    hooks = conn.execute("SELECT * FROM webhooks WHERE enabled = 1").fetchall()
    body = json.dumps({"event": event_name, "payload": payload}).encode("utf-8")
    for h in hooks:
        subscribed = json.loads(h["events_json"] or "[]")
        if subscribed and event_name not in subscribed and "*" not in subscribed:
            continue
        req = urllib.request.Request(
            h["url"],
            data=body,
            headers={"Content-Type": "application/json", "X-ForgeIQ-Event": event_name},
            method="POST",
        )
        status_label = "ok"
        try:
            with urllib.request.urlopen(req, timeout=3) as resp:
                status_label = f"HTTP {resp.status}"
        except (urllib.error.URLError, TimeoutError) as exc:
            status_label = f"err: {str(exc)[:60]}"
        conn.execute("UPDATE webhooks SET last_status = ? WHERE id = ?", (status_label, h["id"]))
    conn.commit()
