import type { HubActorIdentity } from './hubClient';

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
  id: string;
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

export interface CheckpointFileEntry {
  filename: string;
  sizeBytes: number;
  sha256: string;
}

export interface CheckpointRecord {
  name: string;
  step: number;
  relativePath: string;
  files: CheckpointFileEntry[];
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

export interface WorkerResourceLimits {
  maxConcurrentJobs: number;
  maxEpochs: number;
  maxSteps: number;
  maxRuntimeSeconds: number;
  maxLoraRank: number;
  maxSeqLength: number;
  maxDatasetUploadBytes: number;
}

export interface WorkerProbeResult {
  ready: boolean;
  mode: 'remote_worker' | 'local_python' | 'unconfigured';
  pythonBin: string;
  remoteWorkerUrlConfigured: boolean;
  accelerator: string;
  packages: Record<string, { installed: boolean; version?: string }>;
  resourceLimits: WorkerResourceLimits;
  activeJobs: number;
  detail: string;
}

function buildAuthHeaders(actor?: HubActorIdentity | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (actor?.handle) {
    headers['x-openforge-user'] = actor.handle;
    headers['x-openforge-role'] = actor.role?.toLowerCase().includes('admin') ? 'admin' : 'user';
  }
  return headers;
}

async function parseErrorPayload(res: Response, fallback: string): Promise<{ message: string; data?: unknown }> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return { message: data.error, data };
    return { message: `${fallback} (HTTP ${res.status})`, data };
  } catch {
    return { message: `${fallback} (HTTP ${res.status})` };
  }
}

export class StudioApiError extends Error {
  status: number;
  workerStatus?: WorkerProbeResult;
  job?: FineTuneJobRecord;

  constructor(
    message: string,
    status: number,
    extra?: { workerStatus?: WorkerProbeResult; job?: FineTuneJobRecord }
  ) {
    super(message);
    this.status = status;
    this.workerStatus = extra?.workerStatus;
    this.job = extra?.job;
  }
}

export async function fetchStudioDatasets(
  params?: { search?: string; format?: string },
  actor?: HubActorIdentity | null
): Promise<{ items: DatasetRepositoryRecord[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.format && params.format !== 'all') qs.set('format', params.format);
  const query = qs.toString();
  const res = await fetch(`/api/v1/studio/datasets${query ? `?${query}` : ''}`, {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to load datasets');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { items: DatasetRepositoryRecord[]; total: number };
}

export async function createStudioDataset(
  payload: {
    namespace: string;
    slug: string;
    format: DatasetFormat;
    license: string;
    visibility: 'public' | 'private';
    description: string;
    versionTag: string;
  },
  actor?: HubActorIdentity | null
): Promise<{ dataset: DatasetRepositoryRecord }> {
  const res = await fetch('/api/v1/studio/datasets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to create dataset repository');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { dataset: DatasetRepositoryRecord };
}

export async function fetchDatasetDetail(
  namespace: string,
  slug: string,
  actor?: HubActorIdentity | null
): Promise<{ dataset: DatasetRepositoryRecord }> {
  const res = await fetch(
    `/api/v1/studio/datasets/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}`,
    { headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to load dataset repository');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { dataset: DatasetRepositoryRecord };
}

export async function createDatasetVersion(
  namespace: string,
  slug: string,
  payload: { tag: string; format: DatasetFormat; releaseNotes: string },
  actor?: HubActorIdentity | null
): Promise<{ version: DatasetVersionRecord; dataset: DatasetRepositoryRecord }> {
  const res = await fetch(
    `/api/v1/studio/datasets/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to create dataset version');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { version: DatasetVersionRecord; dataset: DatasetRepositoryRecord };
}

export async function uploadDatasetFile(
  namespace: string,
  slug: string,
  versionTag: string,
  file: File,
  actor?: HubActorIdentity | null
): Promise<{ artifact: DatasetArtifactRecord; dataset: DatasetRepositoryRecord; version: DatasetVersionRecord }> {
  const buffer = await file.arrayBuffer();
  const res = await fetch(
    `/api/v1/studio/datasets/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionTag)}/upload`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Dataset-Filename': file.name,
        ...buildAuthHeaders(actor),
      },
      body: buffer,
    }
  );
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Dataset file upload failed');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as {
    artifact: DatasetArtifactRecord;
    dataset: DatasetRepositoryRecord;
    version: DatasetVersionRecord;
  };
}

export async function validateDatasetVersion(
  namespace: string,
  slug: string,
  versionTag: string,
  actor?: HubActorIdentity | null
): Promise<{ version: DatasetVersionRecord; dataset: DatasetRepositoryRecord }> {
  const res = await fetch(
    `/api/v1/studio/datasets/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionTag)}/validate`,
    {
      method: 'POST',
      headers: buildAuthHeaders(actor),
    }
  );
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Dataset validation failed');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { version: DatasetVersionRecord; dataset: DatasetRepositoryRecord };
}

export async function downloadDatasetFile(
  namespace: string,
  slug: string,
  versionTag: string,
  filename: string,
  actor?: HubActorIdentity | null
): Promise<void> {
  const url = `/api/v1/studio/datasets/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionTag)}/files/${encodeURIComponent(filename)}/download`;
  const res = await fetch(url, { headers: buildAuthHeaders(actor) });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to download dataset artifact');
    throw new StudioApiError(err.message, res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function fetchWorkerStatus(actor?: HubActorIdentity | null): Promise<WorkerProbeResult> {
  const res = await fetch('/api/v1/studio/worker/status', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to probe compute worker');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as WorkerProbeResult;
}

export async function fetchStudioJobs(
  actor?: HubActorIdentity | null
): Promise<{ items: FineTuneJobRecord[]; total: number; resourceLimits: WorkerResourceLimits }> {
  const res = await fetch('/api/v1/studio/jobs', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to load training jobs');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as {
    items: FineTuneJobRecord[];
    total: number;
    resourceLimits: WorkerResourceLimits;
  };
}

export async function createTrainingJob(
  config: TrainingConfigSpec,
  actor?: HubActorIdentity | null
): Promise<{ job: FineTuneJobRecord }> {
  const res = await fetch('/api/v1/studio/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to save training configuration');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { job: FineTuneJobRecord };
}

export async function startTrainingJob(
  jobId: string,
  actor?: HubActorIdentity | null
): Promise<{ job: FineTuneJobRecord }> {
  const res = await fetch(`/api/v1/studio/jobs/${encodeURIComponent(jobId)}/start`, {
    method: 'POST',
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to start compute worker');
    const payload = err.data as { workerStatus?: WorkerProbeResult; job?: FineTuneJobRecord } | undefined;
    throw new StudioApiError(err.message, res.status, {
      workerStatus: payload?.workerStatus,
      job: payload?.job,
    });
  }
  return (await res.json()) as { job: FineTuneJobRecord };
}

export async function cancelTrainingJob(
  jobId: string,
  actor?: HubActorIdentity | null
): Promise<{ job: FineTuneJobRecord }> {
  const res = await fetch(`/api/v1/studio/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to cancel training job');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { job: FineTuneJobRecord };
}

export async function deleteTrainingJob(
  jobId: string,
  actor?: HubActorIdentity | null
): Promise<{ message: string }> {
  const res = await fetch(`/api/v1/studio/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to delete training job');
    throw new StudioApiError(err.message, res.status);
  }
  return (await res.json()) as { message: string };
}

export async function fetchCheckpointFileBlob(
  jobId: string,
  checkpointName: string,
  filename: string,
  actor?: HubActorIdentity | null
): Promise<File> {
  const url = `/api/v1/studio/jobs/${encodeURIComponent(jobId)}/checkpoints/${encodeURIComponent(checkpointName)}/files/${encodeURIComponent(filename)}/download`;
  const res = await fetch(url, { headers: buildAuthHeaders(actor) });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to fetch checkpoint file');
    throw new StudioApiError(err.message, res.status);
  }
  const blob = await res.blob();
  return new File([blob], filename, { type: blob.type || 'application/octet-stream' });
}

export async function downloadCheckpointFile(
  jobId: string,
  checkpointName: string,
  filename: string,
  actor?: HubActorIdentity | null
): Promise<void> {
  const url = `/api/v1/studio/jobs/${encodeURIComponent(jobId)}/checkpoints/${encodeURIComponent(checkpointName)}/files/${encodeURIComponent(filename)}/download`;
  const res = await fetch(url, { headers: buildAuthHeaders(actor) });
  if (!res.ok) {
    const err = await parseErrorPayload(res, 'Failed to download checkpoint file');
    throw new StudioApiError(err.message, res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}
