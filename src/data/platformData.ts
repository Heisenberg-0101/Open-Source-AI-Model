import type {
  ArtifactScanStatus,
  HubPermissionEntry,
  HubTask,
  HubVersionRecord,
  LicenseVerificationStatus,
  RepoVisibility,
} from '../lib/hubClient';
import { CATALOG_MODEL_SEEDS } from '../../shared-model-catalog';

export interface ModelQuantization {
  tag: string;
  format: 'GGUF' | 'Safetensors' | 'LoRA' | 'ONNX' | 'PyTorch';
  bits: string;
  sizeGb: number;
  vramRequiredGb: number;
  perplexityDelta: string;
  sha256Short: string;
}

export interface HubModel {
  id: string;
  namespace: string;
  slug: string;
  name?: string;
  creator?: string;
  owner?: string;
  task: HubTask;
  supportedTasks?: HubTask[];
  architecture: string;
  framework?: string;
  parametersB: number;
  contextLength: number;
  fileFormat?: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
  license: string;
  licenseStatus?: LicenseVerificationStatus;
  licenseVerifiedAt?: string;
  licenseNotes?: string;
  visibility?: RepoVisibility;
  downloads: number;
  stars: number;
  starredBy?: string[];
  bookmarkedBy?: string[];
  updatedAt: string;
  createdAt?: string;
  currentVersion?: string;
  totalSizeBytes?: number;
  summary: string;
  readmeMarkdown?: string;
  ollamaCommand: string;
  quantizations: ModelQuantization[];
  verifiedScan: boolean;
  scanStatus?: ArtifactScanStatus;
  permissions?: HubPermissionEntry[];
  versions?: HubVersionRecord[];
}

export interface LocalRuntimeModel {
  name: string;
  digest: string;
  sizeGb: number;
  quantization: string;
  status: 'loaded' | 'idle';
  vramUsedGb: number;
  keepAlive: string;
}

export interface PromptTemplate {
  id: string;
  slug: string;
  version: number;
  description: string;
  systemPrompt: string;
  userTemplate: string;
  variables: Record<string, string>;
  temperature: number;
  updatedAt: string;
}

export interface DatasetItem {
  id: string;
  namespace: string;
  slug: string;
  format: 'JSONL' | 'Parquet';
  rows: number;
  sizeMb: number;
  avgTokens: number;
  license: string;
  status: 'ready' | 'validating';
  sampleRows: Array<{ instruction: string; input: string; output: string }>;
}

export interface FineTuneJob {
  id: string;
  name: string;
  baseModel: string;
  dataset: string;
  method: 'QLoRA' | 'LoRA' | 'DPO';
  rank: number;
  learningRate: string;
  epochs: number;
  progressPct: number;
  currentLoss: number;
  status: 'training' | 'queued' | 'completed' | 'exporting';
  gpuNode: string;
  lossCurve: number[];
}

export interface DeploymentEndpoint {
  id: string;
  slug: string;
  modelTag: string;
  engine: 'Ollama' | 'vLLM';
  gpuProfile: string;
  replicas: string;
  p95TtftMs: number;
  tokensPerSec: number;
  status: 'healthy' | 'scaling';
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  rateLimitRpm: number;
  lastUsed: string;
  createdAt: string;
}

export interface CommunityDiscussion {
  id: string;
  repo: string;
  title: string;
  author: string;
  type: 'PR' | 'Discussion' | 'Benchmark';
  replies: number;
  updatedAt: string;
  status: 'open' | 'merged';
}

export const INITIAL_MODELS: HubModel[] = CATALOG_MODEL_SEEDS.map((seed) => ({
  id: `${seed.namespace}/${seed.slug}`,
  namespace: seed.namespace,
  slug: seed.slug,
  name: seed.name,
  creator: seed.creator,
  owner: seed.namespace,
  task: seed.task,
  supportedTasks: seed.supportedTasks,
  architecture: seed.architecture,
  framework: seed.framework,
  parametersB: seed.parametersB,
  contextLength: seed.contextLength,
  fileFormat: seed.fileFormat,
  license: seed.license,
  licenseStatus: 'verified',
  visibility: 'public',
  downloads: seed.downloads,
  stars: seed.stars,
  updatedAt: seed.updatedAt,
  summary: seed.summary,
  ollamaCommand: seed.ollamaCommand,
  verifiedScan: true,
  scanStatus: 'clean',
  quantizations: seed.quantizations,
}));

export const INITIAL_LOCAL_RUNTIME: LocalRuntimeModel[] = [
  {
    name: 'qwen2.5-coder:7b-instruct-q4_K_M',
    digest: 'sha256:8b92f41c0912',
    sizeGb: 4.7,
    quantization: 'Q4_K_M',
    status: 'loaded',
    vramUsedGb: 5.8,
    keepAlive: '5m00s',
  },
  {
    name: 'deepseek-r1:14b-q4_K_M',
    digest: 'sha256:44de19c388a1',
    sizeGb: 9.0,
    quantization: 'Q4_K_M',
    status: 'idle',
    vramUsedGb: 0,
    keepAlive: '0s',
  },
  {
    name: 'nomic-embed-text:latest',
    digest: 'sha256:09cf812d14e2',
    sizeGb: 0.27,
    quantization: 'F16',
    status: 'loaded',
    vramUsedGb: 0.6,
    keepAlive: '15m00s',
  },
];

export const INITIAL_PROMPTS: PromptTemplate[] = [
  {
    id: 'prm-1',
    slug: 'sql-query-synthesizer',
    version: 4,
    description: 'Translates natural-language analytics questions into PostgreSQL 16 queries with strict schema adherence.',
    systemPrompt:
      'You are a PostgreSQL 16 database architect. Output only valid, parameterized SQL using CTEs. Never invent columns outside the provided schema.',
    userTemplate:
      'Target Dialect: {{dialect}}\nSchema Context:\n{{schema_ddl}}\n\nQuestion: {{question}}',
    variables: {
      dialect: 'PostgreSQL 16',
      schema_ddl: 'CREATE TABLE inference_logs (id UUID, model_tag TEXT, total_latency_ms INT, created_at TIMESTAMPTZ);',
      question: 'Compute P95 latency per model_tag over the last 24 hours.',
    },
    temperature: 0.1,
    updatedAt: '40m ago',
  },
  {
    id: 'prm-2',
    slug: 'pr-security-reviewer',
    version: 2,
    description: 'Audits FastAPI endpoint diffs for auth bypass, SQL injection, and unvalidated Pydantic models.',
    systemPrompt:
      'You are a Principal Security Engineer. Return concise findings grouped by Severity (Critical, High, Medium) with exact remediation patches.',
    userTemplate:
      'Service: {{service_name}}\nLanguage: {{language}}\n\nDiff:\n{{git_diff}}',
    variables: {
      service_name: 'openforge-control-plane',
      language: 'Python 3.12 / FastAPI',
      git_diff: 'def get_key(db, key_id): return db.execute(f"SELECT * FROM api_keys WHERE id = \'{key_id}\'")',
    },
    temperature: 0.2,
    updatedAt: '3h ago',
  },
];

export const INITIAL_DATASETS: DatasetItem[] = [
  {
    id: 'ds-1',
    namespace: 'openforge',
    slug: 'fastapi-arch-instruct-50k',
    format: 'Parquet',
    rows: 52400,
    sizeMb: 184,
    avgTokens: 412,
    license: 'Apache-2.0',
    status: 'ready',
    sampleRows: [
      {
        instruction: 'Design an async FastAPI dependency for Redis sliding-window rate limiting.',
        input: 'Redis 7 with Lua script atomicity',
        output: 'Use EVALSHA with sorted sets keyed by tenant_id and window timestamp...',
      },
      {
        instruction: 'Write a PostgreSQL migration creating a partitioned inference_logs table.',
        input: 'Monthly range partitioning on created_at',
        output: 'CREATE TABLE inference_logs (...) PARTITION BY RANGE (created_at);',
      },
    ],
  },
  {
    id: 'ds-2',
    namespace: 'acme-robotics',
    slug: 'telemetry-anomaly-dpo',
    format: 'JSONL',
    rows: 18900,
    sizeMb: 67,
    avgTokens: 295,
    license: 'Private',
    status: 'ready',
    sampleRows: [
      {
        instruction: 'Classify GPU node health given ECC error count and thermal throttle flags.',
        input: 'ecc_dbe=2, temp_c=89, fan_rpm=4200',
        output: 'Action: Drain active inference replicas, cordon node, trigger CUDA hardware diagnostic.',
      },
    ],
  },
];

export const INITIAL_JOBS: FineTuneJob[] = [];

export const INITIAL_DEPLOYMENTS: DeploymentEndpoint[] = [
  {
    id: 'dep-1',
    slug: 'prod-coder-32b-us-east',
    modelTag: 'openforge/qwen2.5-coder-32b:q4_K_M',
    engine: 'Ollama',
    gpuProfile: '1x L40S (48GB)',
    replicas: '2 / 4',
    p95TtftMs: 142,
    tokensPerSec: 68.4,
    status: 'healthy',
  },
  {
    id: 'dep-2',
    slug: 'staging-llama70b-vllm-canary',
    modelTag: 'meta-llama/llama-3.3-70b-instruct:fp16',
    engine: 'vLLM',
    gpuProfile: '2x H100 (160GB NVLink)',
    replicas: '1 / 6',
    p95TtftMs: 84,
    tokensPerSec: 214.0,
    status: 'healthy',
  },
  {
    id: 'dep-3',
    slug: 'rag-embeddings-pgvector',
    modelTag: 'nomic-ai/nomic-embed-text-v2:f16',
    engine: 'Ollama',
    gpuProfile: '1x T4 (16GB)',
    replicas: '1 / 3',
    p95TtftMs: 18,
    tokensPerSec: 1240.0,
    status: 'scaling',
  },
];

export const INITIAL_API_KEYS: ApiKeyRecord[] = [
  {
    id: 'key-1',
    name: 'prod-backend-inference',
    prefix: 'of_live_9f2a',
    scopes: ['inference:read', 'deployments:read'],
    rateLimitRpm: 600,
    lastUsed: '4m ago',
    createdAt: '2026-11-18',
  },
  {
    id: 'key-2',
    name: 'ci-gguf-publisher',
    prefix: 'of_live_3c81',
    scopes: ['models:write', 'datasets:write', 'train:write'],
    rateLimitRpm: 120,
    lastUsed: '2d ago',
    createdAt: '2026-10-04',
  },
];

export const INITIAL_DISCUSSIONS: CommunityDiscussion[] = [
  {
    id: 'disc-1',
    repo: 'openforge/qwen2.5-coder-32b',
    title: 'Add IQ4_XS quantization benchmark on Apple M3 Max & RTX 4090',
    author: 'elena_rostova',
    type: 'Benchmark',
    replies: 14,
    updatedAt: '3h ago',
    status: 'open',
  },
  {
    id: 'disc-2',
    repo: 'deepseek-ai/deepseek-r1-distill-14b',
    title: 'Update Modelfile stop tokens to prevent trailing <｜end▁of▁sentence｜>',
    author: 'm_chen_infra',
    type: 'PR',
    replies: 6,
    updatedAt: '1d ago',
    status: 'merged',
  },
  {
    id: 'disc-3',
    repo: 'openforge/fastapi-arch-instruct-50k',
    title: 'Deduplicate Pydantic v1 legacy snippets from train split',
    author: 'k_patel',
    type: 'Discussion',
    replies: 9,
    updatedAt: '2d ago',
    status: 'open',
  },
];
