export type ArchitectureSectionId =
  | 'system'
  | 'frontend-backend'
  | 'database'
  | 'api'
  | 'auth'
  | 'inference'
  | 'storage'
  | 'security'
  | 'roadmap';

export interface TopologyNode {
  id: string;
  name: string;
  layer: 'Edge & Client' | 'Control Plane' | 'Data & State' | 'Compute & AI' | 'Storage';
  technology: string;
  port: string;
  protocol: string;
  responsibility: string;
  scalingStrategy: string;
  failureMitigation: string;
  connectsTo: string[];
}

export interface ApiEndpointSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  plane: 'Control Plane' | 'Inference Data Plane' | 'Local Ollama Bridge';
  auth: string;
  rateLimit: string;
  summary: string;
  requestExample?: string;
  responseExample: string;
}

export interface RbacRow {
  capability: string;
  viewer: boolean;
  developer: boolean;
  maintainer: boolean;
  admin: boolean;
}

export interface RoadmapPhase {
  phase: string;
  timeline: string;
  objective: string;
  deliverables: string[];
  exitCriteria: string;
  keyRisks: string;
}

export const ARCHITECTURE_SECTIONS: Array<{
  id: ArchitectureSectionId;
  index: string;
  title: string;
  shortTitle: string;
  summary: string;
}> = [
  {
    id: 'system',
    index: '01',
    title: 'Complete System Architecture',
    shortTitle: 'System Topology',
    summary:
      'End-to-end control plane and data plane topology uniting Next.js, FastAPI, PostgreSQL, Redis, Ollama, vLLM, S3, and Docker.',
  },
  {
    id: 'frontend-backend',
    index: '02',
    title: 'Frontend & Backend Architecture',
    shortTitle: 'App & API Layers',
    summary:
      'Next.js App Router modular workspace paired with an async FastAPI clean-architecture backend and worker fleet.',
  },
  {
    id: 'database',
    index: '03',
    title: 'PostgreSQL Database Schema',
    shortTitle: 'Database Schema',
    summary:
      'Normalized relational schema for models, GGUF/Safetensors artifacts, prompt versions, datasets, fine-tuning jobs, and API usage.',
  },
  {
    id: 'api',
    index: '04',
    title: 'API & Streaming Architecture',
    shortTitle: 'API Contracts',
    summary:
      'Versioned REST control plane, OpenAI-compatible /v1 inference endpoints, and SSE token streaming contracts.',
  },
  {
    id: 'auth',
    index: '05',
    title: 'Authentication & RBAC Architecture',
    shortTitle: 'Auth & RBAC',
    summary:
      'RS256 JWT sessions with Redis refresh rotation, OAuth2 PKCE, SHA-256 scoped API tokens, and multi-tenant RBAC.',
  },
  {
    id: 'inference',
    index: '06',
    title: 'AI Inference Architecture',
    shortTitle: 'Inference Engine',
    summary:
      'Unified runtime adapter supporting Ollama local/node scheduling initially and zero-rewrite migration to vLLM PagedAttention.',
  },
  {
    id: 'storage',
    index: '07',
    title: 'S3 Object Storage & CAS Architecture',
    shortTitle: 'Storage & CAS',
    summary:
      'Content-addressable SHA-256 weight deduplication, multipart presigned transfers, and edge-cached dataset/checkpoint buckets.',
  },
  {
    id: 'security',
    index: '08',
    title: 'Security & Isolation Architecture',
    shortTitle: 'Security Posture',
    summary:
      'Safetensors verification, pickle quarantine, sandboxed fine-tuning containers, envelope encryption, and audit trails.',
  },
  {
    id: 'roadmap',
    index: '09',
    title: 'Production Development Roadmap',
    shortTitle: 'Roadmap',
    summary:
      'Four-phase engineering execution plan from local-first MVP to multi-node vLLM serving and enterprise governance.',
  },
];

export const TOPOLOGY_NODES: TopologyNode[] = [
  {
    id: 'nextjs-web',
    name: 'Next.js Web Console',
    layer: 'Edge & Client',
    technology: 'Next.js 15 · TypeScript · Tailwind CSS',
    port: '3000',
    protocol: 'HTTPS / SSE',
    responsibility:
      'Renders Model Hub, Chat Playground, Prompt Studio, Dataset Explorer, and Deployment dashboards via React Server Components and streaming BFF routes.',
    scalingStrategy:
      'Stateless container replicas behind Nginx/Cloudflare CDN; static assets cached at edge.',
    failureMitigation:
      'Graceful SSE reconnect with exponential backoff; direct browser-to-localhost fallback for local Ollama execution.',
    connectsTo: ['api-gateway', 'ollama-local'],
  },
  {
    id: 'cli-sdk',
    name: 'OpenForge CLI & SDKs',
    layer: 'Edge & Client',
    technology: 'Python / TypeScript / Go CLI',
    port: '443',
    protocol: 'HTTPS / OpenAI REST',
    responsibility:
      'Provides `forge pull`, `forge push`, `forge run`, and OpenAI-compatible SDK clients for programmatic inference and artifact uploads.',
    scalingStrategy:
      'Direct presigned S3 transfers bypass the API tier so multi-gigabyte weight uploads never bottleneck FastAPI.',
    failureMitigation:
      'Resumable multipart upload checkpoints and SHA-256 chunk verification.',
    connectsTo: ['api-gateway', 's3-storage'],
  },
  {
    id: 'api-gateway',
    name: 'FastAPI Control & Inference Gateway',
    layer: 'Control Plane',
    technology: 'Python 3.12 · FastAPI · Uvicorn · Pydantic v2',
    port: '8000',
    protocol: 'HTTP/2 · REST · SSE',
    responsibility:
      'Owns authentication, RBAC, model/dataset registry CRUD, prompt versioning, API key metering, and inference routing across Ollama and vLLM backends.',
    scalingStrategy:
      'Horizontal stateless worker pods with Gunicorn/Uvicorn; async connection pooling via asyncpg and httpx.',
    failureMitigation:
      'Circuit breakers on downstream GPU runtimes, Redis token-bucket rate limits, and idempotency keys on job creation.',
    connectsTo: ['postgres-db', 'redis-bus', 's3-storage', 'ollama-cluster', 'vllm-cluster'],
  },
  {
    id: 'worker-fleet',
    name: 'Async Fine-Tuning & Artifact Workers',
    layer: 'Control Plane',
    technology: 'ARQ / Celery · PyTorch · PEFT · Unsloth',
    port: 'N/A (Queue Consumer)',
    protocol: 'Redis Streams / S3',
    responsibility:
      'Executes LoRA/QLoRA fine-tuning jobs, GGUF quantization pipelines, Safetensors/Pickle security scans, and dataset Parquet conversions.',
    scalingStrategy:
      'Autoscaled GPU worker nodes consuming Redis Streams consumer groups based on queue lag.',
    failureMitigation:
      'Checkpoint persistence to S3 every N steps; dead-letter queue for OOM/CUDA faults with automatic retry.',
    connectsTo: ['redis-bus', 'postgres-db', 's3-storage'],
  },
  {
    id: 'postgres-db',
    name: 'PostgreSQL Metadata Store',
    layer: 'Data & State',
    technology: 'PostgreSQL 16 · pgvector · asyncpg',
    port: '5432',
    protocol: 'TCP / TLS',
    responsibility:
      'System of record for users, orgs, models, artifact manifests, prompt revisions, dataset metadata, fine-tuning runs, deployments, and usage ledgers.',
    scalingStrategy:
      'PgBouncer transaction pooling, read replicas for hub discovery queries, and monthly range partitioning on inference_logs.',
    failureMitigation:
      'Continuous WAL archiving to S3, automated PITR snapshots, and synchronous standby failover.',
    connectsTo: [],
  },
  {
    id: 'redis-bus',
    name: 'Redis Cache, Rate Limiter & Queue',
    layer: 'Data & State',
    technology: 'Redis 7 · Lua Scripts · Redis Streams',
    port: '6379',
    protocol: 'RESP3 / TLS',
    responsibility:
      'Stores JWT refresh token allowlists, API key rate-limit buckets, model warm-state registry, inference response cache, and fine-tuning job queues.',
    scalingStrategy:
      'Redis Sentinel for HA or Redis Cluster sharded by tenant/model key hash.',
    failureMitigation:
      'AOF + RDB persistence for job queues; fail-open/degraded policy for non-critical read caches.',
    connectsTo: [],
  },
  {
    id: 'ollama-local',
    name: 'Local Ollama Daemon (Developer Node)',
    layer: 'Compute & AI',
    technology: 'Ollama · llama.cpp · GGUF',
    port: '11434',
    protocol: 'HTTP / NDJSON Stream',
    responsibility:
      'Runs quantized GGUF weights locally on developer workstations (Apple Silicon, CUDA, ROCm, CPU) with zero cloud egress.',
    scalingStrategy:
      'Single-node GPU/unified-memory execution with automatic layer offloading and keep_alive eviction.',
    failureMitigation:
      'Pull verification against hub SHA-256 digest; local Modelfile fallback.',
    connectsTo: ['s3-storage'],
  },
  {
    id: 'ollama-cluster',
    name: 'Managed Ollama Worker Pool (MVP)',
    layer: 'Compute & AI',
    technology: 'Docker + NVIDIA Runtime · Ollama',
    port: '11434',
    protocol: 'Internal mTLS HTTP',
    responsibility:
      'Serves initial hosted inference endpoints and playground requests on dedicated GPU containers managed by FastAPI scheduler.',
    scalingStrategy:
      'Model-affinity routing tracked in Redis; horizontal container replicas per hot model.',
    failureMitigation:
      'Health probes on `/api/tags`, automatic container recycle on VRAM fragmentation.',
    connectsTo: ['s3-storage'],
  },
  {
    id: 'vllm-cluster',
    name: 'vLLM High-Throughput Engine (Phase 4)',
    layer: 'Compute & AI',
    technology: 'vLLM · PagedAttention · OpenAI API',
    port: '8001',
    protocol: 'Internal HTTP / gRPC',
    responsibility:
      'Future scale-out serving tier providing continuous batching, tensor parallelism, FP8/AWQ quantization, and multi-LoRA adapter multiplexing.',
    scalingStrategy:
      'Kubernetes/Ray Serve autoscaling driven by KV-cache utilization and TTFT latency SLOs.',
    failureMitigation:
      'Zero-downtime blue/green weight swaps and FastAPI backend adapter fallback to Ollama pool.',
    connectsTo: ['s3-storage'],
  },
  {
    id: 's3-storage',
    name: 'S3-Compatible Object Storage & CAS',
    layer: 'Storage',
    technology: 'MinIO (Local) / AWS S3 / Cloudflare R2',
    port: '9000 / 443',
    protocol: 'S3 HTTPS API',
    responsibility:
      'Persists deduplicated model weight blobs (GGUF, Safetensors), dataset Parquet/JSONL shards, LoRA checkpoints, and audit exports.',
    scalingStrategy:
      'Direct-to-client presigned URLs + CloudFront/CDN range-request caching for fast `ollama pull`.',
    failureMitigation:
      'Object versioning, bucket lifecycle policies for orphan blobs, and cross-region replication.',
    connectsTo: [],
  },
];

export const DOCKER_COMPOSE_SPEC = `services:
  postgres:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_DB: openforge
      POSTGRES_USER: openforge
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U openforge"]
      interval: 5s
      retries: 5

  redis:
    image: redis:7.2-alpine
    command: ["redis-server", "--appendonly", "yes", "--requirepass", "\${REDIS_PASSWORD}"]
    volumes:
      - redis_data:/data

  minio:
    image: minio/minio:RELEASE.2025-01-20T14-49-07Z
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: \${S3_ACCESS_KEY}
      MINIO_ROOT_PASSWORD: \${S3_SECRET_KEY}
    ports:
      - "9000:9000"
      - "9001:9001"
    volumes:
      - minio_data:/data

  ollama:
    image: ollama/ollama:0.5.7
    ports:
      - "11434:11434"
    volumes:
      - ollama_models:/root/.ollama
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]

  api:
    build:
      context: ./backend
      dockerfile: Dockerfile
    environment:
      DATABASE_URL: postgresql+asyncpg://openforge:\${POSTGRES_PASSWORD}@postgres:5432/openforge
      REDIS_URL: redis://:\${REDIS_PASSWORD}@redis:6379/0
      S3_ENDPOINT: http://minio:9000
      OLLAMA_BASE_URL: http://ollama:11434
      INFERENCE_BACKEND: ollama
    ports:
      - "8000:8000"
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_started

  worker:
    build:
      context: ./backend
      dockerfile: Dockerfile.worker
    command: ["arq", "app.workers.main.WorkerSettings"]
    environment:
      DATABASE_URL: postgresql+asyncpg://openforge:\${POSTGRES_PASSWORD}@postgres:5432/openforge
      REDIS_URL: redis://:\${REDIS_PASSWORD}@redis:6379/0
      S3_ENDPOINT: http://minio:9000
    depends_on:
      - redis
      - postgres

  web:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    environment:
      NEXT_PUBLIC_API_URL: http://localhost:8000
      INTERNAL_API_URL: http://api:8000
    ports:
      - "3000:3000"
    depends_on:
      - api

volumes:
  pg_data:
  redis_data:
  minio_data:
  ollama_models:`;

export const FRONTEND_TREE_SPEC = `frontend/
├── src/
│   ├── app/
│   │   ├── (marketing)/page.tsx              # Public Hub landing & trending models
│   │   ├── (workspace)/
│   │   │   ├── models/                       # Model Discovery, Cards, Quant Matrix
│   │   │   ├── playground/                   # Multi-turn SSE Chat & Local Ollama bridge
│   │   │   ├── prompts/                      # Prompt Studio, Jinja/Mustache vars, A/B eval
│   │   │   ├── datasets/                     # Parquet/JSONL preview & schema linter
│   │   │   ├── fine-tuning/                  # LoRA/QLoRA job builder & loss telemetry
│   │   │   ├── deployments/                  # Endpoint autoscaling & vLLM/Ollama routing
│   │   │   └── settings/api-keys/            # Scoped API token issuance & usage quotas
│   │   └── api/
│   │       └── inference/stream/route.ts     # Next.js BFF SSE proxy (hides session cookies)
│   ├── components/
│   │   ├── hub/                              # ModelCard, QuantTable, ModelfileViewer
│   │   ├── playground/                       # StreamRenderer, ParameterRail, OllamaProbe
│   │   └── ui/                               # Design-system primitives
│   ├── lib/
│   │   ├── api-client.ts                     # Typed fetch wrapper + token refresh interceptor
│   │   ├── ollama-local.ts                   # Direct localhost:11434 WebClient adapter
│   │   └── sse-parser.ts                     # ReadableStream chunk decoder
│   └── stores/                               # Zustand state for active runtime & workspace`;

export const BACKEND_TREE_SPEC = `backend/
├── app/
│   ├── main.py                               # FastAPI lifespan, CORS, OpenTelemetry, routers
│   ├── core/
│   │   ├── config.py                         # Pydantic BaseSettings (env validation)
│   │   ├── security.py                       # RS256 JWT, Argon2id, SHA-256 API key hashing
│   │   └── rate_limit.py                     # Redis sliding-window Lua rate limiter
│   ├── api/
│   │   ├── v1/                               # Control Plane: models, prompts, datasets, jobs
│   │   └── openai_compat/                    # Data Plane: /v1/chat/completions, /v1/models
│   ├── domain/
│   │   ├── models/                           # Entities & state machines
│   │   └── inference/
│   │       ├── base.py                       # Abstract InferenceRuntime protocol
│   │       ├── ollama_adapter.py             # Ollama HTTP/NDJSON adapter (MVP)
│   │       └── vllm_adapter.py               # vLLM OpenAI-compatible adapter (Scale-out)
│   ├── services/
│   │   ├── artifact_cas.py                   # S3 presigned multipart + SHA-256 verification
│   │   ├── finetune_orchestrator.py          # Job validation, GPU budget, Redis enqueue
│   │   └── router_scheduler.py               # Model-affinity routing across GPU workers
│   ├── db/
│   │   ├── session.py                        # Async SQLAlchemy 2.0 engine + PgBouncer opts
│   │   └── models.py                         # ORM declarations matching PostgreSQL 16 DDL
│   └── workers/
│       ├── main.py                           # ARQ async worker entrypoint
│       ├── tasks_scan.py                     # Safetensors header & picklescan verifier
│       └── tasks_train.py                    # QLoRA / Axolotl / GGUF export pipeline`;

export const POSTGRES_DDL_SPEC = `-- OpenForge Production PostgreSQL 16 Schema
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- 1. Identity & Multi-Tenancy
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT,                         -- Argon2id (nullable for OAuth-only users)
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'enterprise')),
  storage_quota_bytes BIGINT NOT NULL DEFAULT 53687091200, -- 50 GiB default
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE org_members (
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'developer', 'maintainer', 'admin')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,                   -- e.g. "of_live_9f2a"
  key_hash CHAR(64) UNIQUE NOT NULL,          -- SHA-256 hex digest
  scopes TEXT[] NOT NULL DEFAULT ARRAY['inference:read'],
  rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Model Discovery, Hosting & Content-Addressable Artifacts
CREATE TABLE models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  namespace TEXT NOT NULL,                    -- username or org slug
  slug TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (task_type IN ('chat', 'code', 'vision', 'embedding', 'audio')),
  architecture TEXT NOT NULL,                 -- llama, qwen2, mistral, gemma2
  parameter_count_b NUMERIC(8,2) NOT NULL,
  context_length INTEGER NOT NULL,
  license TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private', 'org')),
  readme_markdown TEXT NOT NULL DEFAULT '',
  downloads_count BIGINT NOT NULL DEFAULT 0,
  stars_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (namespace, slug)
);

CREATE TABLE model_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id UUID NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,                          -- e.g. "7b-instruct-q4_K_M", "latest"
  format TEXT NOT NULL CHECK (format IN ('gguf', 'safetensors', 'lora_adapter')),
  quantization TEXT,                          -- Q4_K_M, Q5_K_M, Q8_0, FP16, AWQ
  modelfile_template TEXT,
  security_scan_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (security_scan_status IN ('pending', 'verified', 'quarantined')),
  total_size_bytes BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (model_id, tag)
);

CREATE TABLE model_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id UUID NOT NULL REFERENCES model_versions(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  s3_bucket TEXT NOT NULL,
  s3_key TEXT NOT NULL,                       -- cas/sha256/<prefix>/<hash>
  size_bytes BIGINT NOT NULL,
  UNIQUE (version_id, filename)
);

-- 3. Prompt Engineering Studio
CREATE TABLE prompts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id),
  slug TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE prompt_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt_id UUID NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  system_template TEXT NOT NULL,
  user_template TEXT NOT NULL,
  variables_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  default_model_params JSONB NOT NULL DEFAULT '{"temperature": 0.2, "top_p": 0.9}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (prompt_id, version_number)
);

-- 4. Dataset Management & Fine-Tuning Workflows
CREATE TABLE datasets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  namespace TEXT NOT NULL,
  slug TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('jsonl', 'parquet', 'csv')),
  row_count BIGINT NOT NULL DEFAULT 0,
  s3_prefix TEXT NOT NULL,
  schema_definition JSONB NOT NULL DEFAULT '{}'::jsonb,
  visibility TEXT NOT NULL DEFAULT 'private',
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (namespace, slug)
);

CREATE TABLE fine_tuning_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id),
  created_by UUID NOT NULL REFERENCES users(id),
  base_model_version_id UUID NOT NULL REFERENCES model_versions(id),
  dataset_id UUID NOT NULL REFERENCES datasets(id),
  method TEXT NOT NULL CHECK (method IN ('lora', 'qlora', 'full_sft', 'dpo')),
  hyperparams JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'provisioning', 'training', 'exporting', 'completed', 'failed', 'cancelled')),
  output_model_version_id UUID REFERENCES model_versions(id),
  metrics_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Deployments & Metered Inference Logs (Partitioned)
CREATE TABLE deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id),
  model_version_id UUID NOT NULL REFERENCES model_versions(id),
  endpoint_slug TEXT UNIQUE NOT NULL,
  runtime_engine TEXT NOT NULL CHECK (runtime_engine IN ('ollama', 'vllm')),
  gpu_profile TEXT NOT NULL,                  -- e.g. "1x-L4-24GB", "2x-A100-80GB"
  min_replicas INTEGER NOT NULL DEFAULT 0,
  max_replicas INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'scaling'
    CHECK (status IN ('scaling', 'healthy', 'degraded', 'stopped')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inference_logs (
  id UUID DEFAULT gen_random_uuid(),
  deployment_id UUID REFERENCES deployments(id),
  api_key_id UUID REFERENCES api_keys(id),
  model_tag TEXT NOT NULL,
  runtime_engine TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER,
  total_latency_ms INTEGER NOT NULL,
  status_code INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_models_search ON models USING GIN (to_tsvector('english', namespace || ' ' || slug || ' ' || readme_markdown));
CREATE INDEX idx_artifacts_sha256 ON model_artifacts (sha256);
CREATE INDEX idx_jobs_status ON fine_tuning_jobs (status, created_at DESC);`;

export const API_ENDPOINTS_SPEC: ApiEndpointSpec[] = [
  {
    method: 'GET',
    path: '/api/v1/models',
    plane: 'Control Plane',
    auth: 'Public / Optional Bearer',
    rateLimit: '300 req/min',
    summary: 'Paginated model discovery with task, architecture, quantization, and license filters.',
    responseExample: `{
  "items": [
    {
      "id": "openforge/qwen2.5-coder-32b",
      "task": "code",
      "architecture": "qwen2",
      "quantizations": ["Q4_K_M", "Q5_K_M", "Q8_0"],
      "downloads": 184210
    }
  ],
  "next_cursor": "eyJzdGFycyI6OTQxfQ=="
}`,
  },
  {
    method: 'POST',
    path: '/api/v1/models/{namespace}/{slug}/uploads/init',
    plane: 'Control Plane',
    auth: 'Bearer JWT / Scoped Key (repo:write)',
    rateLimit: '30 req/min',
    summary: 'Checks CAS SHA-256 deduplication and issues S3 presigned multipart upload URLs.',
    requestExample: `{
  "tag": "32b-q4_K_M",
  "files": [
    { "filename": "model-q4_k_m.gguf", "sha256": "e3b0c442...", "size_bytes": 19842105344 }
  ]
}`,
    responseExample: `{
  "deduplicated": false,
  "upload_id": "up_01J9Z4...",
  "part_urls": [
    { "part_number": 1, "url": "https://s3.openforge.dev/openforge-blobs-cas/..." }
  ]
}`,
  },
  {
    method: 'POST',
    path: '/v1/chat/completions',
    plane: 'Inference Data Plane',
    auth: 'API Key (of_live_*)',
    rateLimit: 'Dynamic per-key RPM / TPM',
    summary: 'OpenAI-compatible streaming chat completion routed to Ollama (MVP) or vLLM (Scale).',
    requestExample: `{
  "model": "openforge/llama-3.3-70b:q4_K_M",
  "messages": [
    { "role": "system", "content": "Respond concisely." },
    { "role": "user", "content": "Explain PagedAttention." }
  ],
  "temperature": 0.2,
  "stream": true
}`,
    responseExample: `data: {"id":"chatcmpl-9a1","object":"chat.completion.chunk","choices":[{"delta":{"content":"PagedAttention "}}]}
data: [DONE]`,
  },
  {
    method: 'POST',
    path: '/api/v1/fine-tuning/jobs',
    plane: 'Control Plane',
    auth: 'Bearer JWT / Key (train:write)',
    rateLimit: '20 req/min',
    summary: 'Validates dataset schema + VRAM budget and pushes an async QLoRA job onto Redis Streams.',
    requestExample: `{
  "base_model": "openforge/mistral-nemo-12b:fp16",
  "dataset_id": "ds_01J9X...",
  "method": "qlora",
  "hyperparams": { "lora_r": 16, "lora_alpha": 32, "lr": 0.0002, "epochs": 3 }
}`,
    responseExample: `{
  "job_id": "ft_01J9Z8...",
  "status": "queued",
  "queue_position": 2,
  "estimated_vram_gb": 22.4
}`,
  },
  {
    method: 'POST',
    path: 'http://localhost:11434/api/chat',
    plane: 'Local Ollama Bridge',
    auth: 'Localhost / Origin Allowlist',
    rateLimit: 'Local GPU bound',
    summary: 'Direct browser-to-local-Ollama NDJSON streaming for zero-egress private execution.',
    requestExample: `{
  "model": "qwen2.5-coder:7b",
  "messages": [{ "role": "user", "content": "Write a FastAPI dependency." }],
  "stream": true
}`,
    responseExample: `{"model":"qwen2.5-coder:7b","message":{"role":"assistant","content":"Here"},"done":false}`,
  },
];

export const AUTH_FLOW_SPEC = `1. Interactive Browser Sessions (Next.js BFF + FastAPI)
   ├── User authenticates via Email/Argon2id or OAuth2 PKCE (GitHub / Google / OIDC).
   ├── FastAPI issues:
   │   ├── Short-lived Access JWT (RS256, 15 min TTL, claims: sub, org_ids, roles)
   │   └── Opaque Refresh Token (30d TTL, HttpOnly + Secure + SameSite=Lax cookie)
   ├── Refresh Token Hash stored in Redis (\`rt:{family_id}:{token_id}\`) for rotation
   │   and immediate reuse detection (revokes entire token family on replay).
   └── Next.js App Router BFF exchanges cookies server-side; raw tokens never hit localStorage.

2. Programmatic API Keys (SDKs, CLI, CI/CD, Inference)
   ├── Format: \`of_live_<32_base62_chars>\` (only displayed once at creation).
   ├── Storage: PostgreSQL stores \`key_prefix\` + \`SHA-256(token)\` (never plaintext).
   ├── Verification: Redis caches valid key metadata for 60s to avoid DB lookups on hot inference paths.
   └── Enforcement: Scoped permissions (\`inference:read\`, \`models:write\`, \`train:write\`)
       + Redis Lua sliding-window RPM & TPM rate limiter per key.`;

export const RBAC_MATRIX: RbacRow[] = [
  { capability: 'Discover & pull public models', viewer: true, developer: true, maintainer: true, admin: true },
  { capability: 'Run Chat Playground & Prompt Studio', viewer: true, developer: true, maintainer: true, admin: true },
  { capability: 'Create personal API keys (inference)', viewer: false, developer: true, maintainer: true, admin: true },
  { capability: 'Upload private datasets & launch LoRA jobs', viewer: false, developer: true, maintainer: true, admin: true },
  { capability: 'Publish model versions & manage deployments', viewer: false, developer: false, maintainer: true, admin: true },
  { capability: 'Rotate org secrets, billing & RBAC policies', viewer: false, developer: false, maintainer: false, admin: true },
];

export const INFERENCE_ADAPTER_SPEC = `from typing import AsyncIterator, Protocol
from pydantic import BaseModel

class ChatRequest(BaseModel):
    model: str
    messages: list[dict[str, str]]
    temperature: float = 0.2
    max_tokens: int = 2048
    stream: bool = True

class InferenceBackend(Protocol):
    async def generate_stream(self, req: ChatRequest) -> AsyncIterator[str]: ...
    async def health(self) -> dict[str, str]: ...

class OllamaBackend:
    """Phase 1-2 runtime: wraps Ollama /api/chat and normalizes to OpenAI SSE."""
    def __init__(self, base_url: str):
        self.base_url = base_url

    async def generate_stream(self, req: ChatRequest) -> AsyncIterator[str]:
        # Translates model tag -> Ollama NDJSON stream -> OpenAI SSE chunk
        ...

class VllmBackend:
    """Phase 4 scale-out runtime: connects to vLLM OpenAI-compatible server."""
    def __init__(self, router_url: str):
        self.router_url = router_url

    async def generate_stream(self, req: ChatRequest) -> AsyncIterator[str]:
        # Leverages PagedAttention, continuous batching, and LoRA multiplexing
        ...`;

export const STORAGE_LAYOUT_SPEC = `s3://openforge-blobs-cas/
  └── sha256/
      └── e3/
          └── e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
              (Immutable deduplicated GGUF / Safetensors binary blobs)

s3://openforge-datasets/
  └── {org_id}/{dataset_id}/
      ├── v1/train.parquet
      ├── v1/validation.parquet
      └── v1/manifest.json

s3://openforge-checkpoints/
  └── {org_id}/jobs/{job_id}/
      ├── step-00500/adapter_model.safetensors
      ├── step-01000/adapter_model.safetensors
      └── merged/model-q4_k_m.gguf

s3://openforge-audit-exports/
  └── {yyyy}/{mm}/{dd}/audit-events.jsonl.zst`;

export const SECURITY_CONTROLS = [
  {
    domain: 'Artifact & Weight Scanning',
    control: 'Mandatory Safetensors verification & Pickle AST quarantine',
    detail:
      'Every uploaded `.bin` or `.pt` file is isolated in a zero-network worker running `picklescan` + `fickling`. Only verified Safetensors or clean GGUF headers transition to `security_scan_status = verified`.',
  },
  {
    domain: 'Fine-Tuning Compute Isolation',
    control: 'Ephemeral GPU sandboxes with gVisor/Kata & strict egress deny',
    detail:
      'Training containers run as non-root UID, mount datasets read-only via short-lived scoped S3 STS tokens, and block all lateral VPC/metadata-service (`169.254.169.254`) traffic.',
  },
  {
    domain: 'Multi-Tenant Inference Safety',
    control: 'Per-tenant KV-cache isolation & Redis quota enforcement',
    detail:
      'Stateless request contexts prevent cross-tenant prompt leakage; prompt/completion payloads are never logged unless explicit tenant opt-in is enabled.',
  },
  {
    domain: 'Supply Chain & Secrets',
    control: 'Envelope encryption (KMS) + SBOM + signed container digests',
    detail:
      'Third-party OAuth tokens and Hugging Face sync credentials are encrypted with AES-256-GCM data keys wrapped by KMS; CI enforces Cosign image signing and Trivy CVE gates.',
  },
];

export const ROADMAP_PHASES: RoadmapPhase[] = [
  {
    phase: 'Phase 1 · Core Registry & Local Ollama Bridge',
    timeline: 'Weeks 1–4',
    objective: 'Establish the Next.js + FastAPI + PostgreSQL + S3 foundation and seamless local Ollama execution.',
    deliverables: [
      'PostgreSQL 16 schema + Alembic migrations + MinIO S3 CAS uploader',
      'RS256 JWT + Scoped API Key auth + RBAC middleware',
      'Model Hub discovery UI with GGUF quantization matrix & VRAM estimator',
      'Direct browser/CLI bridge to local `ollama serve` (`localhost:11434`)',
    ],
    exitCriteria: 'Users can register, upload a GGUF artifact via presigned S3, discover models, and stream local Ollama completions.',
    keyRisks: 'Large (>20GB) multipart upload stability — mitigated via presigned S3 chunks and resumable CLI state.',
  },
  {
    phase: 'Phase 2 · Playground, Prompt Studio & Dataset Manager',
    timeline: 'Weeks 5–8',
    objective: 'Deliver developer productivity workflows around prompts, evaluation, and curated training datasets.',
    deliverables: [
      'Multi-turn SSE Chat Playground with parameter controls & latency/token telemetry',
      'Versioned Prompt Studio with `{{variable}}` interpolation and A/B diff runner',
      'Dataset upload pipeline with automated JSONL -> Parquet conversion and schema stats',
      'Hosted MVP Ollama worker pool with Redis model-affinity routing',
    ],
    exitCriteria: 'Teams can version prompts, preview 100k-row datasets under 300ms, and compare prompt outputs side by side.',
    keyRisks: 'VRAM thrashing on shared Ollama nodes — mitigated via LRU keep-alive pinning and Redis queue backpressure.',
  },
  {
    phase: 'Phase 3 · Fine-Tuning Pipelines & Inference APIs',
    timeline: 'Weeks 9–13',
    objective: 'Enable self-serve LoRA/QLoRA training workflows and production OpenAI-compatible endpoints.',
    deliverables: [
      'ARQ/Redis Streams GPU worker fleet running QLoRA (PEFT/Unsloth) + GGUF export',
      'Real-time training loss/perplexity streaming via Redis Pub/Sub -> SSE',
      'OpenAI-compatible `/v1/chat/completions` & `/v1/embeddings` endpoints',
      'Automated `picklescan` security quarantine pipeline for all community weights',
    ],
    exitCriteria: 'End-to-end flow: upload dataset -> launch QLoRA job -> auto-quantize GGUF -> deploy live `/v1` API.',
    keyRisks: 'OOM failures on user-submitted long sequences — mitigated with pre-flight VRAM estimator and `gradient_checkpointing`.',
  },
  {
    phase: 'Phase 4 · vLLM Scale-Out & Enterprise Governance',
    timeline: 'Weeks 14–18',
    objective: 'Transition high-throughput production serving to vLLM and harden multi-tenant enterprise controls.',
    deliverables: [
      'Drop-in `VllmBackend` adapter with PagedAttention, continuous batching & multi-LoRA',
      'Scale-to-zero and HPA autoscaling on GPU cluster metrics (TTFT & KV cache usage)',
      'Partitioned `inference_logs` usage metering, org quotas & audit log exports',
      'SSO/OIDC enterprise federation & air-gapped Docker Compose / Helm bundle',
    ],
    exitCriteria: 'Sustained >1,500 tokens/sec throughput per H100 node with <120ms P95 TTFT and zero downtime model swaps.',
    keyRisks: 'Cold-start latency on 70B models — mitigated via NVMe weight pre-warming and parallel tensor-shard streaming.',
  },
];
