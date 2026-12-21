# ForgeIQ — Own Your Intelligence

Built for **YC Winter 2027 RFS #1 ("Own Your Intelligence" by Jon Xu)**:
> *"Someone has to turn workflows into evals, expertise into training data, production failures into improvements, and carry all of it forward with each new base model."*

## Production Capabilities
1. **OpenAI-Compatible Gateway (`POST /v1/chat/completions`)** — Supports SSE streaming (`stream: true`), `fk_live_...` API key authentication (`FORGEIQ_REQUIRE_AUTH=1`), deployment route aliases, canary traffic splitting, and automatic fallback to frontier models on upstream errors.
2. **Eval-Gated Deployments (`Deployments`)** — Route production traffic by stable alias (`refund-triage-prod`), and enforce minimum Eval Suite pass rates before promoting candidate models.
3. **Failure Triage & Bulk Log Import (`Traces`)** — Capture live traffic or bulk-import existing `.jsonl` logs, author expert corrections, and promote regressions directly into Eval Suites.
4. **Deterministic + LLM-Judge Eval Matrix (`Eval Matrix`)** — Verify `json_valid`, `json_keys`, `json_schema`, `exact_field`, `must_contain`, `regex_match`, and `llm_judge` across multiple base and owned models side-by-side.
5. **Leak-Free Dataset Compiler & Training (`Datasets & Train`)** — Compile deduplicated SFT (ChatML) & DPO (chosen/rejected) `.jsonl` datasets (excluding eval prompts), export Colab T4 `.ipynb` / `train_lora.py`, push `Modelfile`s directly to local Ollama, and carry intelligence forward onto newer base models.

## Running Locally
1. **Start Backend + Built UI (zero external Python dependencies):**
   ```powershell
   cd backend
   python server.py
   ```
   Open `http://127.0.0.1:8000`.

2. **Build Frontend:**
   ```powershell
   cd frontend
   npm install
   npm run build
   ```

3. **Self-Host with Docker (Clean Production Mode):**
   ```bash
   docker compose up -d --build
   ```
   Runs with `FORGEIQ_SEED=0` and `FORGEIQ_REQUIRE_AUTH=1` backed by persistent volume `forgeiq_data`.

4. **Run Test Suite:**
   ```powershell
   cd backend
   python -m unittest discover -s tests -v
   ```
