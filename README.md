# OpenForge AI Platform

> **GitHub Repository Description (About):**  
> Full-stack AI infrastructure workbench featuring a 105+ model Model Hub, Prompt Engineering Studio, Dataset & LoRA Fine-Tuning Studio, Deployment & Inference API Gateway, and Ollama Runtime manager.

---

## Overview

**OpenForge AI Platform** is an end-to-end developer workbench for managing open-weights models, engineering prompts, preparing datasets, running controlled LoRA fine-tuning jobs, and serving authenticated inference endpoints.

### Core Modules

- **AI Model Hub (`105+` Repositories)**
  - Search and filter models by provider/namespace, modality (`chat`, `code`, `reasoning`, `vision`, `embedding`), capability, format (`GGUF`, `Safetensors`, `ONNX`, `PyTorch`, `LoRA`), parameter count, and context length.
  - Create repositories, manage versions, publish Hugging Face-compatible model cards (`README.md`, `config.json`, `tokenizer_config.json`, `Modelfile.txt`), verify SPDX licenses, star/bookmark models, enforce storage quotas, and run static artifact safety scanning (`.gguf`, `.safetensors`, `.onnx`, pickle opcode inspection) with safety reporting.
- **Prompt Engineering Studio & Live Playground**
  - Dual-pane prompt editor with system/user templates, `{{variable}}` interpolation, token estimation, temperature/context controls, version history, JSON import/export, community sharing, and side-by-side multi-model evaluation against live connected models (Gemini API and Ollama).
- **Dataset & LoRA Fine-Tuning Studio**
  - Upload and preview `CSV`, `JSONL`, and `Parquet` datasets, validate schema/token distribution, manage dataset versions, and launch controlled PyTorch / Hugging Face Transformers + PEFT LoRA training jobs with live logs, loss metrics, and checkpoint exports.
- **Model Deployment & Inference API Gateway**
  - Deploy verified models to isolated runtime containers (`Ollama` / `vLLM`), issue scoped API keys (`of_...`), enforce rate limits and monthly token quotas, track latency (`P95 TTFT`, `tok/s`) and request logs, and query OpenAI-compatible endpoints (`/v1/deployments/:slug/chat/completions`) with Python & JavaScript SDK examples.
- **Local Ollama Runtime**
  - Inspect loaded models, pull checkpoints, tune runtime parameters (`num_ctx`, `temperature`, `keep_alive`), and stream chat directly against a connected local Ollama daemon.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, `react-markdown` + `highlight.js`
- **App Server & API Gateway:** Node.js, Express, `tsx`, `@google/genai`
- **Optional Python Backend & Training Worker (`backend/`):** FastAPI, SQLAlchemy, Alembic, PostgreSQL, PyTorch, Hugging Face `transformers` / `peft`

---

## Installation & Setup

### Prerequisites

- **Node.js** `22.12+` and **Bun** `1.4+` (the repository includes a Bun lockfile)
- *(Optional)* **Ollama** running locally on `http://127.0.0.1:11434` for local model inference
- *(Optional)* **Gemini API Key** (`GEMINI_API_KEY`) for cloud Gemini model testing in Prompt Studio / Playground
- *(Optional)* **Python 3.10+** for running real LoRA fine-tuning jobs or the standalone FastAPI backend in `backend/`

### 1. Clone the Repository

```bash
git clone https://github.com/<your-username>/<your-repo-name>.git
cd <your-repo-name>
```

### 2. Install Dependencies

```bash
bun install --frozen-lockfile
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials and runtime settings:

```bash
cp .env.example .env
```

Key environment variables in `.env`:

```env
# Optional: Gemini API key for server-side Gemini testing
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# Base URL where the app is hosted
APP_URL="http://localhost:3000"

# Local/isolated serving runtimes
OLLAMA_BASE_URL="http://127.0.0.1:11434"
VLLM_BASE_URL=""
OLLAMA_ENFORCE_ALLOWLIST="true"
OLLAMA_ALLOWED_MODELS="llama3.2:1b,llama3.2:3b,llama3.1:8b,qwen2.5-coder:7b,qwen2.5-coder:14b,deepseek-r1:8b,deepseek-r1:14b,mistral:7b,nomic-embed-text:latest"

# Controlled Fine-Tuning Compute Worker
TRAINING_WORKER_URL=""
TRAINING_PYTHON_BIN="python3"
TRAINING_MAX_CONCURRENT_JOBS="1"
TRAINING_MAX_EPOCHS="10"
TRAINING_MAX_STEPS="2000"
TRAINING_MAX_RUNTIME_SECONDS="1800"
```

### 4. Start the Development Server

```bash
bun run dev
```

The application and Express API server will start on **`http://localhost:3000`**.

### 5. Build & Run in Production

```bash
bun run build
bun run start
```

### 6. Type-Check / Lint

```bash
bun run lint
```

## GitHub Pages Deployment

The GitHub Actions workflow builds and publishes the frontend to:
https://heisenberg-0101.github.io/Open-Source-AI-Model/

GitHub Pages is static hosting; it does not run the Express API server, database, Ollama runtime, or training worker. Those API-backed features require the server and any required services to be deployed separately. For the complete application, use the production setup above on a Node.js host.

---

## Optional: Local Ollama & Python Training Worker

### Connect Ollama

```bash
ollama serve
ollama pull qwen2.5-coder:7b
ollama pull llama3.2:3b
```

### Install Training Worker / FastAPI Backend (`backend/`)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-worker.txt
```

For the standalone FastAPI + PostgreSQL service, see [`backend/README.md`](./backend/README.md).
