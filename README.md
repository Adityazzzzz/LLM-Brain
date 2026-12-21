# ForgeIQ — Own Your Intelligence

> *"There's still a big gap between downloading an open model and owning intelligence that improves a business. Someone has to turn workflows into evals, expertise into training data, production failures into improvements, and carry all of it forward with each new base model."*  
> — **Y Combinator Winter 2027 Requests for Startups ("Own Your Intelligence", Jon Xu)**

---

## 1. The Thesis: Why Renting Intelligence Breaks Down

For most software teams today, building with AI means **renting intelligence**: every user action sends tokens to a third-party frontier API, receives an answer, and pays a recurring bill. That trade-off made sense when frontier proprietary models were years ahead of everything else and fine-tuning smaller models could not close the gap.

That equilibrium has shifted:

1. **Open-weight models have caught up on focused tasks.** Compact models (3B–8B parameters) can now match or beat giant frontier models on narrow, well-defined business workflows—at a fraction of the latency and 95%+ lower token cost—once they are adapted to how a specific business actually works.
2. **Renting creates strategic dependency.** When your core operations rely on an external API, you do not control pricing, latency spikes, rate limits, silent model deprecations, or data governance boundaries. Every prompt you send improves someone else's telemetry rather than compounding your own moat.
3. **Downloading weights is not enough.** A raw open-weight base model does not know your company's refund thresholds, compliance rules, JSON schemas, or domain vocabulary. Out of the box, small base models wrap JSON in markdown fences, hallucinate policy exceptions, and drift on edge cases.

**ForgeIQ** bridges the gap between *downloading raw open weights* and *owning specialized, compounding business intelligence*.

---

## 2. Core Mental Model: The Compounding Intelligence Flywheel

Instead of treating prompts, logs, evals, and fine-tunes as disconnected scripts, ForgeIQ unifies them into a single closed-loop system where every production interaction makes your owned models smarter:

1. **Capture** — Route application traffic through an OpenAI-compatible gateway that logs inputs, outputs, latency, tokens, and Rent-vs.-Own cost savings.
2. **Shield** — Inspect requests and responses in real time through PII and secret-key guardrails (`monitor`, `redact`, or `block`).
3. **Triage & Grade** — Flag production failures, write domain-expert corrections, and run blind A/B preference battles to compute model Elo ratings.
4. **Lock In Evals** — Promote real failures into permanent deterministic and LLM-judge evaluation suites so fixed mistakes never regress.
5. **Compile & Synthesize** — Turn verified passes, expert corrections, and boundary mutations into deduplicated, leakage-free **SFT (ChatML)** and **DPO (chosen/rejected)** datasets.
6. **Train & Carry Forward** — Train owned LoRA checkpoints or local adapters, verify them via **Shadow Replay** and **Eval Gates**, and carry the exact same evals and training knowledge onto every newer base model that releases next.

---

## 3. Deep Dive Into Each Layer

### 3.1 The Gateway & Production Routing Layer
Applications should never hardcode specific model IDs like `qwen2.5-3b-v1` inside application business logic. Instead, applications call a stable **Deployment Route Alias** (for example, `refund-triage-prod`) over a standard OpenAI-compatible chat completions interface (supporting both standard JSON responses and Server-Sent Events streaming).

Behind that single alias, ForgeIQ manages:
- **Primary Model Routing:** Serves traffic using your active owned model at low latency and near-zero marginal cost.
- **Canary Traffic Splitting:** Routes a configurable percentage (0–100%) of live requests to a newly trained candidate or newer base model in production without disrupting the majority of traffic.
- **Automatic Frontier Fallback:** If a local or self-hosted model endpoint fails or times out, traffic transparently fails over to a designated frontier reference model while logging `fallback_used` for reliability tracking.
- **Scoped Gateway Authentication:** Supports `fk_live_` Bearer API keys with SHA-256 hashed storage, per-workflow scoping, request counters, and last-used telemetry.

### 3.2 Real-Time Guardrails & Compliance Shield
Before prompts ever leave your gateway—or before responses return to end users—ForgeIQ scans text against active **Guardrail Policies**:
- Built-in detectors for **customer emails**, **SSNs / tax IDs**, **credit card numbers**, and **API / secret keys**, alongside **custom regex rules** for internal codenames or restricted terms.
- Three enforcement modes per deployment route:
  - **Monitor:** Records policy hits in trace telemetry without altering text.
  - **Redact:** Masks sensitive spans (e.g. `[REDACTED_EMAIL]`, `[REDACTED_SECRET]`) before inference and logging.
  - **Block:** Rejects the request immediately, writes an audit event, and triggers configured alert webhooks.

### 3.3 Prompt & Schema Versioning
In real workflows, model behavior depends on both **weights** and **instructions**. ForgeIQ separates system prompts and output contracts from application code through a versioned **Prompt Registry**:
- Each workflow maintains numbered versions (`v1`, `v2`, `v3`) containing the system prompt, expected JSON output schema, temperature, token budget, and a human changelog.
- Side-by-side **Version Diffing** makes it clear why accuracy changed between prompt iterations.
- When a Deployment Route is linked to an active prompt version, incoming requests without an explicit system message automatically receive the versioned instruction contract.

### 3.4 Production Traces, Failure Clustering & Blind A/B Arena
Raw logs only become valuable when turned into structured signal:
- **Expert Failure Triage:** Every captured (or bulk-imported JSONL) trace can be marked `passed`, `failed`, or `corrected`. When corrected, the domain expert writes the exact target response and tags the failure taxonomy (`policy_violation`, `schema_violation`, `logic_error`, `hallucination`, or `tone_style`).
- **Automated Failure Clustering:** ForgeIQ groups errors by `Workflow × Failure Category × Model` and surfaces **unpromoted gaps**—recurring failure patterns that do not yet have regression coverage in an Eval Suite.
- **Blind A/B Arena & Elo Leaderboard:** Domain experts compare two models anonymously (`Model X` vs. `Model Y`) on real prompts without knowing which model produced which output. Votes update real **Elo ratings** and can automatically convert decisive wins into DPO preference pairs (`chosen` vs. `rejected`) for alignment training.

### 3.5 Deterministic + Judge Evals, Shadow Replay & Promotion Gates
In an owned-model stack, **the Eval Suite is the most durable company asset**—base models come and go, but your evals encode how your business defines correctness.

ForgeIQ evaluates models using composable assertions:
- **Structural & Schema Checks:** `json_valid` (strict raw JSON vs. fence-tolerant), `json_keys` (required fields), and `json_schema` (field-level type enforcement for `string`, `number`, `boolean`, `array`, `object`).
- **Deterministic Business Rules:** `exact_field` (verifies exact enum/boolean/numeric decisions like `decision == "escalate"`), `must_contain`, `must_not_contain`, `regex_match`, and `max_chars`.
- **LLM-as-a-Judge:** Optional rubric-based grading using a designated judge model for subjective quality, tone, or nuanced reasoning checks.

Before any new model checkpoint reaches production, it passes through two safety mechanisms:
1. **Shadow Replay:** Replays recent historical production traces for a workflow through the candidate model and classifies every response as **improved**, **unchanged**, or **regressed** alongside latency deltas.
2. **Eval-Gated Promotion:** Attempting to promote a candidate model to a Deployment Route automatically runs the route's linked Eval Suite. If the candidate scores below the required threshold (e.g., `95%`), promotion is blocked and an alert webhook fires.

### 3.6 Leak-Free Dataset Compilation & Synthetic Distillation
Turning human expertise into training data requires strict hygiene so evaluation scores remain trustworthy:
- **Train / Eval Leakage Guard:** When compiling **SFT (ChatML messages)** and **DPO (prompt / chosen / rejected)** datasets from corrected and golden traces, ForgeIQ hashes and excludes any prompt present in your Eval Suites so models cannot memorize test answers.
- **Synthetic Edge-Case & Distillation Engine:** When a team only has a handful of real examples, ForgeIQ generates boundary-value mutations (varying dollar thresholds, edge conditions, and phrasing) and pairs a strong teacher model's answers against a weak base model's mistakes to produce synthetic SFT and hard-negative DPO pairs.
- **Dataset Quality Audit:** Tracks JSON validity percentage, average assistant response length, workflow distribution, and holdout counts across every compiled dataset.

### 3.7 Training, Local Deployment & Carrying Intelligence Forward
ForgeIQ supports multiple paths to turn compiled data into runnable owned models:
- **Local Adapter Training & Ollama Packaging:** Encodes learned examples into an owned checkpoint and generates an Ollama-ready `Modelfile` that can be pushed directly to a local inference daemon.
- **QLoRA GPU Export:** Produces standalone Unsloth / Hugging Face `trl` QLoRA Python training scripts and ready-to-run Google Colab T4 notebooks pre-populated with your compiled dataset, configurable LoRA rank (`r`), and epoch count.
- **Carry Intelligence Forward Across Base Models:** When a stronger open-weight base model is released, you do not start from scratch. ForgeIQ carries your parent model's learned knowledge, datasets, prompt contracts, and Eval Suites forward onto the new base model (`Qwen 2.5` → `Llama 3.2` → `Qwen 3` → `Gemma 3` → `Mistral`) and benchmarks the new checkpoint side-by-side against its predecessor.

---

## 4. Economics & Governance

Owning intelligence shifts AI from an unpredictable variable API tax to a controllable software asset:
- **Unit Economics:** Comparing rented frontier pricing against compact self-hosted or owned open-weight inference typically reduces per-request token cost by **90%–99%** while cutting tail latency.
- **Tail Latency Telemetry:** Tracks **P50, P95, and P99** response times across workflows so teams spot latency regressions early.
- **Workflow Cost & Error Attribution:** Breaks down request volume, error rates, token consumption, and actual vs. rented-equivalent spend per business workflow.
- **Immutable Audit Stream & Webhooks:** Records key operational events (model creation, trace reviews, dataset compilation, training completion, deployment promotion, and blocked eval gates) and dispatches real-time webhook alerts to external monitoring systems.

---

## 5. Glossary of Key Concepts

- **SFT (Supervised Fine-Tuning):** Teaching a base model *what to output* using verified `(system, user, assistant)` conversation examples.
- **DPO (Direct Preference Optimization):** Teaching a model *what to prefer and what to avoid* using `(prompt, chosen, rejected)` pairs—directly turning production mistakes into alignment signal.
- **QLoRA (Quantized Low-Rank Adaptation):** A memory-efficient fine-tuning method that freezes the base model in 4-bit precision and trains small adapter weights on top, making fine-tuning affordable on a single consumer or cloud GPU.
- **Eval Gate:** An automated quality threshold enforced at deployment time so no candidate model can replace production traffic without passing workflow assertions.
- **Shadow Replay:** Testing a new candidate model against real historical production inputs offline before exposing live users to it.
- **Carry Forward:** Transferring accumulated evals, datasets, and adapter behavior onto a newly released base model so your organizational intelligence compounds over time instead of resetting.
