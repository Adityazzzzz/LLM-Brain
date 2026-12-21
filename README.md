# ForgeIQ — Own Your Intelligence

Built for **YC Winter 2027 RFS #1 ("Own Your Intelligence" by Jon Xu)**:
> *"Someone has to turn workflows into evals, expertise into training data, production failures into improvements, and carry all of it forward with each new base model."*

## What It Does
1. **Drop-in OpenAI-Compatible Proxy (`POST /v1/chat/completions`)** — Capture live production traces across open-weight base models, owned LoRAs, or local Ollama/vLLM endpoints and track **Rent vs. Own** token savings.
2. **Failure Triage & Expert Corrections** — Flag production failures, record domain-expert corrections, and promote regressions straight into versioned **Eval Suites** with automatic deterministic assertions (`json_valid`, `json_keys`, `exact_field`, `must_contain`).
3. **Leak-Free SFT & DPO Dataset Compiler** — Automatically compiles ChatML **SFT** and chosen/rejected **DPO** `.jsonl` datasets while excluding eval prompts to prevent train/eval leakage.
4. **Free GPU QLoRA & Carry-Forward Benchmarking** — Generates standalone `train_lora.py` scripts and ready-to-run **Google Colab T4 `.ipynb` notebooks** (Unsloth + TRL), and benchmarks intelligence carried onto newer open-weight base models side-by-side.

## Running Locally ($0 Cost)
1. **Start the Backend (Zero external Python dependencies):**
   ```powershell
   cd backend
   python server.py
   ```
   Runs on `http://127.0.0.1:8000` (and serves the built frontend automatically if `frontend/dist` exists).

2. **Frontend Dev / Build:**
   ```powershell
   cd frontend
   npm install
   npm run build   # or npm run dev for hot reload on :5173
   ```

3. **Run Backend Tests:**
   ```powershell
   cd backend
   python -m unittest discover -s tests -v
   ```
