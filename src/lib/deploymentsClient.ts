import type { HubActorIdentity } from './hubClient';

export type ServingEngine = 'ollama' | 'vllm';
export type DeploymentStatus = 'healthy' | 'degraded' | 'paused' | 'stopped';

export interface ContainerResourceLimits {
  cpuCores: number;
  memoryGb: number;
  gpuProfile: string;
  maxConcurrency: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  timeoutSeconds: number;
  pidsLimit: number;
  readOnlyRootfs: boolean;
  dropAllCaps: boolean;
  nonRootUid: number;
  networkIsolation: 'internal_bridge' | 'egress_disabled';
}

export interface DeploymentRevisionView {
  revision: number;
  modelVersion: string;
  engine: ServingEngine;
  containerImage: string;
  resourceLimits: ContainerResourceLimits;
  releaseNotes: string;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
}

export interface PublicDeploymentView {
  id: string;
  slug: string;
  owner: string;
  modelId: string;
  activeRevision: number;
  modelVersion: string;
  engine: ServingEngine;
  visibility: 'public' | 'private';
  status: DeploymentStatus;
  rateLimitRpm: number;
  dailyTokenQuota: number;
  endpointPath: string;
  completionsPath: string;
  openaiEndpointPath: string;
  containerIsolation: {
    isolated: boolean;
    containerImage: string;
    resourceLimits: ContainerResourceLimits;
    hostFilesExposed: boolean;
  };
  versions: DeploymentRevisionView[];
  metrics: {
    totalRequests: number;
    totalTokens: number;
    avgLatencyMs: number | null;
    p95LatencyMs: number | null;
    avgTokensPerSec: number | null;
    activeConcurrency: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface EligibleModelCandidate {
  id: string;
  source: 'model_hub' | 'ollama_allowlist';
  modelVersion: string;
  architecture: string;
  fileFormat: string;
  recommendedEngine: ServingEngine;
  visibility: 'public' | 'private';
  eligible: boolean;
  ineligibleReason?: string;
}

export interface ManagedApiKeyView {
  id: string;
  owner: string;
  name: string;
  prefix: string;
  scopes: string[];
  rateLimitRpm: number;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface TenantQuotaView {
  quota: {
    user: string;
    dailyRequestLimit: number;
    dailyTokenLimit: number;
    monthlyTokenLimit: number;
    maxConcurrentRequests: number;
    updatedAt: string;
  };
  usage: {
    requests24h: number;
    tokens24h: number;
    tokens30d: number;
  };
}

export interface InferenceRequestLogView {
  id: string;
  requestId: string;
  deploymentSlug: string;
  revision: number;
  owner: string;
  apiKeyId?: string;
  apiKeyPrefix: string;
  endpoint: string;
  stream: boolean;
  statusCode: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  ttftMs: number | null;
  tokensPerSec: number | null;
  errorCode: string | null;
  createdAt: string;
}

export interface DeploymentAnalyticsSummary {
  totalRequests: number;
  successRequests: number;
  rateLimitedRequests: number;
  errorRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgTtftMs: number | null;
  avgTokensPerSec: number | null;
}

export interface DeploymentAnalyticsBreakdown {
  slug: string;
  requests: number;
  successRequests: number;
  errorRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
}

export interface ServingRuntimeStatus {
  isolatedContainers: {
    ollama: {
      available: boolean;
      image: string;
      networkMode: string;
      readOnlyRootfs: boolean;
    };
    vllm: {
      configured: boolean;
      available: boolean;
      image: string;
      networkMode: string;
      readOnlyRootfs: boolean;
    };
  };
}

function buildAuthHeaders(actor?: HubActorIdentity | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (actor?.handle) {
    headers['x-openforge-user'] = actor.handle;
    headers['x-openforge-role'] = actor.role?.toLowerCase().includes('admin') ? 'admin' : 'user';
  }
  return headers;
}

async function extractError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string | { message?: string } };
    if (typeof data?.error === 'string') return data.error;
    if (data?.error && typeof data.error === 'object' && data.error.message) {
      return data.error.message;
    }
  } catch {
    // ignore
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchEligibleModels(actor?: HubActorIdentity | null) {
  const res = await fetch('/api/v1/deployments/eligible-models', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load eligible models'));
  return (await res.json()) as { items: EligibleModelCandidate[]; total: number };
}

export async function fetchServingRuntimeStatus(): Promise<ServingRuntimeStatus> {
  const res = await fetch('/api/v1/deployments/runtime-status');
  if (!res.ok) throw new Error(await extractError(res, 'Failed to inspect runtime containers'));
  return (await res.json()) as ServingRuntimeStatus;
}

export async function fetchDeployments(actor?: HubActorIdentity | null) {
  const res = await fetch('/api/v1/deployments', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load deployments'));
  return (await res.json()) as { items: PublicDeploymentView[]; total: number };
}

export async function createDeployment(
  payload: {
    slug: string;
    modelId: string;
    modelVersion: string;
    engine: ServingEngine;
    visibility: 'public' | 'private';
    rateLimitRpm: number;
    dailyTokenQuota: number;
    resourceLimits: Partial<ContainerResourceLimits>;
    releaseNotes: string;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch('/api/v1/deployments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to provision deployment'));
  return (await res.json()) as { deployment: PublicDeploymentView };
}

export async function createDeploymentVersion(
  slug: string,
  payload: {
    modelVersion: string;
    engine: ServingEngine;
    rateLimitRpm?: number;
    resourceLimits?: Partial<ContainerResourceLimits>;
    releaseNotes: string;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch(`/api/v1/deployments/${encodeURIComponent(slug)}/versions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to publish deployment revision'));
  return (await res.json()) as { deployment: PublicDeploymentView };
}

export async function activateDeploymentVersion(
  slug: string,
  revision: number,
  actor?: HubActorIdentity | null
) {
  const res = await fetch(
    `/api/v1/deployments/${encodeURIComponent(slug)}/versions/${revision}/activate`,
    { method: 'POST', headers: buildAuthHeaders(actor) }
  );
  if (!res.ok) throw new Error(await extractError(res, 'Failed to activate revision'));
  return (await res.json()) as { deployment: PublicDeploymentView };
}

export async function updateDeploymentSettings(
  slug: string,
  patch: { status?: DeploymentStatus; rateLimitRpm?: number; dailyTokenQuota?: number },
  actor?: HubActorIdentity | null
) {
  const res = await fetch(`/api/v1/deployments/${encodeURIComponent(slug)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to update deployment settings'));
  return (await res.json()) as { deployment: PublicDeploymentView };
}

export async function deleteDeployment(slug: string, actor?: HubActorIdentity | null) {
  const res = await fetch(`/api/v1/deployments/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to delete deployment'));
  return (await res.json()) as { deleted: string };
}

export async function fetchManagedApiKeys(actor?: HubActorIdentity | null) {
  const res = await fetch('/api/v1/deployments/api-keys', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load API keys'));
  return (await res.json()) as { items: ManagedApiKeyView[]; total: number };
}

export async function createManagedApiKey(
  payload: {
    name: string;
    scopes: string[];
    rateLimitRpm: number;
    expiresInDays?: number | null;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch('/api/v1/deployments/api-keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to create API key'));
  return (await res.json()) as { apiKey: ManagedApiKeyView; plaintextKey: string };
}

export async function revokeManagedApiKey(keyId: string, actor?: HubActorIdentity | null) {
  const res = await fetch(`/api/v1/deployments/api-keys/${encodeURIComponent(keyId)}`, {
    method: 'DELETE',
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to revoke API key'));
  return (await res.json()) as { apiKey: ManagedApiKeyView };
}

export async function fetchQuotas(actor?: HubActorIdentity | null): Promise<TenantQuotaView> {
  const res = await fetch('/api/v1/deployments/quotas', {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load quotas'));
  return (await res.json()) as TenantQuotaView;
}

export async function updateQuotas(
  payload: {
    dailyRequestLimit: number;
    dailyTokenLimit: number;
    monthlyTokenLimit: number;
    maxConcurrentRequests: number;
  },
  actor?: HubActorIdentity | null
) {
  const res = await fetch('/api/v1/deployments/quotas', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(actor) },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to update quotas'));
  return (await res.json()) as { quota: TenantQuotaView['quota'] };
}

export async function fetchDeploymentAnalytics(
  slug?: string,
  actor?: HubActorIdentity | null
) {
  const qs = slug ? `?slug=${encodeURIComponent(slug)}` : '';
  const res = await fetch(`/api/v1/deployments/analytics${qs}`, {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load usage analytics'));
  return (await res.json()) as {
    summary: DeploymentAnalyticsSummary;
    perDeployment: DeploymentAnalyticsBreakdown[];
  };
}

export async function fetchDeploymentLogs(
  params?: { slug?: string; status?: string; limit?: number },
  actor?: HubActorIdentity | null
) {
  const qs = new URLSearchParams();
  if (params?.slug) qs.set('slug', params.slug);
  if (params?.status) qs.set('status', params.status);
  if (params?.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await fetch(`/api/v1/deployments/logs${query ? `?${query}` : ''}`, {
    headers: buildAuthHeaders(actor),
  });
  if (!res.ok) throw new Error(await extractError(res, 'Failed to load request logs'));
  return (await res.json()) as { items: InferenceRequestLogView[]; total: number };
}
