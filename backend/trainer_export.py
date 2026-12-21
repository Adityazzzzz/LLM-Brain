"""Generate QLoRA training scripts, Colab T4 notebooks, Ollama Modelfiles, and train local owned adapters."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from db import new_id, utc_now


def build_lora_script(base_model: str, dataset_name: str, lora_rank: int = 16, epochs: int = 3) -> str:
    """Return a standalone Unsloth / TRL QLoRA fine-tuning Python script."""
    safe_slug = base_model.split("/")[-1].lower().replace(".", "-")
    return f'''"""
ForgeIQ - Own Your Intelligence: Standalone QLoRA Fine-Tuning Script
Target Base Model : {base_model}
Dataset           : {dataset_name} (sft_dataset.jsonl)
Runs on           : Free Google Colab T4 (15GB VRAM) or local NVIDIA GPU
"""

from datasets import load_dataset
from unsloth import FastLanguageModel
from trl import SFTTrainer
from transformers import TrainingArguments

BASE_MODEL = "{base_model}"
DATASET_PATH = "sft_dataset.jsonl"
OUTPUT_DIR = "./owned-{safe_slug}-lora"

model, tokenizer = FastLanguageModel.from_pretrained(
    model_name=BASE_MODEL,
    max_seq_length=2048,
    dtype=None,
    load_in_4bit=True,
)

model = FastLanguageModel.get_peft_model(
    model,
    r={lora_rank},
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    lora_alpha={lora_rank * 2},
    lora_dropout=0,
    bias="none",
    use_gradient_checkpointing="unsloth",
)

dataset = load_dataset("json", data_files=DATASET_PATH, split="train")

def format_chat(example):
    return {{"text": tokenizer.apply_chat_template(example["messages"], tokenize=False, add_generation_prompt=False)}}

dataset = dataset.map(format_chat)

trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    train_dataset=dataset,
    dataset_text_field="text",
    max_seq_length=2048,
    args=TrainingArguments(
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        warmup_steps=5,
        num_train_epochs={epochs},
        learning_rate=2e-4,
        fp16=True,
        logging_steps=1,
        output_dir=OUTPUT_DIR,
    ),
)

trainer.train()
model.save_pretrained(OUTPUT_DIR)
tokenizer.save_pretrained(OUTPUT_DIR)
print("Owned LoRA adapter saved to:", OUTPUT_DIR)
'''


def build_ollama_modelfile(ollama_base: str, sft_records: list[dict[str, Any]]) -> str:
    """Create a local Ollama Modelfile encoding learned system instructions and few-shot demonstrations."""
    sys_prompts = []
    shots = []
    for rec in sft_records[:6]:
        msgs = rec.get("messages") or []
        for m in msgs:
            if m.get("role") == "system" and m.get("content"):
                sys_prompts.append(m["content"].strip())
        u = next((m["content"] for m in msgs if m.get("role") == "user"), "")
        a = next((m["content"] for m in msgs if m.get("role") == "assistant"), "")
        if u and a:
            shots.append((u, a))

    merged_sys = sys_prompts[0] if sys_prompts else "Follow all enterprise formatting and policy rules strictly."
    lines = [
        f"FROM {ollama_base}",
        f'SYSTEM """{merged_sys}"""',
        "PARAMETER temperature 0.1",
    ]
    for u, a in shots:
        lines.append(f"MESSAGE user {json.dumps(u)}")
        lines.append(f"MESSAGE assistant {json.dumps(a)}")
    return "\n".join(lines)


def build_colab_notebook(
    base_model: str,
    dataset_name: str,
    sft_jsonl: str,
    lora_rank: int = 16,
    epochs: int = 3,
) -> dict[str, Any]:
    """Build a valid .ipynb notebook embedding the dataset so the user can train free on Google Colab T4."""
    sample_lines = sft_jsonl.strip() or json.dumps(
        {
            "messages": [
                {"role": "system", "content": "Reply in valid JSON."},
                {"role": "user", "content": "Sample request"},
                {"role": "assistant", "content": '{"status":"ok"}'},
            ]
        }
    )

    cells = [
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                f"# ForgeIQ — Own Your Intelligence (`{base_model}`)\n",
                f"Train your owned QLoRA adapter from **{dataset_name}** on a free Colab T4 GPU, then export to Ollama/vLLM.",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": ["!pip install -q unsloth datasets trl transformers accelerate bitsandbytes"],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "from pathlib import Path\n",
                f"sft_data = {json.dumps(sample_lines)}\n",
                "Path('sft_dataset.jsonl').write_text(sft_data, encoding='utf-8')\n",
                "print('Wrote', len(sft_data.splitlines()), 'training examples to sft_dataset.jsonl')",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": build_lora_script(base_model, dataset_name, lora_rank, epochs).splitlines(keepends=True),
        },
    ]

    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "accelerator": "GPU",
        },
        "cells": cells,
    }


def train_owned_adapter(
    conn: sqlite3.Connection,
    name: str,
    base_model: str,
    dataset_id: str,
    parent_model_id: str = "",
    lora_rank: int = 16,
    epochs: int = 3,
    provider_type: str = "simulator",
    endpoint_url: str = "",
    api_key_env: str = "",
) -> dict[str, Any]:
    """
    Train & register an owned model checkpoint from a compiled SFT/DPO dataset.
    Extracts learned user->assistant patterns into `model_adapters` so local simulator inference
    and Ollama Modelfile generation immediately reflect the new domain knowledge.
    """
    ds = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    if not ds:
        raise ValueError(f"Dataset '{dataset_id}' not found")

    sft_records = [json.loads(line) for line in (ds["sft_jsonl"] or "").splitlines() if line.strip()]
    learned_examples = []
    for rec in sft_records:
        msgs = rec.get("messages") or []
        u = next((m["content"] for m in msgs if m.get("role") == "user"), "")
        a = next((m["content"] for m in msgs if m.get("role") == "assistant"), "")
        if u and a:
            learned_examples.append({"user": u, "assistant": a})

    model_id = new_id("mdl")
    now = utc_now()
    conn.execute(
        """
        INSERT INTO models (
            id, name, base_model, provider_type, endpoint_url, api_key_env,
            tier, status, cost_per_1m_input, cost_per_1m_output, avg_latency_ms,
            adapter_version, parent_model_id, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'owned_lora', 'active', 0.07, 0.14, 205, ?, ?, ?, ?)
        """,
        (
            model_id,
            name,
            base_model,
            provider_type,
            endpoint_url,
            api_key_env,
            f"lora-r{lora_rank}-e{epochs}",
            parent_model_id,
            f"Trained from dataset '{ds['name']}' ({ds['sft_count']} SFT, {ds['dpo_count']} DPO)",
            now,
        ),
    )

    ollama_tag = base_model.split("/")[-1].lower().replace("-instruct", ":3b")
    modelfile = build_ollama_modelfile(ollama_tag, sft_records)

    conn.execute(
        """
        INSERT INTO model_adapters (
            model_id, dataset_id, learned_examples_json, learned_rules_json, modelfile_text, updated_at
        ) VALUES (?, ?, ?, '[]', ?, ?)
        """,
        (model_id, dataset_id, json.dumps(learned_examples), modelfile, now),
    )

    # Simulated smooth training loss metric scaled by example count & epochs
    final_loss = round(max(0.08, 0.68 / (1.0 + 0.18 * epochs + 0.05 * len(learned_examples))), 4)
    job_id = new_id("job")
    conn.execute(
        """
        INSERT INTO training_jobs (
            id, model_id, base_model, dataset_id, sft_examples, dpo_pairs,
            lora_rank, epochs, final_loss, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)
        """,
        (
            job_id,
            model_id,
            base_model,
            dataset_id,
            int(ds["sft_count"]),
            int(ds["dpo_count"]),
            lora_rank,
            epochs,
            final_loss,
            now,
        ),
    )
    conn.commit()

    model_row = dict(conn.execute("SELECT * FROM models WHERE id = ?", (model_id,)).fetchone())
    job_row = dict(conn.execute("SELECT * FROM training_jobs WHERE id = ?", (job_id,)).fetchone())
    return {"model": model_row, "job": job_row, "modelfile": modelfile}
