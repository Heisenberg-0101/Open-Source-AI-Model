export type HubTask =
  | 'chat'
  | 'code'
  | 'reasoning'
  | 'vision'
  | 'embedding'
  | 'tool-calling'
  | 'summarization';

export type ArtifactScanStatus = 'clean' | 'flagged' | 'quarantined';
export type LicenseVerificationStatus = 'verified' | 'custom_pending_review' | 'missing';
export type RepoVisibility = 'public' | 'private';
export type RepoPermissionLevel = 'read' | 'write' | 'admin';

export interface HubArtifactRecord {
  id: string;
  filename: string;
  relativePath: string;
  format: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA' | 'Config' | 'Documentation';
  quantization?: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
  downloads: number;
  scanStatus: ArtifactScanStatus;
  executableSafe: boolean;
  formatVerified: boolean;
  scanFindings: string[];
  scannedAt: string;
  uploadedBy: string;
  createdAt: string;
}

export interface HubVersionRecord {
  tag: string;
  format: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
  quantization?: string;
  releaseNotes: string;
  modelfile: string;
  createdBy: string;
  createdAt: string;
  artifacts: HubArtifactRecord[];
}

export interface HubPermissionEntry {
  user: string;
  permission: RepoPermissionLevel;
  grantedBy: string;
  updatedAt: string;
}

export interface HubSafetyReport {
  id: string;
  repoId: string;
  reporter: string;
  category: 'malware' | 'unsafe_weights' | 'license_violation' | 'misleading_card' | 'inappropriate_content';
  severity: 'low' | 'medium' | 'high' | 'critical';
  reason: string;
  artifactFilename?: string;
  status: 'open' | 'investigating' | 'resolved' | 'quarantined';
  createdAt: string;
}

export interface HubStorageQuota {
  user: string;
  usedBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  usagePercent: number;
}

export interface HubActorIdentity {
  handle?: string;
  role?: string;
}

function buildAuthHeaders(actor?: HubActorIdentity | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (actor?.handle) {
    headers['x-openforge-user'] = actor.handle;
    headers['x-openforge-role'] = actor.role?.toLowerCase().includes('admin') ? 'admin' : 'user';
  }
  return headers;
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return `${fallback} (HTTP ${res.status})`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(2) : val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export async function fetchStorageQuota(actor?: HubActorIdentity | null): Promise<HubStorageQuota> {
  const res = await fetch('/api/v1/hub/quota', { headers: buildAuthHeaders(actor) });
  if (!res.ok) throw new Error(await parseError(res, 'Failed to fetch storage quota'));
  return (await res.json()) as HubStorageQuota;
}

export async function fetchHubModels(
  params?: {
    search?: string;
    task?: string;
    architecture?: string;
    framework?: string;
    format?: string;
    bookmarked?: boolean;
  },
  actor?: HubActorIdentity | null
) {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.task && params.task !== 'all') qs.set('task', params.task);
  if (params?.architecture && params.architecture !== 'all') qs.set('architecture', params.architecture);
  if (params?.framework && params.framework !== 'all') qs.set('framework', params.framework);
  if (params?.format && params.format !== 'all') qs.set('format', params.format);
  if (params?.bookmarked) qs.set('bookmarked', 'true');
  const query = qs.toString();
  const res = await fetch(`/api/v1/hub/models${query ? `?${query}` : ''}`, {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Failed to load model repositories'));
  return (await res.json()) as { items: unknown[]; total: number };
}

export async function fetchHubRepoDetail(
  namespace: string,
  slug: string,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}`,
    { headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to load model repository'));
  return (await res.json()) as { repository: unknown; reports: HubSafetyReport[] };
}

export async function createHubRepo(
  payload: {
    namespace: string;
    slug: string;
    name: string;
    creator: string;
    task: HubTask;
    supportedTasks: HubTask[];
    architecture: string;
    framework: string;
    parametersB: number;
    contextLength: number;
    fileFormat: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
    license: string;
    visibility: RepoVisibility;
    summary: string;
    readmeMarkdown: string;
    versionTag: string;
    quantizationTag: string;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch('/api/v1/hub/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Failed to create model repository'));
  return (await res.json()) as { repository: unknown };
}

export async function updateHubRepo(
  namespace: string,
  slug: string,
  patch: Record<string, unknown>,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify(patch),
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to update repository'));
  return (await res.json()) as { repository: unknown };
}

export async function createRepoVersion(
  namespace: string,
  slug: string,
  payload: {
    tag: string;
    format: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
    quantization?: string;
    releaseNotes: string;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to create version'));
  return (await res.json()) as { version: HubVersionRecord; repository: unknown };
}

export async function uploadRepoArtifact(
  namespace: string,
  slug: string,
  versionTag: string,
  file: File,
  quantization?: string,
  actor?: HubActorIdentity | null
) {
  const buffer = await file.arrayBuffer();
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'X-Artifact-Filename': file.name,
    ...buildAuthHeaders(actor),
  };
  if (quantization) headers['X-Artifact-Quantization'] = quantization;

  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionTag)}/upload`,
    {
      method: 'POST',
      headers,
      body: buffer,
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Upload failed'));
  return (await res.json()) as {
    artifact: HubArtifactRecord;
    repository: unknown;
    quarantined: boolean;
  };
}

export async function downloadRepoArtifact(
  namespace: string,
  slug: string,
  versionTag: string,
  filename: string,
  actor?: HubActorIdentity | null
): Promise<void> {
  const url = `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/versions/${encodeURIComponent(versionTag)}/files/${encodeURIComponent(filename)}/download`;
  const res = await fetch(url, { headers: buildAuthHeaders(actor) });
  if (!res.ok) throw new Error(await parseError(res, 'Download failed'));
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

export async function toggleRepoStar(
  namespace: string,
  slug: string,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/star`,
    { method: 'POST', headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to update star'));
  return (await res.json()) as { starred: boolean; stars: number; repository: unknown };
}

export async function toggleRepoBookmark(
  namespace: string,
  slug: string,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/bookmark`,
    { method: 'POST', headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to update bookmark'));
  return (await res.json()) as { bookmarked: boolean; bookmarkedBy: string[]; repository: unknown };
}

export async function verifyRepoLicense(
  namespace: string,
  slug: string,
  license: string,
  attestCompliance: boolean,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/license/verify`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify({ license, attestCompliance }),
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to verify license'));
  return (await res.json()) as { repository: unknown };
}

export async function updateRepoPermission(
  namespace: string,
  slug: string,
  user: string,
  permission: RepoPermissionLevel,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/permissions`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify({ user, permission }),
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to grant permission'));
  return (await res.json()) as { permissions: HubPermissionEntry[]; repository: unknown };
}

export async function revokeRepoPermission(
  namespace: string,
  slug: string,
  username: string,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/permissions/${encodeURIComponent(username)}`,
    { method: 'DELETE', headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to revoke permission'));
  return (await res.json()) as { permissions: HubPermissionEntry[]; repository: unknown };
}

export async function submitSafetyReport(
  namespace: string,
  slug: string,
  payload: {
    category: HubSafetyReport['category'];
    severity: HubSafetyReport['severity'];
    reason: string;
    artifactFilename?: string;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/hub/models/${encodeURIComponent(namespace)}/${encodeURIComponent(slug)}/reports`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) throw new Error(await parseError(res, 'Failed to submit safety report'));
  return (await res.json()) as { report: HubSafetyReport; repository: unknown };
}
