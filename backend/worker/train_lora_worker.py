#!/usr/bin/env python3
"""
OpenForge Controlled PyTorch + Hugging Face Transformers + PEFT LoRA Worker.

Executes bounded fine-tuning runs against validated CSV, JSONL, or Parquet datasets
and emits structured JSONL progress, logs, evaluation metrics, and adapter checkpoints.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import signal
import sys
import time
from pathlib import Path

STOP_REQUESTED = False


def _handle_sigterm(_signum, _frame):
    global STOP_REQUESTED
    STOP_REQUESTED = True


signal.signal(signal.SIGTERM, _handle_sigterm)
signal.signal(signal.SIGINT, _handle_sigterm)


def emit(event_type: str, **payload) -> None:
    record = {"event": event_type, "ts": time.time(), **payload}
    print(json.dumps(record, ensure_ascii=False), flush=True)


def load_rows_from_file(dataset_path: Path, max_rows: int) -> list[dict]:
    ext = dataset_path.suffix.lower()
    rows: list[dict] = []
    if ext in {".jsonl", ".ndjson"}:
        with dataset_path.open("r", encoding="utf-8") as f:
            for line in f:
                raw = line.strip()
                if not raw:
                    continue
                rows.append(json.loads(raw))
                if len(rows) >= max_rows:
                    break
    elif ext == ".csv":
        with dataset_path.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                rows.append(dict(row))
                if len(rows) >= max_rows:
                    break
    elif ext == ".parquet":
        import pyarrow.parquet as pq  # type: ignore

        table = pq.read_table(dataset_path)
        for item in table.to_pylist():
            rows.append(item)
            if len(rows) >= max_rows:
                break
    else:
        raise ValueError(f"Unsupported dataset format: {ext}")
    return rows


def format_training_text(row: dict) -> str:
    if isinstance(row.get("messages"), list):
        parts = []
        for msg in row["messages"]:
            if isinstance(msg, dict):
                role = str(msg.get("role", "user")).strip()
                content = str(msg.get("content", "")).strip()
                parts.append(f"<|{role}|>\n{content}")
        return "\n".join(parts).strip()

    instruction = str(row.get("instruction") or row.get("prompt") or "").strip()
    inp = str(row.get("input") or "").strip()
    output = str(row.get("output") or row.get("chosen") or row.get("response") or "").strip()
    if instruction or output:
        if inp:
            return f"### Instruction:\n{instruction}\n\n### Input:\n{inp}\n\n### Response:\n{output}"
        return f"### Instruction:\n{instruction}\n\n### Response:\n{output}"
    if "text" in row:
        return str(row["text"])
    return json.dumps(row, ensure_ascii=False)


def main() -> int:
    parser = argparse.ArgumentParser(description="OpenForge PyTorch PEFT LoRA Worker")
    parser.add_argument("--job-id", required=True)
    parser.add_argument("--base-model", required=True)
    parser.add_argument("--dataset-path", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--method", choices=["LoRA", "QLoRA"], default="LoRA")
    parser.add_argument("--lora-r", type=int, default=16)
    parser.add_argument("--lora-alpha", type=int, default=32)
    parser.add_argument("--lora-dropout", type=float, default=0.05)
    parser.add_argument("--target-modules", default="q_proj,v_proj")
    parser.add_argument("--epochs", type=int, default=1)
    parser.add_argument("--max-steps", type=int, default=50)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--grad-accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=2e-4)
    parser.add_argument("--max-seq-length", type=int, default=512)
    parser.add_argument("--eval-split", type=float, default=0.1)
    parser.add_argument("--max-rows", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    # Controlled hard safety clamps
    args.epochs = max(1, min(10, args.epochs))
    args.max_steps = max(1, min(2000, args.max_steps))
    args.lora_r = max(2, min(64, args.lora_r))
    args.max_seq_length = max(64, min(4096, args.max_seq_length))

    dataset_path = Path(args.dataset_path).resolve()
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    emit("log", level="info", message=f"Starting worker for job {args.job_id} on PID {os.getpid()}")

    try:
        import torch  # type: ignore
        from peft import LoraConfig, TaskType, get_peft_model  # type: ignore
        from torch.utils.data import DataLoader, Dataset  # type: ignore
        from transformers import AutoModelForCausalLM, AutoTokenizer  # type: ignore
    except ImportError as exc:
        emit(
            "error",
            message=f"Required ML dependencies missing on compute worker: {exc}. Install torch, transformers, peft.",
        )
        return 2

    device = "cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
    emit("log", level="info", message=f"PyTorch {torch.__version__} initialized on device: {device}")

    torch.manual_seed(args.seed)
    rows = load_rows_from_file(dataset_path, max_rows=args.max_rows)
    if len(rows) < 2:
        emit("error", message="Dataset must contain at least 2 valid rows to create train/eval splits.")
        return 3

    texts = [format_training_text(r) for r in rows]
    split_idx = max(1, int(len(texts) * (1.0 - max(0.05, min(0.4, args.eval_split)))))
    train_texts = texts[:split_idx]
    eval_texts = texts[split_idx:] or texts[-1:]
    emit("log", level="info", message=f"Loaded {len(texts)} examples (train={len(train_texts)}, eval={len(eval_texts)})")

    emit("log", level="info", message=f"Loading tokenizer and base model '{args.base_model}'...")
    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    dtype = torch.bfloat16 if device == "cuda" and torch.cuda.is_bf16_supported() else torch.float32
    model = AutoModelForCausalLM.from_pretrained(args.base_model, torch_dtype=dtype)

    target_modules = [m.strip() for m in args.target_modules.split(",") if m.strip()]
    lora_cfg = LoraConfig(
        task_type=TaskType.CAUSAL_LM,
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=args.lora_dropout,
        target_modules=target_modules,
    )
    model = get_peft_model(model, lora_cfg)
    model.to(device)

    trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
    total_params = sum(p.numel() for p in model.parameters())
    trainable_pct = round((trainable_params / max(1, total_params)) * 100.0, 4)
    emit(
        "params",
        trainable_params=trainable_params,
        total_params=total_params,
        trainable_pct=trainable_pct,
        device=device,
    )

    class TextDataset(Dataset):
        def __init__(self, samples: list[str]):
            enc = tokenizer(
                samples,
                truncation=True,
                padding="max_length",
                max_length=args.max_seq_length,
                return_tensors="pt",
            )
            self.input_ids = enc["input_ids"]
            self.attention_mask = enc["attention_mask"]

        def __len__(self) -> int:
            return self.input_ids.size(0)

        def __getitem__(self, idx: int):
            ids = self.input_ids[idx]
            return {
                "input_ids": ids,
                "attention_mask": self.attention_mask[idx],
                "labels": ids.clone(),
            }

    train_loader = DataLoader(TextDataset(train_texts), batch_size=max(1, args.batch_size), shuffle=True)
    eval_loader = DataLoader(TextDataset(eval_texts), batch_size=max(1, args.batch_size), shuffle=False)

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr)
    global_step = 0
    total_planned_steps = min(args.max_steps, args.epochs * max(1, len(train_loader)))

    model.train()
    for epoch in range(1, args.epochs + 1):
        for step_in_epoch, batch in enumerate(train_loader):
            if STOP_REQUESTED:
                emit("cancelled", global_step=global_step, message="Training cancelled by user signal.")
                return 0
            if global_step >= total_planned_steps:
                break

            batch = {k: v.to(device) for k, v in batch.items()}
            outputs = model(**batch)
            loss = outputs.loss / max(1, args.grad_accum)
            loss.backward()

            if (step_in_epoch + 1) % max(1, args.grad_accum) == 0 or (step_in_epoch + 1) == len(train_loader):
                grad_norm = float(torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0))
                optimizer.step()
                optimizer.zero_grad()
                global_step += 1

                train_loss = float(outputs.loss.detach().cpu().item())
                progress_pct = round((global_step / max(1, total_planned_steps)) * 100.0, 1)
                emit(
                    "metric",
                    epoch=epoch,
                    step=global_step,
                    total_steps=total_planned_steps,
                    progress_pct=progress_pct,
                    train_loss=round(train_loss, 4),
                    grad_norm=round(grad_norm, 4),
                    learning_rate=args.lr,
                )

                if global_step % max(1, total_planned_steps // 2) == 0 or global_step == total_planned_steps:
                    ckpt_name = f"checkpoint-{global_step}"
                    ckpt_dir = output_dir / ckpt_name
                    ckpt_dir.mkdir(parents=True, exist_ok=True)
                    model.save_pretrained(ckpt_dir)
                    tokenizer.save_pretrained(ckpt_dir)
                    emit("checkpoint", name=ckpt_name, step=global_step, path=str(ckpt_dir))

        if global_step >= total_planned_steps:
            break

    # Final evaluation pass
    model.eval()
    eval_losses = []
    with torch.no_grad():
        for batch in eval_loader:
            batch = {k: v.to(device) for k, v in batch.items()}
            out = model(**batch)
            eval_losses.append(float(out.loss.detach().cpu().item()))

    eval_loss = round(sum(eval_losses) / max(1, len(eval_losses)), 4)
    perplexity = round(math.exp(min(20.0, eval_loss)), 3)
    eval_payload = {
        "eval_loss": eval_loss,
        "perplexity": perplexity,
        "global_step": global_step,
        "trainable_params": trainable_params,
        "total_params": total_params,
        "trainable_pct": trainable_pct,
        "device": device,
    }
    (output_dir / "eval_results.json").write_text(json.dumps(eval_payload, indent=2), encoding="utf-8")
    emit("completed", **eval_payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
