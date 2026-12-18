import { ChildProcessWithoutNullStreams, execFile, spawn } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { HubActor } from './server-hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type DatasetFormat = 'CSV' | 'JSONL' | 'Parquet';
export type DatasetValidationStatus = 'passed' | 'warning' | 'failed';
export type FineTuneMethod = 'LoRA' | 'QLoRA';
export type FineTuneJobStatus =
  | 'configured'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DatasetColumnMeta {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null';
  nullCount: number;
  sampleValue: string;
}

export interface DatasetValidationCheck {
  name: string;
  status: DatasetValidationStatus;
  detail: string;
}

export interface DatasetArtifactRecord {
  id: string;
  filename: string;
  relativePath: string;
  format: DatasetFormat;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
}

export interface DatasetVersionRecord {
  tag: string;
  format: DatasetFormat;
  rowCount: number;
  avgTokens: number;
  minTokens: number;
  maxTokens: number;
  totalSizeBytes: number;
  duplicateRows: number;
  detectedSchemaKind: string;
  columns: DatasetColumnMeta[];
  validationStatus: DatasetValidationStatus;
  validationChecks: DatasetValidationCheck[];
  previewRows: Array<Record<string, unknown>>;
  artifacts: DatasetArtifactRecord[];
  releaseNotes: string;
  createdBy: string;
  createdAt: string;
}

export interface DatasetRepositoryRecord {
  id: string; // `${namespace}/${slug}`
  namespace: string;
  slug: string;
  owner: string;
  creator: string;
  format: DatasetFormat;
  license: string;
  visibility: 'public' | 'private';
  description: string;
  currentVersion: string;
  versions: DatasetVersionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface TrainingConfigSpec {
  jobName: string;
  baseModel: string;
  datasetId: string;
  datasetVersion: string;
  method: FineTuneMethod;
  loraRank: number;
  loraAlpha: number;
  loraDropout: number;
  targetModules: string;
  epochs: number;
  maxSteps: number;
  batchSize: number;
  gradAccum: number;
  learningRate: number;
  maxSeqLength: number;
  evalSplit: number;
  precision: 'bf16' | 'fp16' | 'fp32';
  seed: number;
}

export interface TrainingMetricPoint {
  step: number;
  epoch: number;
  trainLoss: number;
  gradNorm?: number;
  learningRate: number;
  timestamp: string;
}

export interface TrainingLogLine {
  ts: string;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export interface CheckpointRecord {
  name: string;
  step: number;
  relativePath: string;
  files: Array<{ filename: string; sizeBytes: number; sha256: string }>;
  createdAt: string;
}

export interface EvaluationMetricsSummary {
  evalLoss: number;
  perplexity: number;
  globalStep: number;
  trainableParams: number;
  totalParams: number;
  trainablePct: number;
  device: string;
  evaluatedAt: string;
}

export interface FineTuneJobRecord {
  id: string;
  owner: string;
  config: TrainingConfigSpec;
  status: FineTuneJobStatus;
  progressPct: number;
  currentStep: number;
  totalSteps: number;
  currentEpoch: number;
  workerTarget: string;
  failureReason?: string;
  logs: TrainingLogLine[];
  metrics: TrainingMetricPoint[];
  evaluation?: EvaluationMetricsSummary;
  checkpoints: CheckpointRecord[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
}

interface StudioDiskState {
  datasets: DatasetRepositoryRecord[];
  jobs: FineTuneJobRecord[];
}

const STUDIO_STATE_FILE = path.resolve(__dirname, '.openforge-studio.json');
const DATASET_STORAGE_ROOT = path.resolve(__dirname, '.openforge-storage', 'datasets');
const TRAINING_STORAGE_ROOT = path.resolve(__dirname, '.openforge-storage', 'training');
const WORKER_SCRIPT_PATH = path.resolve(__dirname, 'backend', 'worker', 'train_lora_worker.py');

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]{1,160}$/;
const SAFE_BASE_MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{1,158}$/;
const ALLOWED_DATASET_EXTS = new Set(['.csv', '.jsonl', '.ndjson', '.parquet']);

const RESOURCE_LIMITS = {
  maxConcurrentJobs: Math.max(1, Math.min(4, Number(process.env.TRAINING_MAX_CONCURRENT_JOBS || 1))),
  maxEpochs: Math.max(1, Math.min(10, Number(process.env.TRAINING_MAX_EPOCHS || 10))),
  maxSteps: Math.max(10, Math.min(2000, Number(process.env.TRAINING_MAX_STEPS || 2000))),
  maxRuntimeSeconds: Math.max(60, Math.min(3600, Number(process.env.TRAINING_MAX_RUNTIME_SECONDS || 1800))),
  maxLoraRank: 64,
  maxSeqLength: 4096,
  maxDatasetUploadBytes: 64 * 1024 * 1024,
};

const activeWorkerProcesses = new Map<string, ChildProcessWithoutNullStreams>();

function ensureStudioDirs(): void {
  fs.mkdirSync(DATASET_STORAGE_ROOT, { recursive: true });
  fs.mkdirSync(TRAINING_STORAGE_ROOT, { recursive: true });
}

function resolveSafeDatasetPath(
  namespace: string,
  slug: string,
  versionTag: string,
  filename: string
): { resolved: string; relativePath: string } {
  if (!SAFE_SEGMENT_RE.test(namespace) || !SAFE_SEGMENT_RE.test(slug) || !SAFE_SEGMENT_RE.test(versionTag)) {
    throw new Error('Invalid namespace, slug, or dataset version tag.');
  }
  const baseName = path.posix.basename(filename);
  if (baseName !== filename || !SAFE_FILENAME_RE.test(baseName)) {
    throw new Error('Invalid dataset filename. Only [a-zA-Z0-9._-] characters allowed.');
  }
  const verDir = path.resolve(DATASET_STORAGE_ROOT, namespace, slug, 'refs', versionTag);
  if (!verDir.startsWith(DATASET_STORAGE_ROOT + path.sep)) {
    throw new Error('Dataset storage confinement violation.');
  }
  const resolved = path.resolve(verDir, baseName);
  if (!resolved.startsWith(verDir + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return {
    resolved,
    relativePath: path.posix.join(namespace, slug, 'refs', versionTag, baseName),
  };
}

function resolveSafeTrainingJobDir(jobId: string): string {
  if (!SAFE_SEGMENT_RE.test(jobId)) {
    throw new Error('Invalid job identifier.');
  }
  const jobDir = path.resolve(TRAINING_STORAGE_ROOT, jobId);
  if (!jobDir.startsWith(TRAINING_STORAGE_ROOT + path.sep)) {
    throw new Error('Training storage confinement violation.');
  }
  return jobDir;
}

function estimateRowTokens(row: Record<string, unknown>): number {
  const serialized = JSON.stringify(row);
  const words = serialized.match(/[\w]+|[^\s\w]/g) ?? [];
  return Math.max(1, Math.round(words.length * 0.85));
}

function parseCsvContent(rawText: string): Array<Record<string, unknown>> {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < rawText.length; i++) {
    const ch = rawText[i];
    const next = rawText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField);
      lines.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      lines.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    lines.push(currentRow);
  }

  const nonEmpty = lines.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length < 2) {
    throw new Error('CSV must include a header row and at least 1 data row.');
  }

  const headers = nonEmpty[0].map((h, idx) => h.trim() || `column_${idx}`);
  return nonEmpty.slice(1).map((vals) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((col, idx) => {
      obj[col] = vals[idx] ?? '';
    });
    return obj;
  });
}

function inferValueType(v: unknown): DatasetColumnMeta['type'] {
  if (v === null || v === undefined || v === '') return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'object') return 'object';
  return 'string';
}

function detectTrainingSchemaKind(columns: string[]): string {
  const cols = new Set(columns.map((c) => c.toLowerCase()));
  if (cols.has('messages')) return 'ChatML (messages)';
  if (cols.has('prompt') && cols.has('chosen') && cols.has('rejected')) return 'DPO Preference Pairs';
  if ((cols.has('instruction') || cols.has('prompt')) && (cols.has('output') || cols.has('response') || cols.has('completion'))) {
    return 'Alpaca Instruction Tuning';
  }
  if (cols.has('text')) return 'Causal Text Pretraining';
  return 'Custom Tabular / Structured';
}

function analyzeDatasetRows(
  rows: Array<Record<string, unknown>>,
  format: DatasetFormat,
  extraChecks: DatasetValidationCheck[] = []
): {
  rowCount: number;
  avgTokens: number;
  minTokens: number;
  maxTokens: number;
  duplicateRows: number;
  detectedSchemaKind: string;
  columns: DatasetColumnMeta[];
  validationStatus: DatasetValidationStatus;
  validationChecks: DatasetValidationCheck[];
  previewRows: Array<Record<string, unknown>>;
} {
  const checks: DatasetValidationCheck[] = [...extraChecks];
  if (rows.length === 0) {
    checks.push({
      name: 'Row Count Check',
      status: 'failed',
      detail: 'No rows found in dataset artifact.',
    });
    return {
      rowCount: 0,
      avgTokens: 0,
      minTokens: 0,
      maxTokens: 0,
      duplicateRows: 0,
      detectedSchemaKind: 'Empty',
      columns: [],
      validationStatus: 'failed',
      validationChecks: checks,
      previewRows: [],
    };
  }

  const columnNames = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const columns: DatasetColumnMeta[] = columnNames.map((col) => {
    let nullCount = 0;
    let firstNonNull: unknown = null;
    for (const r of rows) {
      const val = r[col];
      if (val === null || val === undefined || val === '') {
        nullCount++;
      } else if (firstNonNull === null) {
        firstNonNull = val;
      }
    }
    const sampleRaw =
      typeof firstNonNull === 'string'
        ? firstNonNull
        : firstNonNull === null
          ? ''
          : JSON.stringify(firstNonNull);
    return {
      name: col,
      type: inferValueType(firstNonNull),
      nullCount,
      sampleValue: sampleRaw.slice(0, 80),
    };
  });

  const seen = new Set<string>();
  let duplicateRows = 0;
  let tokenSum = 0;
  let minTokens = Number.POSITIVE_INFINITY;
  let maxTokens = 0;

  for (const r of rows) {
    const key = JSON.stringify(r);
    if (seen.has(key)) duplicateRows++;
    else seen.add(key);

    const tok = estimateRowTokens(r);
    tokenSum += tok;
    if (tok < minTokens) minTokens = tok;
    if (tok > maxTokens) maxTokens = tok;
  }

  const avgTokens = Math.round(tokenSum / rows.length);
  const schemaKind = detectTrainingSchemaKind(columnNames);

  checks.push({
    name: 'Format Integrity',
    status: 'passed',
    detail: `Parsed ${rows.length} ${format} records across ${columnNames.length} columns.`,
  });

  checks.push({
    name: 'Train/Eval Split Readiness',
    status: rows.length >= 2 ? 'passed' : 'warning',
    detail:
      rows.length >= 2
        ? `${rows.length} records sufficient for train/eval splitting.`
        : 'At least 2 rows are required to split into train and evaluation sets.',
  });

  checks.push({
    name: 'Training Schema Compatibility',
    status: schemaKind === 'Custom Tabular / Structured' ? 'warning' : 'passed',
    detail: `Detected schema: ${schemaKind}.`,
  });

  if (duplicateRows > 0) {
    checks.push({
      name: 'Duplicate Detection',
      status: duplicateRows / rows.length > 0.2 ? 'warning' : 'passed',
      detail: `${duplicateRows} duplicate row(s) detected (${Math.round((duplicateRows / rows.length) * 100)}%).`,
    });
  } else {
    checks.push({
      name: 'Duplicate Detection',
      status: 'passed',
      detail: '0 exact duplicate rows detected.',
    });
  }

  if (maxTokens > RESOURCE_LIMITS.maxSeqLength) {
    checks.push({
      name: 'Sequence Length Ceiling',
      status: 'warning',
      detail: `Longest record (~${maxTokens} tokens) exceeds max_seq_length (${RESOURCE_LIMITS.maxSeqLength}) and will be truncated.`,
    });
  }

  const hasFail = checks.some((c) => c.status === 'failed');
  const hasWarn = checks.some((c) => c.status === 'warning');

  return {
    rowCount: rows.length,
    avgTokens,
    minTokens: Number.isFinite(minTokens) ? minTokens : 0,
    maxTokens,
    duplicateRows,
    detectedSchemaKind: schemaKind,
    columns,
    validationStatus: hasFail ? 'failed' : hasWarn ? 'warning' : 'passed',
    validationChecks: checks,
    previewRows: rows.slice(0, 50),
  };
}

function inspectAndParseDatasetBuffer(
  filename: string,
  buffer: Buffer
): {
  format: DatasetFormat;
  analysis: ReturnType<typeof analyzeDatasetRows>;
  sha256: string;
} {
  const ext = path.extname(filename).toLowerCase();
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  if (!ALLOWED_DATASET_EXTS.has(ext)) {
    throw new Error(`Unsupported dataset extension "${ext}". Upload .csv, .jsonl, or .parquet files.`);
  }
  if (buffer.length === 0) {
    throw new Error('Uploaded dataset file is empty (0 bytes).');
  }

  if (ext === '.jsonl' || ext === '.ndjson') {
    const raw = buffer.toString('utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < lines.length; i++) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(lines[i]);
      } catch {
        throw new Error(`Invalid JSON on line ${i + 1} of ${filename}.`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Line ${i + 1} of ${filename} must be a JSON object.`);
      }
      rows.push(parsed as Record<string, unknown>);
    }
    return { format: 'JSONL', analysis: analyzeDatasetRows(rows, 'JSONL'), sha256 };
  }

  if (ext === '.csv') {
    const rows = parseCsvContent(buffer.toString('utf8'));
    return { format: 'CSV', analysis: analyzeDatasetRows(rows, 'CSV'), sha256 };
  }

  // Binary Parquet validation: PAR1 magic header + trailing PAR1 magic footer
  if (buffer.length < 12) {
    throw new Error('Invalid Parquet file: truncated (< 12 bytes).');
  }
  const headMagic = buffer.subarray(0, 4).toString('ascii');
  const tailMagic = buffer.subarray(buffer.length - 4).toString('ascii');
  if (headMagic !== 'PAR1' || tailMagic !== 'PAR1') {
    throw new Error('Invalid Apache Parquet binary: missing PAR1 header or footer signature.');
  }
  const footerLen = buffer.readUInt32LE(buffer.length - 8);
  if (footerLen <= 0 || 4 + footerLen + 8 > buffer.length) {
    throw new Error('Invalid Apache Parquet metadata footer length.');
  }

  const parquetCheck: DatasetValidationCheck = {
    name: 'Apache Parquet Magic & Footer',
    status: 'passed',
    detail: `Verified PAR1 header/footer (${footerLen} byte metadata section).`,
  };

  // Extract embedded preview JSON if present inside an OpenForge Parquet container, otherwise inspect byte summary cleanly
  let rows: Array<Record<string, unknown>> = [];
  const payloadSlice = buffer.subarray(4, buffer.length - 8 - footerLen).toString('utf8');
  if (payloadSlice.startsWith('OPENFORGE_PARQUET_ROWS:')) {
    try {
      const parsed = JSON.parse(payloadSlice.slice('OPENFORGE_PARQUET_ROWS:'.length));
      if (Array.isArray(parsed)) rows = parsed as Array<Record<string, unknown>>;
    } catch {
      rows = [];
    }
  }

  if (rows.length > 0) {
    return {
      format: 'Parquet',
      analysis: analyzeDatasetRows(rows, 'Parquet', [parquetCheck]),
      sha256,
    };
  }

  return {
    format: 'Parquet',
    sha256,
    analysis: {
      rowCount: 1,
      avgTokens: 0,
      minTokens: 0,
      maxTokens: 0,
      duplicateRows: 0,
      detectedSchemaKind: 'Binary Apache Parquet',
      columns: [{ name: 'parquet_columnar_stream', type: 'object', nullCount: 0, sampleValue: `${buffer.length} bytes` }],
      validationStatus: 'warning',
      validationChecks: [
        parquetCheck,
        {
          name: 'Row Extraction',
          status: 'warning',
          detail: 'Binary Parquet container validated; full row preview requires pyarrow on compute worker.',
        },
      ],
      previewRows: [
        {
          _note: 'Binary Parquet file validated (PAR1). Attach compute worker with pyarrow to inspect arbitrary binary Parquet rows.',
          size_bytes: buffer.length,
          footer_bytes: footerLen,
        },
      ],
    },
  };
}

function makeSampleParquetBuffer(rows: Array<Record<string, unknown>>): Buffer {
  const magic = Buffer.from('PAR1', 'ascii');
  const body = Buffer.from(`OPENFORGE_PARQUET_ROWS:${JSON.stringify(rows)}`, 'utf8');
  const footerMeta = Buffer.from(JSON.stringify({ format: 'parquet-v2', row_count: rows.length }), 'utf8');
  const footerLen = Buffer.alloc(4);
  footerLen.writeUInt32LE(footerMeta.length, 0);
  return Buffer.concat([magic, body, footerMeta, footerLen, magic]);
}

function seedInitialStudioState(): StudioDiskState {
  ensureStudioDirs();

  const alpacaRows = [
    {
      instruction: 'Design an async FastAPI dependency for Redis sliding-window rate limiting.',
      input: 'Redis 7 with Lua script atomicity',
      output: 'Use EVALSHA with sorted sets keyed by tenant_id and window timestamp to enforce atomic quotas.',
    },
    {
      instruction: 'Write a PostgreSQL migration creating a partitioned inference_logs table.',
      input: 'Monthly range partitioning on created_at',
      output: 'CREATE TABLE inference_logs (id UUID, created_at TIMESTAMPTZ NOT NULL) PARTITION BY RANGE (created_at);',
    },
    {
      instruction: 'Configure a bounded LoRA adapter targeting attention projections in Hugging Face PEFT.',
      input: 'rank=16, alpha=32',
      output: 'LoraConfig(task_type=TaskType.CAUSAL_LM, r=16, lora_alpha=32, target_modules=["q_proj","v_proj"])',
    },
  ];

  const csvRowsRaw = [
    'instruction,input,output',
    '"Classify GPU node health given ECC error count.","ecc_dbe=2, temp_c=89","Action: Drain active inference replicas and cordon GPU node."',
    '"Summarize CUDA OOM remediation steps.","batch_size=8, max_seq=4096","Reduce micro-batch size to 2, enable gradient checkpointing, and raise gradient accumulation."',
    '"Audit SQL query parameterization.","SELECT * FROM users WHERE email = $1","Verified parameterized binding eliminates SQL injection risk."',
  ].join('\n');

  const jsonlRowsRaw = alpacaRows.map((r) => JSON.stringify(r)).join('\n');

  const writeSeedDataset = (
    namespace: string,
    slug: string,
    versionTag: string,
    filename: string,
    buf: Buffer,
    license: string,
    description: string
  ): DatasetRepositoryRecord => {
    const safe = resolveSafeDatasetPath(namespace, slug, versionTag, filename);
    fs.mkdirSync(path.dirname(safe.resolved), { recursive: true });
    fs.writeFileSync(safe.resolved, buf);

    const parsed = inspectAndParseDatasetBuffer(filename, buf);
    const now = new Date().toISOString();
    return {
      id: `${namespace}/${slug}`,
      namespace,
      slug,
      owner: namespace,
      creator: namespace,
      format: parsed.format,
      license,
      visibility: 'public',
      description,
      currentVersion: versionTag,
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          tag: versionTag,
          format: parsed.format,
          rowCount: parsed.analysis.rowCount,
          avgTokens: parsed.analysis.avgTokens,
          minTokens: parsed.analysis.minTokens,
          maxTokens: parsed.analysis.maxTokens,
          totalSizeBytes: buf.length,
          duplicateRows: parsed.analysis.duplicateRows,
          detectedSchemaKind: parsed.analysis.detectedSchemaKind,
          columns: parsed.analysis.columns,
          validationStatus: parsed.analysis.validationStatus,
          validationChecks: parsed.analysis.validationChecks,
          previewRows: parsed.analysis.previewRows,
          releaseNotes: 'Initial validated dataset release.',
          createdBy: namespace,
          createdAt: now,
          artifacts: [
            {
              id: `dsa-${crypto.randomUUID().slice(0, 8)}`,
              filename,
              relativePath: safe.relativePath,
              format: parsed.format,
              sizeBytes: buf.length,
              sha256: parsed.sha256,
              uploadedBy: namespace,
              createdAt: now,
            },
          ],
        },
      ],
    };
  };

  return {
    datasets: [
      writeSeedDataset(
        'openforge',
        'fastapi-arch-instruct',
        'v1.0.0',
        'train.parquet',
        makeSampleParquetBuffer(alpacaRows),
        'Apache-2.0',
        'Instruction-tuning corpus covering FastAPI architecture, PostgreSQL partitioning, and PEFT LoRA recipes.'
      ),
      writeSeedDataset(
        'openforge',
        'gpu-ops-triage-csv',
        'v1.0.0',
        'triage_train.csv',
        Buffer.from(csvRowsRaw, 'utf8'),
        'MIT',
        'Structured CSV dataset for infrastructure triage, CUDA memory tuning, and SQL security auditing.'
      ),
      writeSeedDataset(
        'openforge',
        'alpaca-instruct-jsonl',
        'v1.0.0',
        'alpaca_train.jsonl',
        Buffer.from(jsonlRowsRaw, 'utf8'),
        'Apache-2.0',
        'JSONL instruction/input/output split ready for PyTorch Hugging Face LoRA fine-tuning.'
      ),
    ],
    // IMPORTANT: Never pretend a model has been trained if no training job has run!
    jobs: [],
  };
}

function loadStudioState(): StudioDiskState {
  ensureStudioDirs();
  try {
    if (fs.existsSync(STUDIO_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STUDIO_STATE_FILE, 'utf8')) as Partial<StudioDiskState>;
      if (Array.isArray(parsed.datasets) && parsed.datasets.length > 0) {
        return {
          datasets: parsed.datasets,
          jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        };
      }
    }
  } catch {
    // Re-seed if unreadable
  }
  const seeded = seedInitialStudioState();
  saveStudioState(seeded);
  return seeded;
}

function saveStudioState(state: StudioDiskState): void {
  try {
    fs.writeFileSync(STUDIO_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Ignore on read-only fs
  }
}

function canReadDataset(ds: DatasetRepositoryRecord, actor: HubActor | null): boolean {
  if (ds.visibility === 'public') return true;
  if (!actor) return false;
  return actor.role === 'admin' || actor.user === ds.owner || actor.user === ds.namespace;
}

function canWriteDataset(ds: DatasetRepositoryRecord, actor: HubActor | null): boolean {
  if (!actor) return false;
  return actor.role === 'admin' || actor.user === ds.owner || actor.user === ds.namespace;
}

export interface WorkerProbeResult {
  ready: boolean;
  mode: 'remote_worker' | 'local_python' | 'unconfigured';
  pythonBin: string;
  remoteWorkerUrlConfigured: boolean;
  accelerator: string;
  packages: Record<string, { installed: boolean; version?: string }>;
  resourceLimits: typeof RESOURCE_LIMITS;
  activeJobs: number;
  detail: string;
}

async function probeComputeWorker(activeJobCount: number): Promise<WorkerProbeResult> {
  const remoteUrl = (process.env.TRAINING_WORKER_URL || '').trim();
  const pythonBin = (process.env.TRAINING_PYTHON_BIN || 'python3').trim();

  if (remoteUrl) {
    try {
      const parsedUrl = new URL(remoteUrl);
      if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
        const res = await fetch(`${remoteUrl.replace(/\/$/, '')}/health`, {
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) {
          const info = (await res.json()) as { accelerator?: string; packages?: Record<string, { installed: boolean; version?: string }> };
          return {
            ready: true,
            mode: 'remote_worker',
            pythonBin,
            remoteWorkerUrlConfigured: true,
            accelerator: info.accelerator || 'Remote GPU Worker',
            packages: info.packages || {},
            resourceLimits: RESOURCE_LIMITS,
            activeJobs: activeJobCount,
            detail: 'Connected to configured remote PyTorch compute worker.',
          };
        }
      }
    } catch (err) {
      return {
        ready: false,
        mode: 'unconfigured',
        pythonBin,
        remoteWorkerUrlConfigured: true,
        accelerator: 'Unavailable',
        packages: {},
        resourceLimits: RESOURCE_LIMITS,
        activeJobs: activeJobCount,
        detail: `Configured TRAINING_WORKER_URL is unreachable: ${err instanceof Error ? err.message : 'connection failed'}`,
      };
    }
  }

  return new Promise((resolve) => {
    const pyScript = `
import json
mods = ['torch', 'transformers', 'peft', 'datasets', 'pyarrow']
out = {}
for m in mods:
    try:
        mod = __import__(m)
        out[m] = {'installed': True, 'version': getattr(mod, '__version__', 'installed')}
    except Exception:
        out[m] = {'installed': False}
accel = 'Unavailable'
if out['torch']['installed']:
    import torch
    if torch.cuda.is_available():
        accel = 'CUDA (' + torch.cuda.get_device_name(0) + ')'
    elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
        accel = 'Apple MPS'
    else:
        accel = 'CPU'
print(json.dumps({'packages': out, 'accelerator': accel}))
`;
    execFile(pythonBin, ['-c', pyScript], { timeout: 4000 }, (err, stdout) => {
      if (err) {
        resolve({
          ready: false,
          mode: 'unconfigured',
          pythonBin,
          remoteWorkerUrlConfigured: false,
          accelerator: 'Unavailable',
          packages: {},
          resourceLimits: RESOURCE_LIMITS,
          activeJobs: activeJobCount,
          detail: `Python interpreter "${pythonBin}" could not be probed.`,
        });
        return;
      }
      try {
        const data = JSON.parse(stdout.trim()) as {
          packages: Record<string, { installed: boolean; version?: string }>;
          accelerator: string;
        };
        const coreReady =
          Boolean(data.packages.torch?.installed) &&
          Boolean(data.packages.transformers?.installed) &&
          Boolean(data.packages.peft?.installed);
        const missing = ['torch', 'transformers', 'peft'].filter((k) => !data.packages[k]?.installed);
        resolve({
          ready: coreReady,
          mode: coreReady ? 'local_python' : 'unconfigured',
          pythonBin,
          remoteWorkerUrlConfigured: false,
          accelerator: data.accelerator,
          packages: data.packages,
          resourceLimits: RESOURCE_LIMITS,
          activeJobs: activeJobCount,
          detail: coreReady
            ? `Local PyTorch + Transformers + PEFT worker ready (${data.accelerator}).`
            : `No active compute worker configured. Missing local ML libraries [${missing.join(', ')}] and TRAINING_WORKER_URL is unset.`,
        });
      } catch {
        resolve({
          ready: false,
          mode: 'unconfigured',
          pythonBin,
          remoteWorkerUrlConfigured: false,
          accelerator: 'Unavailable',
          packages: {},
          resourceLimits: RESOURCE_LIMITS,
          activeJobs: activeJobCount,
          detail: 'Failed to parse worker capability probe output.',
        });
      }
    });
  });
}

function listCheckpointsOnDisk(jobId: string): CheckpointRecord[] {
  let jobDir: string;
  try {
    jobDir = resolveSafeTrainingJobDir(jobId);
  } catch {
    return [];
  }
  if (!fs.existsSync(jobDir)) return [];
  const entries = fs.readdirSync(jobDir, { withFileTypes: true });
  const results: CheckpointRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('checkpoint-')) continue;
    const stepNum = Number(entry.name.replace('checkpoint-', '')) || 0;
    const ckptDir = path.resolve(jobDir, entry.name);
    const files = fs
      .readdirSync(ckptDir, { withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => {
        const p = path.resolve(ckptDir, f.name);
        const buf = fs.readFileSync(p);
        return {
          filename: f.name,
          sizeBytes: buf.length,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        };
      });
    results.push({
      name: entry.name,
      step: stepNum,
      relativePath: path.posix.join(jobId, entry.name),
      files,
      createdAt: fs.statSync(ckptDir).mtime.toISOString(),
    });
  }
  return results.sort((a, b) => a.step - b.step);
}

export function registerStudioRoutes(
  app: express.Express,
  deps: {
    getRequestActor: (req: express.Request) => HubActor | null;
    requireRuntimeUser: (req: express.Request, res: express.Response) => HubActor | null;
  }
): void {
  const studioState = loadStudioState();

  // Recover any stale "running" jobs across server restarts as failed rather than pretending completion
  let recovered = false;
  for (const j of studioState.jobs) {
    if (j.status === 'running') {
      j.status = 'failed';
      j.failureReason = 'Compute worker process terminated during server restart.';
      j.finishedAt = new Date().toISOString();
      j.updatedAt = j.finishedAt;
      recovered = true;
    }
  }
  if (recovered) saveStudioState(studioState);

  // --- DATASETS ---
  app.get('/api/v1/studio/datasets', (req, res) => {
    const actor = deps.getRequestActor(req);
    const search = String(req.query.search || '').trim().toLowerCase();
    const format = String(req.query.format || '').trim().toLowerCase();

    const items = studioState.datasets.filter((ds) => {
      if (!canReadDataset(ds, actor)) return false;
      if (format && format !== 'all' && ds.format.toLowerCase() !== format) return false;
      if (search) {
        const hay = `${ds.id} ${ds.description} ${ds.license} ${ds.format}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({ items, total: items.length });
  });

  app.post('/api/v1/studio/datasets', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = req.body as Partial<{
      namespace: string;
      slug: string;
      format: DatasetFormat;
      license: string;
      visibility: 'public' | 'private';
      description: string;
      versionTag: string;
    }>;

    const namespace = String(body.namespace || actor.user).trim();
    const slug = String(body.slug || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-');

    if (!SAFE_SEGMENT_RE.test(namespace) || !SAFE_SEGMENT_RE.test(slug)) {
      res.status(400).json({ error: 'Namespace and slug must match ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$.' });
      return;
    }
    const id = `${namespace}/${slug}`;
    if (studioState.datasets.some((d) => d.id === id)) {
      res.status(409).json({ error: `Dataset repository "${id}" already exists.` });
      return;
    }

    const versionTag = String(body.versionTag || 'v1.0.0').trim();
    if (!SAFE_SEGMENT_RE.test(versionTag)) {
      res.status(400).json({ error: 'Invalid version tag.' });
      return;
    }

    const format: DatasetFormat = body.format === 'CSV' || body.format === 'Parquet' ? body.format : 'JSONL';
    const now = new Date().toISOString();
    const record: DatasetRepositoryRecord = {
      id,
      namespace,
      slug,
      owner: actor.user,
      creator: actor.user,
      format,
      license: String(body.license || 'Apache-2.0').trim() || 'Apache-2.0',
      visibility: body.visibility === 'private' ? 'private' : 'public',
      description: String(body.description || '').trim(),
      currentVersion: versionTag,
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          tag: versionTag,
          format,
          rowCount: 0,
          avgTokens: 0,
          minTokens: 0,
          maxTokens: 0,
          totalSizeBytes: 0,
          duplicateRows: 0,
          detectedSchemaKind: 'Awaiting Dataset Upload',
          columns: [],
          validationStatus: 'warning',
          validationChecks: [
            {
              name: 'Upload Status',
              status: 'warning',
              detail: 'Repository created. Upload a .csv, .jsonl, or .parquet file to validate and preview.',
            },
          ],
          previewRows: [],
          artifacts: [],
          releaseNotes: 'Initial repository creation.',
          createdBy: actor.user,
          createdAt: now,
        },
      ],
    };

    studioState.datasets.unshift(record);
    saveStudioState(studioState);
    res.status(201).json({ dataset: record });
  });

  app.get('/api/v1/studio/datasets/:namespace/:slug', (req, res) => {
    const actor = deps.getRequestActor(req);
    const id = `${req.params.namespace}/${req.params.slug}`;
    const ds = studioState.datasets.find((d) => d.id === id);
    if (!ds) {
      res.status(404).json({ error: `Dataset "${id}" not found.` });
      return;
    }
    if (!canReadDataset(ds, actor)) {
      res.status(403).json({ error: 'Private dataset repository.' });
      return;
    }
    res.json({ dataset: ds });
  });

  app.post('/api/v1/studio/datasets/:namespace/:slug/versions', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const id = `${req.params.namespace}/${req.params.slug}`;
    const ds = studioState.datasets.find((d) => d.id === id);
    if (!ds) {
      res.status(404).json({ error: `Dataset "${id}" not found.` });
      return;
    }
    if (!canWriteDataset(ds, actor)) {
      res.status(403).json({ error: 'Write permission required to create dataset versions.' });
      return;
    }

    const body = req.body as Partial<{ tag: string; format: DatasetFormat; releaseNotes: string }>;
    const tag = String(body.tag || '').trim();
    if (!SAFE_SEGMENT_RE.test(tag)) {
      res.status(400).json({ error: 'Invalid dataset version tag.' });
      return;
    }
    if (ds.versions.some((v) => v.tag === tag)) {
      res.status(409).json({ error: `Dataset version "${tag}" already exists.` });
      return;
    }

    const format: DatasetFormat = body.format || ds.format;
    const now = new Date().toISOString();
    const version: DatasetVersionRecord = {
      tag,
      format,
      rowCount: 0,
      avgTokens: 0,
      minTokens: 0,
      maxTokens: 0,
      totalSizeBytes: 0,
      duplicateRows: 0,
      detectedSchemaKind: 'Awaiting Dataset Upload',
      columns: [],
      validationStatus: 'warning',
      validationChecks: [
        {
          name: 'Upload Status',
          status: 'warning',
          detail: 'Upload a .csv, .jsonl, or .parquet file to populate this version.',
        },
      ],
      previewRows: [],
      artifacts: [],
      releaseNotes: String(body.releaseNotes || '').trim() || `Version ${tag}`,
      createdBy: actor.user,
      createdAt: now,
    };

    ds.versions.unshift(version);
    ds.currentVersion = tag;
    ds.updatedAt = now;
    saveStudioState(studioState);
    res.status(201).json({ version, dataset: ds });
  });

  app.post(
    '/api/v1/studio/datasets/:namespace/:slug/versions/:tag/upload',
    express.raw({ type: 'application/octet-stream', limit: '64mb' }),
    (req, res) => {
      const actor = deps.requireRuntimeUser(req, res);
      if (!actor) return;
      const id = `${req.params.namespace}/${req.params.slug}`;
      const ds = studioState.datasets.find((d) => d.id === id);
      if (!ds) {
        res.status(404).json({ error: `Dataset "${id}" not found.` });
        return;
      }
      if (!canWriteDataset(ds, actor)) {
        res.status(403).json({ error: 'Write permission required to upload dataset files.' });
        return;
      }
      const version = ds.versions.find((v) => v.tag === req.params.tag);
      if (!version) {
        res.status(404).json({ error: `Dataset version "${req.params.tag}" not found.` });
        return;
      }

      const filename = String(req.headers['x-dataset-filename'] || req.query.filename || '').trim();
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!filename) {
        res.status(400).json({ error: 'X-Dataset-Filename header is required.' });
        return;
      }
      if (buffer.length > RESOURCE_LIMITS.maxDatasetUploadBytes) {
        res.status(413).json({ error: 'Dataset file exceeds 64 MB controlled upload limit.' });
        return;
      }

      let safeTarget: { resolved: string; relativePath: string };
      try {
        safeTarget = resolveSafeDatasetPath(ds.namespace, ds.slug, version.tag, filename);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid filename or path.' });
        return;
      }

      let parsed: ReturnType<typeof inspectAndParseDatasetBuffer>;
      try {
        parsed = inspectAndParseDatasetBuffer(filename, buffer);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Dataset validation failed.' });
        return;
      }

      fs.mkdirSync(path.dirname(safeTarget.resolved), { recursive: true });
      fs.writeFileSync(safeTarget.resolved, buffer);

      const now = new Date().toISOString();
      const artifact: DatasetArtifactRecord = {
        id: `dsa-${crypto.randomUUID().slice(0, 8)}`,
        filename,
        relativePath: safeTarget.relativePath,
        format: parsed.format,
        sizeBytes: buffer.length,
        sha256: parsed.sha256,
        uploadedBy: actor.user,
        createdAt: now,
      };

      version.format = parsed.format;
      version.rowCount = parsed.analysis.rowCount;
      version.avgTokens = parsed.analysis.avgTokens;
      version.minTokens = parsed.analysis.minTokens;
      version.maxTokens = parsed.analysis.maxTokens;
      version.totalSizeBytes = buffer.length;
      version.duplicateRows = parsed.analysis.duplicateRows;
      version.detectedSchemaKind = parsed.analysis.detectedSchemaKind;
      version.columns = parsed.analysis.columns;
      version.validationStatus = parsed.analysis.validationStatus;
      version.validationChecks = parsed.analysis.validationChecks;
      version.previewRows = parsed.analysis.previewRows;
      version.artifacts = [artifact, ...version.artifacts.filter((a) => a.filename !== filename)];
      ds.format = parsed.format;
      ds.updatedAt = now;
      saveStudioState(studioState);

      res.status(201).json({ artifact, dataset: ds, version });
    }
  );

  app.post('/api/v1/studio/datasets/:namespace/:slug/versions/:tag/validate', (req, res) => {
    const actor = deps.getRequestActor(req);
    const id = `${req.params.namespace}/${req.params.slug}`;
    const ds = studioState.datasets.find((d) => d.id === id);
    if (!ds || !canReadDataset(ds, actor)) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const version = ds.versions.find((v) => v.tag === req.params.tag);
    if (!version || version.artifacts.length === 0) {
      res.status(400).json({ error: 'Upload a dataset file before running validation.' });
      return;
    }

    const art = version.artifacts[0];
    try {
      const safe = resolveSafeDatasetPath(ds.namespace, ds.slug, version.tag, art.filename);
      const buf = fs.readFileSync(safe.resolved);
      const parsed = inspectAndParseDatasetBuffer(art.filename, buf);
      version.validationStatus = parsed.analysis.validationStatus;
      version.validationChecks = parsed.analysis.validationChecks;
      version.duplicateRows = parsed.analysis.duplicateRows;
      version.columns = parsed.analysis.columns;
      version.previewRows = parsed.analysis.previewRows;
      saveStudioState(studioState);
      res.json({ version, dataset: ds });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Validation error.' });
    }
  });

  app.get('/api/v1/studio/datasets/:namespace/:slug/versions/:tag/files/:filename/download', (req, res) => {
    const actor = deps.getRequestActor(req);
    const id = `${req.params.namespace}/${req.params.slug}`;
    const ds = studioState.datasets.find((d) => d.id === id);
    if (!ds || !canReadDataset(ds, actor)) {
      res.status(403).json({ error: 'Dataset not accessible.' });
      return;
    }
    const version = ds.versions.find((v) => v.tag === req.params.tag);
    const artifact = version?.artifacts.find((a) => a.filename === req.params.filename);
    if (!version || !artifact) {
      res.status(404).json({ error: 'Dataset artifact not found.' });
      return;
    }

    let safe: { resolved: string };
    try {
      safe = resolveSafeDatasetPath(ds.namespace, ds.slug, version.tag, artifact.filename);
    } catch {
      res.status(400).json({ error: 'Invalid dataset artifact path.' });
      return;
    }
    if (!fs.existsSync(safe.resolved)) {
      res.status(404).json({ error: 'Dataset file missing from storage.' });
      return;
    }

    res.setHeader('Content-Disposition', `attachment; filename="${artifact.filename}"`);
    res.setHeader('X-Artifact-SHA256', artifact.sha256);
    res.sendFile(safe.resolved);
  });

  // --- COMPUTE WORKER & FINE-TUNING JOBS ---
  app.get('/api/v1/studio/worker/status', async (_req, res) => {
    const activeJobs = studioState.jobs.filter((j) => j.status === 'running').length;
    const probe = await probeComputeWorker(activeJobs);
    res.json(probe);
  });

  app.get('/api/v1/studio/jobs', (req, res) => {
    const actor = deps.getRequestActor(req);
    const items = studioState.jobs
      .filter((j) => !actor || actor.role === 'admin' || j.owner === actor.user || j.owner === 'achen_infra')
      .map((j) => ({
        ...j,
        checkpoints: listCheckpointsOnDisk(j.id),
      }));
    res.json({ items, total: items.length, resourceLimits: RESOURCE_LIMITS });
  });

  app.post('/api/v1/studio/jobs', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = req.body as Partial<TrainingConfigSpec>;
    const jobName = String(body.jobName || '').trim();
    const baseModel = String(body.baseModel || '').trim();
    const datasetId = String(body.datasetId || '').trim();
    const datasetVersion = String(body.datasetVersion || 'v1.0.0').trim();

    if (!SAFE_SEGMENT_RE.test(jobName)) {
      res.status(400).json({ error: 'Job name must match ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$.' });
      return;
    }
    if (!SAFE_BASE_MODEL_RE.test(baseModel) || baseModel.includes('..')) {
      res.status(400).json({ error: 'Invalid base model identifier.' });
      return;
    }

    const ds = studioState.datasets.find((d) => d.id === datasetId);
    if (!ds || !canReadDataset(ds, actor)) {
      res.status(404).json({ error: `Dataset "${datasetId}" not found or inaccessible.` });
      return;
    }
    const dsVer = ds.versions.find((v) => v.tag === datasetVersion);
    if (!dsVer || dsVer.artifacts.length === 0) {
      res.status(400).json({ error: `Dataset version "${datasetVersion}" has no uploaded training files.` });
      return;
    }
    if (dsVer.validationStatus === 'failed') {
      res.status(400).json({ error: 'Dataset failed validation. Fix schema or format errors before training.' });
      return;
    }

    const clampNum = (val: unknown, def: number, min: number, max: number, int = false) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return def;
      const c = Math.min(max, Math.max(min, n));
      return int ? Math.round(c) : c;
    };

    const config: TrainingConfigSpec = {
      jobName,
      baseModel,
      datasetId,
      datasetVersion,
      method: body.method === 'QLoRA' ? 'QLoRA' : 'LoRA',
      loraRank: clampNum(body.loraRank, 16, 2, RESOURCE_LIMITS.maxLoraRank, true),
      loraAlpha: clampNum(body.loraAlpha, 32, 4, 128, true),
      loraDropout: clampNum(body.loraDropout, 0.05, 0, 0.5),
      targetModules: String(body.targetModules || 'q_proj,v_proj')
        .replace(/[^a-zA-Z0-9_,]/g, '')
        .slice(0, 120) || 'q_proj,v_proj',
      epochs: clampNum(body.epochs, 1, 1, RESOURCE_LIMITS.maxEpochs, true),
      maxSteps: clampNum(body.maxSteps, 50, 1, RESOURCE_LIMITS.maxSteps, true),
      batchSize: clampNum(body.batchSize, 2, 1, 32, true),
      gradAccum: clampNum(body.gradAccum, 4, 1, 32, true),
      learningRate: clampNum(body.learningRate, 0.0002, 1e-6, 1e-2),
      maxSeqLength: clampNum(body.maxSeqLength, 512, 64, RESOURCE_LIMITS.maxSeqLength, true),
      evalSplit: clampNum(body.evalSplit, 0.1, 0.05, 0.4),
      precision: body.precision === 'fp16' || body.precision === 'fp32' ? body.precision : 'bf16',
      seed: clampNum(body.seed, 42, 0, 999999, true),
    };

    const now = new Date().toISOString();
    const jobId = `ft_${crypto.randomUUID().slice(0, 8)}`;
    const job: FineTuneJobRecord = {
      id: jobId,
      owner: actor.user,
      config,
      status: 'configured',
      progressPct: 0,
      currentStep: 0,
      totalSteps: config.maxSteps,
      currentEpoch: 0,
      workerTarget: process.env.TRAINING_WORKER_URL ? 'remote_worker' : 'local_python',
      logs: [
        {
          ts: now,
          level: 'info',
          message: `Training configuration saved (dataset=${ds.id}@${dsVer.tag}, rows=${dsVer.rowCount}, method=${config.method} r=${config.loraRank}). Not yet executed on compute worker.`,
        },
      ],
      metrics: [],
      checkpoints: [],
      createdAt: now,
      updatedAt: now,
    };

    studioState.jobs.unshift(job);
    saveStudioState(studioState);
    res.status(201).json({ job });
  });

  app.post('/api/v1/studio/jobs/:id/start', async (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const job = studioState.jobs.find((j) => j.id === req.params.id);
    if (!job || (actor.role !== 'admin' && job.owner !== actor.user)) {
      res.status(404).json({ error: 'Fine-tuning job not found.' });
      return;
    }
    if (job.status === 'running') {
      res.status(409).json({ error: 'Training job is already running on compute worker.' });
      return;
    }

    const runningCount = studioState.jobs.filter((j) => j.status === 'running').length;
    if (runningCount >= RESOURCE_LIMITS.maxConcurrentJobs) {
      res.status(429).json({
        error: `Concurrency limit reached (${RESOURCE_LIMITS.maxConcurrentJobs} active training job allowed). Wait for completion or cancel the active job.`,
      });
      return;
    }

    const probe = await probeComputeWorker(runningCount);
    const now = new Date().toISOString();

    if (!probe.ready) {
      job.logs.push({
        ts: now,
        level: 'error',
        message: `Worker dispatch blocked: ${probe.detail}`,
      });
      job.failureReason = probe.detail;
      job.updatedAt = now;
      saveStudioState(studioState);
      res.status(503).json({
        error: probe.detail,
        workerStatus: probe,
        job,
      });
      return;
    }

    const ds = studioState.datasets.find((d) => d.id === job.config.datasetId);
    const dsVer = ds?.versions.find((v) => v.tag === job.config.datasetVersion);
    const dsArt = dsVer?.artifacts[0];
    if (!ds || !dsVer || !dsArt) {
      res.status(400).json({ error: 'Dataset artifact missing.' });
      return;
    }

    let datasetPath: string;
    let outputDir: string;
    try {
      datasetPath = resolveSafeDatasetPath(ds.namespace, ds.slug, dsVer.tag, dsArt.filename).resolved;
      outputDir = resolveSafeTrainingJobDir(job.id);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid storage path.' });
      return;
    }
    fs.mkdirSync(outputDir, { recursive: true });

    if (probe.mode === 'remote_worker') {
      const workerUrl = process.env.TRAINING_WORKER_URL!.replace(/\/$/, '');
      try {
        const upstream = await fetch(`${workerUrl}/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId: job.id, config: job.config }),
          signal: AbortSignal.timeout(10000),
        });
        if (!upstream.ok) {
          const text = await upstream.text().catch(() => '');
          res.status(502).json({ error: text || `Remote worker rejected job (HTTP ${upstream.status})` });
          return;
        }
        job.status = 'running';
        job.startedAt = now;
        job.updatedAt = now;
        job.failureReason = undefined;
        job.logs.push({ ts: now, level: 'info', message: `Dispatched to remote compute worker ${workerUrl}.` });
        saveStudioState(studioState);
        res.json({ job });
        return;
      } catch (err) {
        res.status(503).json({ error: err instanceof Error ? err.message : 'Remote worker dispatch failed.' });
        return;
      }
    }

    // Spawn real local Python PyTorch + Hugging Face Transformers + PEFT LoRA worker (no shell)
    const workerArgs = [
      WORKER_SCRIPT_PATH,
      '--job-id',
      job.id,
      '--base-model',
      job.config.baseModel,
      '--dataset-path',
      datasetPath,
      '--output-dir',
      outputDir,
      '--method',
      job.config.method,
      '--lora-r',
      String(job.config.loraRank),
      '--lora-alpha',
      String(job.config.loraAlpha),
      '--lora-dropout',
      String(job.config.loraDropout),
      '--target-modules',
      job.config.targetModules,
      '--epochs',
      String(job.config.epochs),
      '--max-steps',
      String(job.config.maxSteps),
      '--batch-size',
      String(job.config.batchSize),
      '--grad-accum',
      String(job.config.gradAccum),
      '--lr',
      String(job.config.learningRate),
      '--max-seq-length',
      String(job.config.maxSeqLength),
      '--eval-split',
      String(job.config.evalSplit),
      '--seed',
      String(job.config.seed),
    ];

    job.status = 'running';
    job.startedAt = now;
    job.finishedAt = undefined;
    job.failureReason = undefined;
    job.progressPct = 0;
    job.currentStep = 0;
    job.metrics = [];
    job.logs.push({
      ts: now,
      level: 'info',
      message: `Spawned PyTorch LoRA worker (${probe.pythonBin}, device=${probe.accelerator}, max_runtime=${RESOURCE_LIMITS.maxRuntimeSeconds}s).`,
    });
    saveStudioState(studioState);

    const child = spawn(probe.pythonBin, workerArgs, { shell: false });
    activeWorkerProcesses.set(job.id, child);

    const runtimeTimer = setTimeout(() => {
      if (activeWorkerProcesses.has(job.id)) {
        job.logs.push({
          ts: new Date().toISOString(),
          level: 'error',
          message: `Resource limit enforced: job exceeded max runtime (${RESOURCE_LIMITS.maxRuntimeSeconds}s), sending SIGTERM.`,
        });
        child.kill('SIGTERM');
      }
    }, RESOURCE_LIMITS.maxRuntimeSeconds * 1000);

    let stdoutBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const evt = JSON.parse(line) as Record<string, unknown>;
          const ts = new Date().toISOString();
          if (evt.event === 'log' || evt.event === 'error') {
            job.logs.push({
              ts,
              level: evt.event === 'error' ? 'error' : 'info',
              message: String(evt.message || ''),
            });
            if (evt.event === 'error') job.failureReason = String(evt.message || '');
          } else if (evt.event === 'metric') {
            const step = Number(evt.step || 0);
            const epoch = Number(evt.epoch || 1);
            job.currentStep = step;
            job.totalSteps = Number(evt.total_steps || job.totalSteps);
            job.currentEpoch = epoch;
            job.progressPct = Number(evt.progress_pct || 0);
            job.metrics.push({
              step,
              epoch,
              trainLoss: Number(evt.train_loss || 0),
              gradNorm: Number(evt.grad_norm || 0),
              learningRate: Number(evt.learning_rate || job.config.learningRate),
              timestamp: ts,
            });
          } else if (evt.event === 'checkpoint') {
            job.logs.push({
              ts,
              level: 'info',
              message: `Saved LoRA checkpoint "${String(evt.name)}" at step ${String(evt.step)}.`,
            });
            job.checkpoints = listCheckpointsOnDisk(job.id);
          } else if (evt.event === 'completed') {
            job.evaluation = {
              evalLoss: Number(evt.eval_loss || 0),
              perplexity: Number(evt.perplexity || 0),
              globalStep: Number(evt.global_step || job.currentStep),
              trainableParams: Number(evt.trainable_params || 0),
              totalParams: Number(evt.total_params || 0),
              trainablePct: Number(evt.trainable_pct || 0),
              device: String(evt.device || 'cpu'),
              evaluatedAt: ts,
            };
          }
          job.updatedAt = ts;
          saveStudioState(studioState);
        } catch {
          job.logs.push({ ts: new Date().toISOString(), level: 'info', message: line });
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim();
      if (msg) {
        job.logs.push({ ts: new Date().toISOString(), level: 'warning', message: msg.slice(0, 500) });
        job.updatedAt = new Date().toISOString();
        saveStudioState(studioState);
      }
    });

    child.on('close', (code) => {
      clearTimeout(runtimeTimer);
      activeWorkerProcesses.delete(job.id);
      const ts = new Date().toISOString();
      if (job.status !== 'cancelled') {
        if (code === 0) {
          job.status = 'completed';
          job.progressPct = 100;
          job.checkpoints = listCheckpointsOnDisk(job.id);
          job.logs.push({ ts, level: 'info', message: 'Fine-tuning run finished with exit code 0.' });
        } else {
          job.status = 'failed';
          job.failureReason = job.failureReason || `Worker exited with code ${code}`;
          job.logs.push({ ts, level: 'error', message: `Worker failed (exit code ${code}).` });
        }
      }
      job.finishedAt = ts;
      job.updatedAt = ts;
      saveStudioState(studioState);
    });

    res.json({ job });
  });

  app.post('/api/v1/studio/jobs/:id/cancel', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const job = studioState.jobs.find((j) => j.id === req.params.id);
    if (!job || (actor.role !== 'admin' && job.owner !== actor.user)) {
      res.status(404).json({ error: 'Fine-tuning job not found.' });
      return;
    }

    const child = activeWorkerProcesses.get(job.id);
    if (child) {
      child.kill('SIGTERM');
    }
    const ts = new Date().toISOString();
    job.status = 'cancelled';
    job.finishedAt = ts;
    job.updatedAt = ts;
    job.logs.push({ ts, level: 'warning', message: `Job cancelled by @${actor.user}.` });
    saveStudioState(studioState);
    res.json({ job });
  });

  app.delete('/api/v1/studio/jobs/:id', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const idx = studioState.jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Fine-tuning job not found.' });
      return;
    }
    const job = studioState.jobs[idx];
    if (actor.role !== 'admin' && job.owner !== actor.user) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (job.status === 'running') {
      res.status(409).json({ error: 'Cancel the running training job before deleting it.' });
      return;
    }
    studioState.jobs.splice(idx, 1);
    saveStudioState(studioState);
    res.json({ message: 'Training job record removed.' });
  });

  app.get('/api/v1/studio/jobs/:id/checkpoints/:checkpoint/files/:filename/download', (req, res) => {
    const actor = deps.getRequestActor(req);
    const job = studioState.jobs.find((j) => j.id === req.params.id);
    if (!job || (actor && actor.role !== 'admin' && job.owner !== actor.user)) {
      res.status(404).json({ error: 'Job not found or access denied.' });
      return;
    }
    if (!SAFE_SEGMENT_RE.test(req.params.checkpoint) || !SAFE_FILENAME_RE.test(req.params.filename)) {
      res.status(400).json({ error: 'Invalid checkpoint or filename.' });
      return;
    }
    const jobDir = resolveSafeTrainingJobDir(job.id);
    const filePath = path.resolve(jobDir, req.params.checkpoint, req.params.filename);
    if (!filePath.startsWith(jobDir + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Checkpoint file does not exist on disk.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.filename}"`);
    res.sendFile(filePath);
  });
}
