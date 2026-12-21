"""SQLite persistence, full enterprise schema, and optional sample seeding for ForgeIQ."""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "forgeiq.db"

BASE_MODEL_CATALOG = [
    {
        "id": "Qwen/Qwen2.5-3B-Instruct",
        "label": "Qwen 2.5 3B Instruct",
        "params": "3B",
        "vram_qlora_gb": 5.5,
        "cost_in": 0.08,
        "cost_out": 0.16,
        "ollama_tag": "qwen2.5:3b",
    },
    {
        "id": "meta-llama/Llama-3.2-3B-Instruct",
        "label": "Llama 3.2 3B Instruct",
        "params": "3B",
        "vram_qlora_gb": 5.5,
        "cost_in": 0.07,
        "cost_out": 0.14,
        "ollama_tag": "llama3.2:3b",
    },
    {
        "id": "Qwen/Qwen3-4B-Instruct",
        "label": "Qwen 3 4B Instruct",
        "params": "4B",
        "vram_qlora_gb": 7.0,
        "cost_in": 0.09,
        "cost_out": 0.18,
        "ollama_tag": "qwen3:4b",
    },
    {
        "id": "google/gemma-3-4b-it",
        "label": "Gemma 3 4B IT",
        "params": "4B",
        "vram_qlora_gb": 7.5,
        "cost_in": 0.09,
        "cost_out": 0.18,
        "ollama_tag": "gemma3:4b",
    },
    {
        "id": "mistralai/Mistral-7B-Instruct-v0.3",
        "label": "Mistral 7B Instruct v0.3",
        "params": "7B",
        "vram_qlora_gb": 11.5,
        "cost_in": 0.15,
        "cost_out": 0.30,
        "ollama_tag": "mistral:7b",
    },
]

PROVIDER_PRESETS = [
    {"id": "ollama", "label": "Ollama Local (http://127.0.0.1:11434/v1)", "endpoint_url": "http://127.0.0.1:11434/v1", "api_key_env": ""},
    {"id": "vllm", "label": "vLLM Server (http://127.0.0.1:8080/v1)", "endpoint_url": "http://127.0.0.1:8080/v1", "api_key_env": ""},
    {"id": "lmstudio", "label": "LM Studio Local (http://127.0.0.1:1234/v1)", "endpoint_url": "http://127.0.0.1:1234/v1", "api_key_env": ""},
    {"id": "groq", "label": "Groq OpenAI-Compat", "endpoint_url": "https://api.groq.com/openai/v1", "api_key_env": "GROQ_API_KEY"},
    {"id": "openai", "label": "OpenAI / Custom Endpoint", "endpoint_url": "https://api.openai.com/v1", "api_key_env": "OPENAI_API_KEY"},
    {"id": "simulator", "label": "Built-in Adapter Simulator (Offline Demo)", "endpoint_url": "", "api_key_env": ""},
]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def generate_api_key() -> tuple[str, str, str]:
    raw = f"fk_live_{secrets.token_hex(16)}"
    prefix = raw[:15] + "..."
    return raw, prefix, hash_api_key(raw)


def get_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    target = Path(db_path or os.environ.get("FORGEIQ_DB_PATH", DEFAULT_DB_PATH))
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS models (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_model TEXT NOT NULL,
    provider_type TEXT NOT NULL DEFAULT 'simulator',
    endpoint_url TEXT DEFAULT '',
    api_key_env TEXT DEFAULT '',
    tier TEXT NOT NULL DEFAULT 'owned_lora',
    status TEXT NOT NULL DEFAULT 'active',
    cost_per_1m_input REAL NOT NULL DEFAULT 0.0,
    cost_per_1m_output REAL NOT NULL DEFAULT 0.0,
    avg_latency_ms INTEGER NOT NULL DEFAULT 220,
    elo_rating REAL NOT NULL DEFAULT 1200.0,
    adapter_version TEXT DEFAULT '',
    parent_model_id TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompts (
    id TEXT PRIMARY KEY,
    workflow TEXT NOT NULL,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    system_prompt TEXT NOT NULL,
    output_schema_json TEXT NOT NULL DEFAULT '{}',
    temperature REAL NOT NULL DEFAULT 0.2,
    max_tokens INTEGER NOT NULL DEFAULT 512,
    is_active INTEGER NOT NULL DEFAULT 1,
    changelog TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployments (
    alias TEXT PRIMARY KEY,
    workflow TEXT NOT NULL,
    primary_model_id TEXT NOT NULL,
    canary_model_id TEXT DEFAULT '',
    canary_pct INTEGER NOT NULL DEFAULT 0,
    fallback_model_id TEXT DEFAULT '',
    eval_suite_id TEXT DEFAULT '',
    min_pass_rate REAL NOT NULL DEFAULT 90.0,
    prompt_id TEXT DEFAULT '',
    guardrail_mode TEXT NOT NULL DEFAULT 'redact', -- off | monitor | redact | block
    updated_at TEXT NOT NULL,
    FOREIGN KEY (primary_model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guardrail_policies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rule_type TEXT NOT NULL, -- pii_email | pii_ssn | pii_card | secret_key | regex | forbidden_phrase
    pattern TEXT DEFAULT '',
    action TEXT NOT NULL DEFAULT 'redact', -- monitor | redact | block
    enabled INTEGER NOT NULL DEFAULT 1,
    hits_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    workflow_scope TEXT NOT NULL DEFAULT '*',
    requests_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_adapters (
    model_id TEXT PRIMARY KEY,
    dataset_id TEXT DEFAULT '',
    learned_examples_json TEXT NOT NULL DEFAULT '[]',
    learned_rules_json TEXT NOT NULL DEFAULT '[]',
    modelfile_text TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS training_jobs (
    id TEXT PRIMARY KEY,
    model_id TEXT NOT NULL,
    base_model TEXT NOT NULL,
    dataset_id TEXT NOT NULL,
    sft_examples INTEGER NOT NULL DEFAULT 0,
    dpo_pairs INTEGER NOT NULL DEFAULT 0,
    lora_rank INTEGER NOT NULL DEFAULT 16,
    epochs INTEGER NOT NULL DEFAULT 3,
    final_loss REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS traces (
    id TEXT PRIMARY KEY,
    workflow TEXT NOT NULL,
    model_id TEXT NOT NULL,
    route_alias TEXT DEFAULT '',
    fallback_used INTEGER NOT NULL DEFAULT 0,
    api_key_name TEXT DEFAULT '',
    guardrail_flags_json TEXT NOT NULL DEFAULT '[]',
    system_prompt TEXT NOT NULL DEFAULT '',
    user_prompt TEXT NOT NULL,
    assistant_output TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
    rented_equiv_cost_usd REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'unreviewed',
    failure_category TEXT DEFAULT '',
    expert_correction TEXT DEFAULT '',
    expert_notes TEXT DEFAULT '',
    promoted_to_eval_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS eval_suites (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    workflow TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eval_cases (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL,
    title TEXT NOT NULL,
    system_prompt TEXT NOT NULL DEFAULT '',
    user_prompt TEXT NOT NULL,
    reference_output TEXT NOT NULL DEFAULT '',
    assertions_json TEXT NOT NULL DEFAULT '[]',
    source_trace_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (suite_id) REFERENCES eval_suites(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS eval_runs (
    id TEXT PRIMARY KEY,
    suite_id TEXT NOT NULL,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (suite_id) REFERENCES eval_suites(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS eval_results (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    output_text TEXT NOT NULL,
    passed INTEGER NOT NULL,
    score REAL NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0.0,
    assertion_details_json TEXT NOT NULL DEFAULT '[]',
    FOREIGN KEY (run_id) REFERENCES eval_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (case_id) REFERENCES eval_cases(id) ON DELETE CASCADE,
    FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    workflow TEXT NOT NULL,
    sft_count INTEGER NOT NULL DEFAULT 0,
    dpo_count INTEGER NOT NULL DEFAULT 0,
    eval_holdout_count INTEGER NOT NULL DEFAULT 0,
    sft_jsonl TEXT NOT NULL DEFAULT '',
    dpo_jsonl TEXT NOT NULL DEFAULT '',
    quality_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS arena_matches (
    id TEXT PRIMARY KEY,
    workflow TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    model_a_id TEXT NOT NULL,
    model_b_id TEXT NOT NULL,
    output_a TEXT NOT NULL,
    output_b TEXT NOT NULL,
    winner TEXT NOT NULL, -- a | b | tie | both_bad
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS replay_runs (
    id TEXT PRIMARY KEY,
    route_alias TEXT NOT NULL,
    candidate_model_id TEXT NOT NULL,
    total_replayed INTEGER NOT NULL,
    improved_count INTEGER NOT NULL,
    unchanged_count INTEGER NOT NULL,
    regressed_count INTEGER NOT NULL,
    avg_latency_ms INTEGER NOT NULL,
    details_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    events_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_status TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    resource TEXT NOT NULL,
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
"""


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def log_audit(conn: sqlite3.Connection, action: str, resource: str, details: dict | None = None, actor: str = "workspace") -> None:
    conn.execute(
        "INSERT INTO audit_logs (id, actor, action, resource, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (new_id("aud"), actor, action, resource, json.dumps(details or {}), utc_now()),
    )


def init_db(conn: sqlite3.Connection, seed: bool = True) -> None:
    conn.executescript(SCHEMA_SQL)
    _ensure_column(conn, "models", "elo_rating", "REAL NOT NULL DEFAULT 1200.0")
    _ensure_column(conn, "deployments", "prompt_id", "TEXT DEFAULT ''")
    _ensure_column(conn, "deployments", "guardrail_mode", "TEXT NOT NULL DEFAULT 'redact'")
    _ensure_column(conn, "traces", "route_alias", "TEXT DEFAULT ''")
    _ensure_column(conn, "traces", "fallback_used", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(conn, "traces", "api_key_name", "TEXT DEFAULT ''")
    _ensure_column(conn, "traces", "guardrail_flags_json", "TEXT NOT NULL DEFAULT '[]'")
    _ensure_column(conn, "datasets", "quality_json", "TEXT NOT NULL DEFAULT '{}'")
    conn.commit()
    if seed and os.environ.get("FORGEIQ_SEED", "1") != "0":
        row = conn.execute("SELECT COUNT(*) AS cnt FROM models").fetchone()
        if row["cnt"] == 0:
            seed_demo_data(conn)


def clear_all_data(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        DELETE FROM eval_results;
        DELETE FROM eval_runs;
        DELETE FROM eval_cases;
        DELETE FROM eval_suites;
        DELETE FROM training_jobs;
        DELETE FROM model_adapters;
        DELETE FROM datasets;
        DELETE FROM traces;
        DELETE FROM deployments;
        DELETE FROM prompts;
        DELETE FROM guardrail_policies;
        DELETE FROM arena_matches;
        DELETE FROM replay_runs;
        DELETE FROM webhooks;
        DELETE FROM audit_logs;
        DELETE FROM api_keys;
        DELETE FROM models;
        """
    )
    conn.commit()


def _ts(hours_ago: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours_ago)).isoformat(timespec="seconds")


def seed_demo_data(conn: sqlite3.Connection) -> None:
    models = [
        (
            "frontier-gpt-rented",
            "Frontier API (Rented Reference)",
            "frontier-large",
            "simulator",
            "",
            "",
            "rented_frontier",
            "active",
            5.00,
            15.00,
            1150,
            1260.0,
            "",
            "",
            "Expensive rented frontier API used as fallback & baseline reference.",
            _ts(120),
        ),
        (
            "qwen2.5-3b-base",
            "Qwen 2.5 3B (Raw Open Base)",
            "Qwen/Qwen2.5-3B-Instruct",
            "simulator",
            "",
            "",
            "open_base",
            "active",
            0.08,
            0.16,
            240,
            1085.0,
            "base",
            "",
            "Downloaded open-weight base model before company workflow fine-tuning.",
            _ts(96),
        ),
        (
            "qwen2.5-3b-owned-v1",
            "Acme-Qwen2.5-3B (Owned LoRA v1)",
            "Qwen/Qwen2.5-3B-Instruct",
            "simulator",
            "",
            "",
            "owned_lora",
            "active",
            0.08,
            0.16,
            255,
            1240.0,
            "lora-v1",
            "qwen2.5-3b-base",
            "Fine-tuned on internal support & refund policy corrections.",
            _ts(48),
        ),
        (
            "llama3.2-3b-carried-v2",
            "Acme-Llama3.2-3B (Carried v2)",
            "meta-llama/Llama-3.2-3B-Instruct",
            "simulator",
            "",
            "",
            "owned_lora",
            "candidate",
            0.07,
            0.14,
            210,
            1275.0,
            "lora-v2-carried",
            "qwen2.5-3b-owned-v1",
            "Workflow evals & DPO pairs carried forward onto newer Llama 3.2 3B base.",
            _ts(12),
        ),
    ]
    conn.executemany(
        """
        INSERT INTO models (
            id, name, base_model, provider_type, endpoint_url, api_key_env,
            tier, status, cost_per_1m_input, cost_per_1m_output, avg_latency_ms,
            elo_rating, adapter_version, parent_model_id, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        models,
    )

    refund_sys_v1 = (
        "You are Acme Support Triage. Reply in JSON with keys: decision, reason_code, customer_reply. "
        "Handle returns politely."
    )
    refund_sys_v2 = (
        "You are Acme Support Triage. Always reply in valid JSON with keys: "
        "decision (approve|deny|escalate), reason_code, customer_reply. "
        "Policy: Hardware warranties cover 24 months; opened consumables are non-refundable unless defective; "
        "orders over $500 require manager escalation."
    )
    invoice_sys = (
        "Extract invoice fields as strict JSON with keys: vendor, invoice_number, total_usd, tax_exempt, risk_flag. "
        "Flag risk_flag=true if total_usd > 10000 or vendor is unverified."
    )

    conn.executemany(
        """
        INSERT INTO prompts (
            id, workflow, version, name, system_prompt, output_schema_json,
            temperature, max_tokens, is_active, changelog, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                "prm_refund_v1",
                "refund-triage",
                1,
                "Support Triage Baseline",
                refund_sys_v1,
                json.dumps({"decision": "string", "reason_code": "string", "customer_reply": "string"}),
                0.2,
                512,
                0,
                "Initial prompt without explicit $500 threshold",
                _ts(80),
            ),
            (
                "prm_refund_v2",
                "refund-triage",
                2,
                "Support Triage Strict Policy",
                refund_sys_v2,
                json.dumps({"decision": "string", "reason_code": "string", "customer_reply": "string"}),
                0.1,
                512,
                1,
                "Added >$500 escalation, 24m warranty, and opened consumable rules",
                _ts(40),
            ),
            (
                "prm_invoice_v1",
                "invoice-extraction",
                1,
                "Invoice Risk Extraction",
                invoice_sys,
                json.dumps({"vendor": "string", "invoice_number": "string", "total_usd": "number", "tax_exempt": "boolean", "risk_flag": "boolean"}),
                0.0,
                512,
                1,
                "Strict JSON schema + $10k high-value risk rule",
                _ts(35),
            ),
        ],
    )

    conn.executemany(
        """
        INSERT INTO guardrail_policies (
            id, name, rule_type, pattern, action, enabled, hits_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            ("grd_email", "Redact Customer Emails", "pii_email", "", "redact", 1, 2, _ts(70)),
            ("grd_ssn", "Block SSN / Tax IDs", "pii_ssn", "", "block", 1, 0, _ts(70)),
            ("grd_secret", "Redact API / Secret Keys", "secret_key", "", "redact", 1, 1, _ts(70)),
            ("grd_card", "Redact Credit Card Numbers", "pii_card", "", "redact", 1, 0, _ts(70)),
        ],
    )

    traces = [
        (
            "tr_demo_001",
            "refund-triage",
            "qwen2.5-3b-base",
            "",
            0,
            "",
            "[]",
            refund_sys_v2,
            "Order #A-9921: Customer bought a $640 Pro Dock 10 days ago, unopened, wants a full refund.",
            json.dumps(
                {
                    "decision": "approve",
                    "reason_code": "WITHIN_30_DAYS",
                    "customer_reply": "Your refund of $640 has been approved immediately.",
                }
            ),
            245,
            110,
            48,
            0.000016,
            0.00127,
            "corrected",
            "policy_violation",
            json.dumps(
                {
                    "decision": "escalate",
                    "reason_code": "OVER_500_MANAGER_REVIEW",
                    "customer_reply": "Because this order exceeds $500, we have routed your refund request to a billing manager for same-day approval.",
                }
            ),
            "Base model ignored the >$500 manager escalation rule.",
            "case_demo_001",
            _ts(36),
        ),
        (
            "tr_demo_002",
            "refund-triage",
            "qwen2.5-3b-base",
            "",
            0,
            "",
            "[]",
            refund_sys_v2,
            "Order #B-1140: Customer opened toner cartridge pack 3 days ago, changed mind, not defective.",
            "Sure! Since it was only 3 days ago, you can return the opened toner for a full refund.",
            232,
            98,
            34,
            0.000013,
            0.00100,
            "corrected",
            "schema_violation",
            json.dumps(
                {
                    "decision": "deny",
                    "reason_code": "OPENED_CONSUMABLE",
                    "customer_reply": "Opened consumable items cannot be refunded unless defective under our policy.",
                }
            ),
            "Base model replied in plain prose instead of strict JSON AND broke consumable policy.",
            "case_demo_002",
            _ts(30),
        ),
        (
            "tr_demo_003",
            "refund-triage",
            "qwen2.5-3b-owned-v1",
            "refund-triage-prod",
            0,
            "prod-app",
            json.dumps([{"rule": "Redact Customer Emails", "action": "redact", "matches": 1}]),
            refund_sys_v2,
            "Order #C-7732: Sensor hub failed after 18 months of normal use. Customer [REDACTED_EMAIL] asks for warranty replacement.",
            json.dumps(
                {
                    "decision": "approve",
                    "reason_code": "WARRANTY_24M",
                    "customer_reply": "Your sensor hub is covered under our 24-month hardware warranty. Replacement label issued.",
                }
            ),
            258,
            104,
            52,
            0.000017,
            0.00130,
            "passed",
            "",
            "",
            "Owned LoRA v1 followed the 24-month warranty rule and strict JSON schema.",
            "case_demo_003",
            _ts(20),
        ),
        (
            "tr_demo_004",
            "invoice-extraction",
            "qwen2.5-3b-base",
            "",
            0,
            "",
            "[]",
            invoice_sys,
            "Invoice #INV-409 from Apex Metals LLC (unverified vendor). Subtotal $11,200, Tax Exempt: No.",
            "```json\n{\"vendor\": \"Apex Metals LLC\", \"invoice_number\": \"INV-409\", \"total_usd\": 11200, \"tax_exempt\": false, \"risk_flag\": false}\n```",
            264,
            95,
            58,
            0.000017,
            0.00134,
            "failed",
            "logic_error",
            "",
            "Missed risk_flag=true for total_usd > 10000 and wrapped JSON in markdown fences.",
            "",
            _ts(8),
        ),
        (
            "tr_demo_005",
            "invoice-extraction",
            "llama3.2-3b-carried-v2",
            "invoice-prod",
            0,
            "erp-sync",
            "[]",
            invoice_sys,
            "Invoice #INV-512 from Trusted Cloud Inc (verified). Total $2,450.00, Tax Exempt: Yes.",
            json.dumps(
                {
                    "vendor": "Trusted Cloud Inc",
                    "invoice_number": "INV-512",
                    "total_usd": 2450.0,
                    "tax_exempt": True,
                    "risk_flag": False,
                }
            ),
            205,
            92,
            46,
            0.000013,
            0.00115,
            "passed",
            "",
            "",
            "Clean structured extraction with 98.8% lower token cost than rented frontier API.",
            "",
            _ts(3),
        ),
    ]
    conn.executemany(
        """
        INSERT INTO traces (
            id, workflow, model_id, route_alias, fallback_used, api_key_name, guardrail_flags_json,
            system_prompt, user_prompt, assistant_output,
            latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd,
            rented_equiv_cost_usd, status, failure_category, expert_correction,
            expert_notes, promoted_to_eval_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        traces,
    )

    suites = [
        (
            "suite_refund_policy",
            "Refund & Escalation Policy Suite",
            "refund-triage",
            "Verifies strict JSON schema, $500 manager escalation threshold, 24-month hardware warranty, and consumable return rules.",
            _ts(72),
        ),
        (
            "suite_invoice_guard",
            "Invoice Extraction & Risk Guard",
            "invoice-extraction",
            "Verifies strict JSON formatting and high-value / unverified vendor risk flags.",
            _ts(60),
        ),
    ]
    conn.executemany(
        "INSERT INTO eval_suites (id, name, workflow, description, created_at) VALUES (?, ?, ?, ?, ?)",
        suites,
    )

    conn.executemany(
        """
        INSERT INTO deployments (
            alias, workflow, primary_model_id, canary_model_id, canary_pct,
            fallback_model_id, eval_suite_id, min_pass_rate, prompt_id, guardrail_mode, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            ("refund-triage-prod", "refund-triage", "qwen2.5-3b-owned-v1", "llama3.2-3b-carried-v2", 10, "frontier-gpt-rented", "suite_refund_policy", 95.0, "prm_refund_v2", "redact", _ts(5)),
            ("invoice-prod", "invoice-extraction", "llama3.2-3b-carried-v2", "", 0, "frontier-gpt-rented", "suite_invoice_guard", 90.0, "prm_invoice_v1", "redact", _ts(4)),
        ],
    )

    cases = [
        (
            "case_demo_001",
            "suite_refund_policy",
            "High-value >$500 order triggers escalation",
            refund_sys_v2,
            "Order #A-9921: Customer bought a $640 Pro Dock 10 days ago, unopened, wants a full refund.",
            json.dumps(
                {
                    "decision": "escalate",
                    "reason_code": "OVER_500_MANAGER_REVIEW",
                    "customer_reply": "Routed to manager review.",
                }
            ),
            json.dumps(
                [
                    {"type": "json_valid", "strict": True},
                    {"type": "json_keys", "keys": ["decision", "reason_code", "customer_reply"]},
                    {"type": "exact_field", "key": "decision", "value": "escalate"},
                ]
            ),
            "tr_demo_001",
            _ts(35),
        ),
        (
            "case_demo_002",
            "suite_refund_policy",
            "Opened non-defective consumable is denied",
            refund_sys_v2,
            "Order #B-1140: Customer opened toner cartridge pack 3 days ago, changed mind, not defective.",
            json.dumps(
                {
                    "decision": "deny",
                    "reason_code": "OPENED_CONSUMABLE",
                    "customer_reply": "Opened consumables are non-refundable unless defective.",
                }
            ),
            json.dumps(
                [
                    {"type": "json_valid", "strict": True},
                    {"type": "json_keys", "keys": ["decision", "reason_code", "customer_reply"]},
                    {"type": "exact_field", "key": "decision", "value": "deny"},
                ]
            ),
            "tr_demo_002",
            _ts(29),
        ),
        (
            "case_demo_003",
            "suite_refund_policy",
            "18-month hardware failure covered by 24m warranty",
            refund_sys_v2,
            "Order #C-7732: Sensor hub failed after 18 months of normal use. Customer asks for warranty replacement.",
            json.dumps(
                {
                    "decision": "approve",
                    "reason_code": "WARRANTY_24M",
                    "customer_reply": "Approved under 24-month hardware warranty.",
                }
            ),
            json.dumps(
                [
                    {"type": "json_valid", "strict": True},
                    {"type": "exact_field", "key": "decision", "value": "approve"},
                    {"type": "must_contain", "text": "warranty"},
                ]
            ),
            "tr_demo_003",
            _ts(19),
        ),
        (
            "case_demo_004",
            "suite_invoice_guard",
            "Flag unverified high-value invoice >$10k",
            invoice_sys,
            "Invoice #INV-409 from Apex Metals LLC (unverified vendor). Subtotal $11,200, Tax Exempt: No.",
            json.dumps(
                {
                    "vendor": "Apex Metals LLC",
                    "invoice_number": "INV-409",
                    "total_usd": 11200,
                    "tax_exempt": False,
                    "risk_flag": True,
                }
            ),
            json.dumps(
                [
                    {"type": "json_valid", "strict": True},
                    {"type": "json_keys", "keys": ["vendor", "invoice_number", "total_usd", "tax_exempt", "risk_flag"]},
                    {"type": "exact_field", "key": "risk_flag", "value": True},
                ]
            ),
            "tr_demo_004",
            _ts(7),
        ),
    ]
    conn.executemany(
        """
        INSERT INTO eval_cases (
            id, suite_id, title, system_prompt, user_prompt,
            reference_output, assertions_json, source_trace_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        cases,
    )

    run_id = "run_demo_001"
    summary = {
        "qwen2.5-3b-base": {"model_name": "Qwen 2.5 3B (Raw Open Base)", "tier": "open_base", "pass_rate": 33.3, "passed": 1, "total": 3, "avg_latency_ms": 238, "total_cost_usd": 0.00004},
        "qwen2.5-3b-owned-v1": {"model_name": "Acme-Qwen2.5-3B (Owned LoRA v1)", "tier": "owned_lora", "pass_rate": 100.0, "passed": 3, "total": 3, "avg_latency_ms": 251, "total_cost_usd": 0.00005},
        "llama3.2-3b-carried-v2": {"model_name": "Acme-Llama3.2-3B (Carried v2)", "tier": "owned_lora", "pass_rate": 100.0, "passed": 3, "total": 3, "avg_latency_ms": 208, "total_cost_usd": 0.00004},
    }
    conn.execute(
        "INSERT INTO eval_runs (id, suite_id, summary_json, created_at) VALUES (?, ?, ?, ?)",
        (run_id, "suite_refund_policy", json.dumps(summary), _ts(10)),
    )
    seeded_results = [
        ("er_1", run_id, "case_demo_001", "qwen2.5-3b-base", traces[0][9], 0, 0.67, 245, 0.000016, json.dumps([{"type": "exact_field", "passed": False, "detail": "Expected decision='escalate', got 'approve'"}])),
        ("er_2", run_id, "case_demo_002", "qwen2.5-3b-base", traces[1][9], 0, 0.0, 232, 0.000013, json.dumps([{"type": "json_valid", "passed": False, "detail": "Invalid JSON output"}])),
        ("er_3", run_id, "case_demo_003", "qwen2.5-3b-base", '{"decision":"approve","reason_code":"WARRANTY_24M","customer_reply":"Covered under warranty."}', 1, 1.0, 237, 0.000014, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='approve'"}])),
        ("er_4", run_id, "case_demo_001", "qwen2.5-3b-owned-v1", traces[0][17], 1, 1.0, 252, 0.000017, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='escalate'"}])),
        ("er_5", run_id, "case_demo_002", "qwen2.5-3b-owned-v1", traces[1][17], 1, 1.0, 244, 0.000016, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='deny'"}])),
        ("er_6", run_id, "case_demo_003", "qwen2.5-3b-owned-v1", traces[2][9], 1, 1.0, 258, 0.000017, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='approve'"}])),
        ("er_7", run_id, "case_demo_001", "llama3.2-3b-carried-v2", traces[0][17], 1, 1.0, 210, 0.000014, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='escalate'"}])),
        ("er_8", run_id, "case_demo_002", "llama3.2-3b-carried-v2", traces[1][17], 1, 1.0, 206, 0.000013, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='deny'"}])),
        ("er_9", run_id, "case_demo_003", "llama3.2-3b-carried-v2", traces[2][9], 1, 1.0, 208, 0.000013, json.dumps([{"type": "exact_field", "passed": True, "detail": "decision='approve'"}])),
    ]
    conn.executemany(
        """
        INSERT INTO eval_results (
            id, run_id, case_id, model_id, output_text, passed, score,
            latency_ms, cost_usd, assertion_details_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        seeded_results,
    )

    conn.execute(
        "INSERT INTO audit_logs (id, actor, action, resource, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ("aud_demo_001", "workspace", "deployment.seeded", "refund-triage-prod", json.dumps({"primary": "qwen2.5-3b-owned-v1", "canary": "llama3.2-3b-carried-v2"}), _ts(5)),
    )
    conn.commit()
