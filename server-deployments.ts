import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { HubActor, HubRepositoryRecord } from './server-hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

export interface DeploymentRevisionRecord {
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

export interface DeploymentRecord {
  id: string;
  slug: string;
  owner: string;
  modelId: string;
  ollamaModelTag: string;
  activeRevision: number;
  engine: ServingEngine;
  visibility: 'public' | 'private';
  status: DeploymentStatus;
  rateLimitRpm: number;
  dailyTokenQuota: number;
  versions: DeploymentRevisionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface ManagedApiKeyRecord {
  id: string;
  owner: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: string[];
  rateLimitRpm: number;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
}

export interface TenantQuotaRecord {
  user: string;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
  monthlyTokenLimit: number;
  maxConcurrentRequests: number;
  updatedAt: string;
}

export interface InferenceRequestLogRecord {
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

interface DeploymentsDiskState {
  deployments: DeploymentRecord[];
  apiKeys: ManagedApiKeyRecord[];
  quotas: TenantQuotaRecord[];
  requestLogs: InferenceRequestLogRecord[];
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

const DEPLOYMENTS_STATE_FILE = path.resolve(__dirname, '.openforge-deployments.json');
const HUB_STATE_FILE = path.resolve(__dirname, '.openforge-hub.json');

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const VLLM_BASE_URL = (process.env.VLLM_BASE_URL || '').trim().replace(/\/$/, '');
const OLLAMA_ALLOWED_MODELS = (
  process.env.OLLAMA_ALLOWED_MODELS ||
  'llama3.2:1b,llama3.2:3b,llama3.1:8b,qwen2.5-coder:7b,qwen2.5-coder:14b,deepseek-r1:8b,deepseek-r1:14b,mistral:7b,nomic-embed-text:latest'
)
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const SAFE_TAG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_SCOPES = ['inference:invoke', 'deployments:read', 'analytics:read'];
const VALID_SCOPES = new Set([
  'inference:invoke',
  'inference:read',
  'deployments:read',
  'deployments:write',
  'analytics:read',
]);

// Sliding-window rate limit buckets (keyId -> unix ms timestamps)
const rateWindows = new Map<string, number[]>();
// Active in-flight concurrency tracking (deploymentSlug -> count)
const inflightRequests = new Map<string, number>();

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function clampNum(value: unknown, fallback: number, min: number, max: number, round = false): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const c = Math.min(max, Math.max(min, n));
  return round ? Math.round(c) : c;
}

function containerImageForEngine(engine: ServingEngine): string {
  return engine === 'vllm' ? 'vllm/vllm-openai:v0.7.2' : 'ollama/ollama:0.5.7';
}

function sanitizeResourceLimits(input?: Partial<ContainerResourceLimits>): ContainerResourceLimits {
  return {
    cpuCores: clampNum(input?.cpuCores, 4, 0.5, 64),
    memoryGb: clampNum(input?.memoryGb, 16, 2, 512, true),
    gpuProfile: String(input?.gpuProfile || '1x L40S (48GB)').trim().slice(0, 64) || '1x L40S (48GB)',
    maxConcurrency: clampNum(input?.maxConcurrency, 8, 1, 128, true),
    maxInputTokens: clampNum(input?.maxInputTokens, 8192, 128, 131072, true),
    maxOutputTokens: clampNum(input?.maxOutputTokens, 2048, 64, 16384, true),
    timeoutSeconds: clampNum(input?.timeoutSeconds, 60, 5, 300, true),
    pidsLimit: 256,
    readOnlyRootfs: true,
    dropAllCaps: true,
    nonRootUid: 10001,
    networkIsolation: input?.networkIsolation === 'egress_disabled' ? 'egress_disabled' : 'internal_bridge',
  };
}

function seedDeploymentsState(): DeploymentsDiskState {
  const now = new Date().toISOString();
  return {
    deployments: [
      {
        id: 'dep-coder-32b',
        slug: 'prod-coder-7b-ollama',
        owner: 'achen_infra',
        modelId: 'openforge/qwen2.5-coder-32b',
        ollamaModelTag: 'qwen2.5-coder:7b',
        activeRevision: 1,
        engine: 'ollama',
        visibility: 'public',
        status: 'healthy',
        rateLimitRpm: 120,
        dailyTokenQuota: 500000,
        createdAt: now,
        updatedAt: now,
        versions: [
          {
            revision: 1,
            modelVersion: 'v1.0.0',
            engine: 'ollama',
            containerImage: 'ollama/ollama:0.5.7',
            resourceLimits: sanitizeResourceLimits({
              cpuCores: 4,
              memoryGb: 16,
              gpuProfile: '1x L40S (48GB)',
              maxConcurrency: 8,
              maxInputTokens: 8192,
              maxOutputTokens: 2048,
              timeoutSeconds: 60,
            }),
            releaseNotes: 'Initial verified GGUF serving container.',
            isActive: true,
            createdBy: 'achen_infra',
            createdAt: now,
          },
        ],
      },
      {
        id: 'dep-deepseek-14b',
        slug: 'staging-deepseek-14b-vllm',
        owner: 'achen_infra',
        modelId: 'deepseek-ai/deepseek-r1-distill-14b',
        ollamaModelTag: 'deepseek-r1:14b',
        activeRevision: 1,
        engine: 'vllm',
        visibility: 'public',
        status: 'healthy',
        rateLimitRpm: 60,
        dailyTokenQuota: 300000,
        createdAt: now,
        updatedAt: now,
        versions: [
          {
            revision: 1,
            modelVersion: 'v1.0.0',
            engine: 'vllm',
            containerImage: 'vllm/vllm-openai:v0.7.2',
            resourceLimits: sanitizeResourceLimits({
              cpuCores: 8,
              memoryGb: 48,
              gpuProfile: '1x A100 (80GB)',
              maxConcurrency: 16,
              maxInputTokens: 16384,
              maxOutputTokens: 4096,
              timeoutSeconds: 90,
            }),
            releaseNotes: 'Isolated vLLM OpenAI-compatible serving revision.',
            isActive: true,
            createdBy: 'achen_infra',
            createdAt: now,
          },
        ],
      },
    ],
    apiKeys: [],
    quotas: [
      {
        user: 'achen_infra',
        dailyRequestLimit: 2000,
        dailyTokenLimit: 500000,
        monthlyTokenLimit: 10000000,
        maxConcurrentRequests: 8,
        updatedAt: now,
      },
    ],
    requestLogs: [],
  };
}

function loadDeploymentsState(): DeploymentsDiskState {
  try {
    if (fs.existsSync(DEPLOYMENTS_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DEPLOYMENTS_STATE_FILE, 'utf8')) as Partial<DeploymentsDiskState>;
      if (Array.isArray(parsed.deployments)) {
        return {
          deployments: parsed.deployments,
          apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
          quotas: Array.isArray(parsed.quotas) ? parsed.quotas : [],
          requestLogs: Array.isArray(parsed.requestLogs) ? parsed.requestLogs : [],
        };
      }
    }
  } catch {
    // Re-seed if unreadable
  }
  const seeded = seedDeploymentsState();
  saveDeploymentsState(seeded);
  return seeded;
}

function saveDeploymentsState(state: DeploymentsDiskState): void {
  try {
    fs.writeFileSync(
      DEPLOYMENTS_STATE_FILE,
      JSON.stringify(
        {
          deployments: state.deployments,
          apiKeys: state.apiKeys,
          quotas: state.quotas,
          requestLogs: state.requestLogs.slice(0, 1000),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch {
    // Ignore on read-only fs
  }
}

function readHubRepositories(): HubRepositoryRecord[] {
  try {
    if (!fs.existsSync(HUB_STATE_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(HUB_STATE_FILE, 'utf8')) as {
      repositories?: HubRepositoryRecord[];
    };
    return Array.isArray(parsed.repositories) ? parsed.repositories : [];
  } catch {
    return [];
  }
}

function listEligibleModelsForActor(actor: HubActor | null): EligibleModelCandidate[] {
  const repos = readHubRepositories();
  const candidates: EligibleModelCandidate[] = [];

  for (const r of repos) {
    const isOwnerOrAdmin = Boolean(actor && (actor.role === 'admin' || actor.user === r.owner));
    if (r.visibility === 'private' && !isOwnerOrAdmin) continue;

    let eligible = true;
    let ineligibleReason: string | undefined;

    if (r.scanStatus === 'quarantined' || r.scanStatus === 'flagged') {
      eligible = false;
      ineligibleReason = `Blocked by security scanner (status: ${r.scanStatus})`;
    } else if (!r.verifiedScan) {
      eligible = false;
      ineligibleReason = 'Artifacts have not passed malware and format verification';
    } else if (r.licenseStatus === 'missing') {
      eligible = false;
      ineligibleReason = 'Missing verified license metadata';
    }

    const recommendedEngine: ServingEngine = r.fileFormat === 'GGUF' ? 'ollama' : 'vllm';
    candidates.push({
      id: r.id,
      source: 'model_hub',
      modelVersion: r.currentVersion || 'v1.0.0',
      architecture: r.architecture,
      fileFormat: r.fileFormat,
      recommendedEngine,
      visibility: r.visibility,
      eligible,
      ineligibleReason,
    });
  }

  for (const tag of OLLAMA_ALLOWED_MODELS) {
    if (candidates.some((c) => c.id === tag)) continue;
    candidates.push({
      id: tag,
      source: 'ollama_allowlist',
      modelVersion: 'latest',
      architecture: 'Ollama Runtime',
      fileFormat: 'GGUF',
      recommendedEngine: 'ollama',
      visibility: 'public',
      eligible: true,
    });
  }

  return candidates;
}

function getOrCreateQuota(state: DeploymentsDiskState, user: string): TenantQuotaRecord {
  let quota = state.quotas.find((q) => q.user === user);
  if (!quota) {
    quota = {
      user,
      dailyRequestLimit: 2000,
      dailyTokenLimit: 500000,
      monthlyTokenLimit: 10000000,
      maxConcurrentRequests: 8,
      updatedAt: new Date().toISOString(),
    };
    state.quotas.push(quota);
    saveDeploymentsState(state);
  }
  return quota;
}

// Sanitized public DTO: strips internal endpoints, host paths, and private model metadata
function toPublicDeploymentView(dep: DeploymentRecord, logs: InferenceRequestLogRecord[]) {
  const activeRev = dep.versions.find((v) => v.isActive) ?? dep.versions[0];
  const depLogs = logs.filter((l) => l.deploymentSlug === dep.slug);
  const latencies = depLogs.map((l) => l.latencyMs).sort((a, b) => a - b);
  const p95LatencyMs =
    latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : null;
  const avgLatencyMs =
    latencies.length > 0 ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length) : null;
  const tpsValues = depLogs.map((l) => l.tokensPerSec).filter((v): v is number => typeof v === 'number' && v > 0);
  const avgTokensPerSec =
    tpsValues.length > 0 ? Math.round((tpsValues.reduce((s, n) => s + n, 0) / tpsValues.length) * 10) / 10 : null;
  const totalTokens = depLogs.reduce((s, l) => s + l.totalTokens, 0);

  return {
    id: dep.id,
    slug: dep.slug,
    owner: dep.owner,
    modelId: dep.visibility === 'private' ? `private/${dep.slug}` : dep.modelId,
    activeRevision: dep.activeRevision,
    modelVersion: activeRev?.modelVersion || 'v1.0.0',
    engine: dep.engine,
    visibility: dep.visibility,
    status: dep.status,
    rateLimitRpm: dep.rateLimitRpm,
    dailyTokenQuota: dep.dailyTokenQuota,
    endpointPath: `/v1/deployments/${dep.slug}/chat/completions`,
    completionsPath: `/v1/deployments/${dep.slug}/completions`,
    openaiEndpointPath: '/v1/chat/completions',
    containerIsolation: {
      isolated: true,
      containerImage: activeRev?.containerImage || containerImageForEngine(dep.engine),
      resourceLimits: activeRev?.resourceLimits || sanitizeResourceLimits(),
      hostFilesExposed: false,
    },
    versions: dep.versions.map((v) => ({
      revision: v.revision,
      modelVersion: v.modelVersion,
      engine: v.engine,
      containerImage: v.containerImage,
      resourceLimits: v.resourceLimits,
      releaseNotes: v.releaseNotes,
      isActive: v.isActive,
      createdBy: v.createdBy,
      createdAt: v.createdAt,
    })),
    metrics: {
      totalRequests: depLogs.length,
      totalTokens,
      avgLatencyMs,
      p95LatencyMs,
      avgTokensPerSec,
      activeConcurrency: inflightRequests.get(dep.slug) || 0,
    },
    createdAt: dep.createdAt,
    updatedAt: dep.updatedAt,
  };
}

function toPublicApiKeyView(key: ManagedApiKeyRecord) {
  return {
    id: key.id,
    owner: key.owner,
    name: key.name,
    prefix: key.prefix,
    scopes: key.scopes,
    rateLimitRpm: key.rateLimitRpm,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt || null,
    expiresAt: key.expiresAt || null,
    revokedAt: key.revokedAt || null,
  };
}

function mapRepoTagToOllamaTag(modelId: string, overrideTag?: string): string {
  if (overrideTag && /^[a-zA-Z0-9._:/-]+$/.test(overrideTag)) return overrideTag;
  if (!modelId.includes('/')) return modelId;
  const slug = modelId.split('/')[1] || modelId;
  if (slug.includes('qwen2.5-coder')) return 'qwen2.5-coder:7b';
  if (slug.includes('deepseek-r1')) return 'deepseek-r1:14b';
  if (slug.includes('llama-3.3')) return 'llama3.1:8b';
  if (slug.includes('nomic-embed')) return 'nomic-embed-text:latest';
  return slug;
}

export function registerDeploymentRoutes(
  app: express.Application,
  deps: {
    getRequestActor: (req: express.Request) => HubActor | null;
    requireRuntimeUser: (req: express.Request, res: express.Response) => HubActor | null;
  }
) {
  const state = loadDeploymentsState();

  const recordLog = (entry: Omit<InferenceRequestLogRecord, 'id' | 'requestId' | 'createdAt'>) => {
    const log: InferenceRequestLogRecord = {
      id: `req_${crypto.randomUUID().slice(0, 12)}`,
      requestId: `req-${crypto.randomUUID().slice(0, 16)}`,
      createdAt: new Date().toISOString(),
      ...entry,
    };
    state.requestLogs.unshift(log);
    saveDeploymentsState(state);
    return log;
  };

  const authenticateInferenceApiKey = (req: express.Request): ManagedApiKeyRecord | null => {
    const xApiKey = String(req.headers['x-api-key'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const rawKey = xApiKey || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');
    if (!rawKey) return null;

    const digest = sha256Hex(rawKey);
    const key = state.apiKeys.find((k) => k.keyHash === digest && !k.revokedAt);
    if (!key) return null;
    if (key.expiresAt && new Date(key.expiresAt).getTime() < Date.now()) return null;

    key.lastUsedAt = new Date().toISOString();
    saveDeploymentsState(state);
    return key;
  };

  // --- Eligible Models Check ---
  app.get('/api/v1/deployments/eligible-models', (req, res) => {
    const actor = deps.getRequestActor(req);
    const models = listEligibleModelsForActor(actor);
    res.json({ items: models, total: models.length });
  });

  // --- Serving Runtime Probe (sanitized: never leaks host URLs or filesystem paths) ---
  app.get('/api/v1/deployments/runtime-status', async (_req, res) => {
    let ollamaReachable = false;
    try {
      const r = await fetch(`${OLLAMA_BASE_URL}/api/version`, { signal: AbortSignal.timeout(1500) });
      ollamaReachable = r.ok;
    } catch {
      ollamaReachable = false;
    }

    let vllmReachable = false;
    if (VLLM_BASE_URL) {
      try {
        const r = await fetch(`${VLLM_BASE_URL}/v1/models`, { signal: AbortSignal.timeout(1500) });
        vllmReachable = r.ok;
      } catch {
        vllmReachable = false;
      }
    }

    res.json({
      isolatedContainers: {
        ollama: {
          available: ollamaReachable,
          image: 'ollama/ollama:0.5.7',
          networkMode: 'internal_bridge',
          readOnlyRootfs: true,
        },
        vllm: {
          configured: Boolean(VLLM_BASE_URL),
          available: vllmReachable,
          image: 'vllm/vllm-openai:v0.7.2',
          networkMode: 'internal_bridge',
          readOnlyRootfs: true,
        },
      },
    });
  });

  // --- Scoped API Keys CRUD (SHA-256 hashed on server) ---
  app.get('/api/v1/deployments/api-keys', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const keys = state.apiKeys
      .filter((k) => actor.role === 'admin' || k.owner === actor.user)
      .map(toPublicApiKeyView);
    res.json({ items: keys, total: keys.length });
  });

  app.post('/api/v1/deployments/api-keys', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = (req.body || {}) as {
      name?: string;
      scopes?: string[];
      rateLimitRpm?: number;
      expiresInDays?: number | null;
    };
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) {
      res.status(400).json({ error: 'API key name is required.' });
      return;
    }

    const requestedScopes = Array.isArray(body.scopes)
      ? body.scopes.map((s) => String(s).trim()).filter((s) => VALID_SCOPES.has(s))
      : [];
    const scopes = requestedScopes.length > 0 ? requestedScopes : DEFAULT_SCOPES;
    const rateLimitRpm = clampNum(body.rateLimitRpm, 120, 1, 10000, true);
    const expiresInDays =
      body.expiresInDays !== undefined && body.expiresInDays !== null
        ? clampNum(body.expiresInDays, 90, 1, 3650, true)
        : null;

    const rawToken = `of_live_${crypto.randomBytes(16).toString('hex')}`;
    const prefix = rawToken.slice(0, 14);
    const keyHash = sha256Hex(rawToken);
    const now = new Date();
    const record: ManagedApiKeyRecord = {
      id: `key_${crypto.randomUUID().slice(0, 10)}`,
      owner: actor.user,
      name,
      prefix,
      keyHash,
      scopes,
      rateLimitRpm,
      createdAt: now.toISOString(),
      expiresAt: expiresInDays
        ? new Date(now.getTime() + expiresInDays * 86400_000).toISOString()
        : undefined,
    };

    state.apiKeys.unshift(record);
    saveDeploymentsState(state);
    res.status(201).json({
      apiKey: toPublicApiKeyView(record),
      plaintextKey: rawToken,
    });
  });

  app.delete('/api/v1/deployments/api-keys/:id', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const key = state.apiKeys.find((k) => k.id === req.params.id);
    if (!key || (actor.role !== 'admin' && key.owner !== actor.user)) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    key.revokedAt = new Date().toISOString();
    saveDeploymentsState(state);
    res.json({ apiKey: toPublicApiKeyView(key) });
  });

  // --- Usage Quotas ---
  app.get('/api/v1/deployments/quotas', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const quota = getOrCreateQuota(state, actor.user);
    const dayAgo = Date.now() - 86400_000;
    const monthAgo = Date.now() - 30 * 86400_000;

    const userLogs = state.requestLogs.filter((l) => l.owner === actor.user);
    const logs24h = userLogs.filter((l) => new Date(l.createdAt).getTime() >= dayAgo);
    const logs30d = userLogs.filter((l) => new Date(l.createdAt).getTime() >= monthAgo);

    res.json({
      quota,
      usage: {
        requests24h: logs24h.length,
        tokens24h: logs24h.reduce((s, l) => s + l.totalTokens, 0),
        tokens30d: logs30d.reduce((s, l) => s + l.totalTokens, 0),
      },
    });
  });

  app.put('/api/v1/deployments/quotas', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = (req.body || {}) as Partial<TenantQuotaRecord>;
    const quota = getOrCreateQuota(state, actor.user);
    quota.dailyRequestLimit = clampNum(body.dailyRequestLimit, quota.dailyRequestLimit, 5, 1000000, true);
    quota.dailyTokenLimit = clampNum(body.dailyTokenLimit, quota.dailyTokenLimit, 100, 500000000, true);
    quota.monthlyTokenLimit = clampNum(body.monthlyTokenLimit, quota.monthlyTokenLimit, 1000, 5000000000, true);
    quota.maxConcurrentRequests = clampNum(body.maxConcurrentRequests, quota.maxConcurrentRequests, 1, 128, true);
    quota.updatedAt = new Date().toISOString();
    saveDeploymentsState(state);
    res.json({ quota });
  });

  // --- Usage Analytics & Sanitized Request Logs ---
  app.get('/api/v1/deployments/analytics', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const slugFilter = String(req.query.slug || '').trim();
    const visibleDeployments = state.deployments.filter(
      (d) => d.visibility === 'public' || actor.role === 'admin' || d.owner === actor.user
    );
    const visibleSlugs = new Set(visibleDeployments.map((d) => d.slug));

    const filteredLogs = state.requestLogs.filter((l) => {
      if (actor.role !== 'admin' && l.owner !== actor.user && !visibleSlugs.has(l.deploymentSlug)) {
        return false;
      }
      if (slugFilter && l.deploymentSlug !== slugFilter) return false;
      return true;
    });

    const latencies = filteredLogs.map((l) => l.latencyMs).sort((a, b) => a - b);
    const percentile = (p: number) =>
      latencies.length > 0
        ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]
        : 0;
    const ttfts = filteredLogs.map((l) => l.ttftMs).filter((v): v is number => typeof v === 'number');
    const tpsList = filteredLogs
      .map((l) => l.tokensPerSec)
      .filter((v): v is number => typeof v === 'number' && v > 0);

    const byDeploymentMap = new Map<
      string,
      {
        slug: string;
        requests: number;
        successRequests: number;
        errorRequests: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        latencies: number[];
      }
    >();

    for (const l of filteredLogs) {
      let item = byDeploymentMap.get(l.deploymentSlug);
      if (!item) {
        item = {
          slug: l.deploymentSlug,
          requests: 0,
          successRequests: 0,
          errorRequests: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          latencies: [],
        };
        byDeploymentMap.set(l.deploymentSlug, item);
      }
      item.requests += 1;
      if (l.statusCode >= 200 && l.statusCode < 300) item.successRequests += 1;
      else item.errorRequests += 1;
      item.promptTokens += l.promptTokens;
      item.completionTokens += l.completionTokens;
      item.totalTokens += l.totalTokens;
      item.latencies.push(l.latencyMs);
    }

    const perDeployment = Array.from(byDeploymentMap.values()).map((d) => {
      const sorted = [...d.latencies].sort((a, b) => a - b);
      return {
        slug: d.slug,
        requests: d.requests,
        successRequests: d.successRequests,
        errorRequests: d.errorRequests,
        promptTokens: d.promptTokens,
        completionTokens: d.completionTokens,
        totalTokens: d.totalTokens,
        avgLatencyMs: Math.round(sorted.reduce((s, n) => s + n, 0) / Math.max(1, sorted.length)),
        p95LatencyMs: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
      };
    });

    res.json({
      summary: {
        totalRequests: filteredLogs.length,
        successRequests: filteredLogs.filter((l) => l.statusCode >= 200 && l.statusCode < 300).length,
        rateLimitedRequests: filteredLogs.filter((l) => l.statusCode === 429).length,
        errorRequests: filteredLogs.filter((l) => l.statusCode >= 400 && l.statusCode !== 429).length,
        promptTokens: filteredLogs.reduce((s, l) => s + l.promptTokens, 0),
        completionTokens: filteredLogs.reduce((s, l) => s + l.completionTokens, 0),
        totalTokens: filteredLogs.reduce((s, l) => s + l.totalTokens, 0),
        avgLatencyMs:
          latencies.length > 0 ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length) : 0,
        p50LatencyMs: percentile(0.5),
        p95LatencyMs: percentile(0.95),
        avgTtftMs: ttfts.length > 0 ? Math.round(ttfts.reduce((s, n) => s + n, 0) / ttfts.length) : null,
        avgTokensPerSec:
          tpsList.length > 0
            ? Math.round((tpsList.reduce((s, n) => s + n, 0) / tpsList.length) * 10) / 10
            : null,
      },
      perDeployment,
    });
  });

  app.get('/api/v1/deployments/logs', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const slugFilter = String(req.query.slug || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    const limit = clampNum(req.query.limit, 60, 1, 200, true);

    const items = state.requestLogs
      .filter((l) => {
        if (actor.role !== 'admin' && l.owner !== actor.user) return false;
        if (slugFilter && l.deploymentSlug !== slugFilter) return false;
        if (statusFilter === '2xx' && (l.statusCode < 200 || l.statusCode >= 300)) return false;
        if (statusFilter === '4xx' && (l.statusCode < 400 || l.statusCode >= 500)) return false;
        if (statusFilter === '5xx' && l.statusCode < 500) return false;
        return true;
      })
      .slice(0, limit);

    res.json({ items, total: items.length });
  });

  // --- Deployment CRUD & Version Lifecycle ---
  app.get('/api/v1/deployments', (req, res) => {
    const actor = deps.getRequestActor(req);
    const items = state.deployments
      .filter((d) => d.visibility === 'public' || (actor && (actor.role === 'admin' || d.owner === actor.user)))
      .map((d) => toPublicDeploymentView(d, state.requestLogs));
    res.json({ items, total: items.length });
  });

  app.post('/api/v1/deployments', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = (req.body || {}) as Partial<{
      slug: string;
      modelId: string;
      modelVersion: string;
      engine: ServingEngine;
      visibility: 'public' | 'private';
      rateLimitRpm: number;
      dailyTokenQuota: number;
      resourceLimits: Partial<ContainerResourceLimits>;
      releaseNotes: string;
    }>;

    const slug = String(body.slug || '').trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      res.status(400).json({
        error: 'Endpoint slug must be 3-80 lowercase alphanumeric characters or hyphens (e.g. prod-coder-7b).',
      });
      return;
    }
    if (state.deployments.some((d) => d.slug === slug)) {
      res.status(409).json({ error: `Deployment endpoint "${slug}" already exists.` });
      return;
    }

    const modelId = String(body.modelId || '').trim();
    const candidates = listEligibleModelsForActor(actor);
    const matched = candidates.find((c) => c.id === modelId);
    if (!matched) {
      res.status(404).json({ error: `Model "${modelId}" was not found or is outside your access scope.` });
      return;
    }
    if (!matched.eligible) {
      res.status(400).json({
        error: `Model "${modelId}" is not eligible for deployment: ${matched.ineligibleReason || 'failed safety gate'}.`,
      });
      return;
    }

    const engine: ServingEngine = body.engine === 'vllm' ? 'vllm' : 'ollama';
    const modelVersion = String(body.modelVersion || matched.modelVersion || 'v1.0.0').trim();
    if (!SAFE_TAG_RE.test(modelVersion)) {
      res.status(400).json({ error: 'Invalid model version tag.' });
      return;
    }

    // Enforce private repository deployment cannot become public accidentally
    const visibility: 'public' | 'private' =
      matched.visibility === 'private' ? 'private' : body.visibility === 'private' ? 'private' : 'public';

    const limits = sanitizeResourceLimits(body.resourceLimits);
    const now = new Date().toISOString();

    const record: DeploymentRecord = {
      id: `dep_${crypto.randomUUID().slice(0, 10)}`,
      slug,
      owner: actor.user,
      modelId: matched.id,
      ollamaModelTag: mapRepoTagToOllamaTag(matched.id),
      activeRevision: 1,
      engine,
      visibility,
      status: 'healthy',
      rateLimitRpm: clampNum(body.rateLimitRpm, 120, 1, 10000, true),
      dailyTokenQuota: clampNum(body.dailyTokenQuota, 500000, 1000, 100000000, true),
      versions: [
        {
          revision: 1,
          modelVersion,
          engine,
          containerImage: containerImageForEngine(engine),
          resourceLimits: limits,
          releaseNotes: String(body.releaseNotes || '').trim() || 'Initial isolated serving deployment.',
          isActive: true,
          createdBy: actor.user,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    state.deployments.unshift(record);
    saveDeploymentsState(state);
    res.status(201).json({ deployment: toPublicDeploymentView(record, state.requestLogs) });
  });

  app.post('/api/v1/deployments/:slug/versions', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const dep = state.deployments.find((d) => d.slug === req.params.slug);
    if (!dep || (actor.role !== 'admin' && dep.owner !== actor.user)) {
      res.status(404).json({ error: 'Deployment not found or write access denied.' });
      return;
    }

    const body = (req.body || {}) as Partial<{
      modelVersion: string;
      engine: ServingEngine;
      rateLimitRpm: number;
      resourceLimits: Partial<ContainerResourceLimits>;
      releaseNotes: string;
    }>;
    const modelVersion = String(body.modelVersion || '').trim();
    if (!SAFE_TAG_RE.test(modelVersion)) {
      res.status(400).json({ error: 'Valid modelVersion tag is required.' });
      return;
    }

    const engine: ServingEngine = body.engine === 'vllm' ? 'vllm' : body.engine === 'ollama' ? 'ollama' : dep.engine;
    const nextRev = Math.max(0, ...dep.versions.map((v) => v.revision)) + 1;
    const prevActive = dep.versions.find((v) => v.isActive) ?? dep.versions[0];
    const limits = sanitizeResourceLimits(body.resourceLimits ?? prevActive?.resourceLimits);
    const now = new Date().toISOString();

    for (const v of dep.versions) v.isActive = false;
    dep.versions.unshift({
      revision: nextRev,
      modelVersion,
      engine,
      containerImage: containerImageForEngine(engine),
      resourceLimits: limits,
      releaseNotes: String(body.releaseNotes || '').trim() || `Revision ${nextRev} (${modelVersion})`,
      isActive: true,
      createdBy: actor.user,
      createdAt: now,
    });

    dep.activeRevision = nextRev;
    dep.engine = engine;
    if (body.rateLimitRpm !== undefined) {
      dep.rateLimitRpm = clampNum(body.rateLimitRpm, dep.rateLimitRpm, 1, 10000, true);
    }
    dep.updatedAt = now;
    saveDeploymentsState(state);
    res.status(201).json({ deployment: toPublicDeploymentView(dep, state.requestLogs) });
  });

  app.post('/api/v1/deployments/:slug/versions/:revision/activate', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const dep = state.deployments.find((d) => d.slug === req.params.slug);
    if (!dep || (actor.role !== 'admin' && dep.owner !== actor.user)) {
      res.status(404).json({ error: 'Deployment not found or write access denied.' });
      return;
    }

    const revNum = Number(req.params.revision);
    const target = dep.versions.find((v) => v.revision === revNum);
    if (!target) {
      res.status(404).json({ error: `Revision ${req.params.revision} not found.` });
      return;
    }

    for (const v of dep.versions) v.isActive = v.revision === revNum;
    dep.activeRevision = target.revision;
    dep.engine = target.engine;
    dep.updatedAt = new Date().toISOString();
    saveDeploymentsState(state);
    res.json({ deployment: toPublicDeploymentView(dep, state.requestLogs) });
  });

  app.patch('/api/v1/deployments/:slug/status', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const dep = state.deployments.find((d) => d.slug === req.params.slug);
    if (!dep || (actor.role !== 'admin' && dep.owner !== actor.user)) {
      res.status(404).json({ error: 'Deployment not found or access denied.' });
      return;
    }

    const body = (req.body || {}) as {
      status?: DeploymentStatus;
      rateLimitRpm?: number;
      dailyTokenQuota?: number;
    };
    if (body.status && ['healthy', 'degraded', 'paused', 'stopped'].includes(body.status)) {
      dep.status = body.status;
    }
    if (body.rateLimitRpm !== undefined) {
      dep.rateLimitRpm = clampNum(body.rateLimitRpm, dep.rateLimitRpm, 1, 10000, true);
    }
    if (body.dailyTokenQuota !== undefined) {
      dep.dailyTokenQuota = clampNum(body.dailyTokenQuota, dep.dailyTokenQuota, 1000, 100000000, true);
    }
    dep.updatedAt = new Date().toISOString();
    saveDeploymentsState(state);
    res.json({ deployment: toPublicDeploymentView(dep, state.requestLogs) });
  });

  app.delete('/api/v1/deployments/:slug', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const idx = state.deployments.findIndex((d) => d.slug === req.params.slug);
    if (idx === -1) {
      res.status(404).json({ error: 'Deployment not found.' });
      return;
    }
    const dep = state.deployments[idx];
    if (actor.role !== 'admin' && dep.owner !== actor.user) {
      res.status(403).json({ error: 'Only the deployment owner can remove this endpoint.' });
      return;
    }
    state.deployments.splice(idx, 1);
    saveDeploymentsState(state);
    res.json({ deleted: req.params.slug });
  });

  // =========================================================================
  // PUBLIC / AUTHENTICATED INFERENCE GATEWAY ENDPOINTS (/v1/*)
  // Strictly enforces API key auth, rate limiting, quotas, resource caps,
  // streaming SSE support, and ZERO internal infrastructure/file disclosure.
  // =========================================================================

  app.get('/v1/models', (req, res) => {
    const apiKey = authenticateInferenceApiKey(req);
    if (!apiKey) {
      res.status(401).json({
        error: { code: 'invalid_api_key', message: 'Valid Authorization Bearer token or X-API-Key header required.' },
      });
      return;
    }

    const accessible = state.deployments
      .filter((d) => d.visibility === 'public' || d.owner === apiKey.owner)
      .map((d) => ({
        id: d.slug,
        object: 'model',
        created: Math.floor(new Date(d.createdAt).getTime() / 1000),
        owned_by: d.visibility === 'private' ? 'private' : d.owner,
        engine: d.engine,
        status: d.status,
      }));

    res.json({ object: 'list', data: accessible });
  });

  const handleDeploymentInference = async (
    req: express.Request,
    res: express.Response,
    targetSlug: string,
    mode: 'chat' | 'completions'
  ) => {
    const started = performance.now();
    const apiKey = authenticateInferenceApiKey(req);
    if (!apiKey) {
      res.status(401).json({
        error: {
          code: 'invalid_api_key',
          message: 'Valid Authorization Bearer token or X-API-Key header required.',
        },
      });
      return;
    }

    const canInvoke = apiKey.scopes.includes('inference:invoke') || apiKey.scopes.includes('inference:read');
    if (!canInvoke) {
      recordLog({
        deploymentSlug: targetSlug,
        revision: 0,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream: false,
        statusCode: 403,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        ttftMs: null,
        tokensPerSec: null,
        errorCode: 'insufficient_scope',
      });
      res.status(403).json({
        error: { code: 'insufficient_scope', message: 'API key requires inference:invoke scope.' },
      });
      return;
    }

    const dep = state.deployments.find((d) => d.slug === targetSlug);
    if (!dep) {
      res.status(404).json({
        error: { code: 'deployment_not_found', message: `Deployment "${targetSlug}" not found.` },
      });
      return;
    }

    if (dep.visibility === 'private' && dep.owner !== apiKey.owner) {
      recordLog({
        deploymentSlug: dep.slug,
        revision: dep.activeRevision,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream: false,
        statusCode: 403,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        ttftMs: null,
        tokensPerSec: null,
        errorCode: 'private_deployment_forbidden',
      });
      res.status(403).json({
        error: { code: 'private_deployment_forbidden', message: 'Access denied to private deployment.' },
      });
      return;
    }

    const body = (req.body || {}) as {
      messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      prompt?: string;
      temperature?: number;
      max_tokens?: number;
      stream?: boolean;
    };

    const stream = Boolean(body.stream);
    const messages =
      mode === 'chat'
        ? Array.isArray(body.messages)
          ? body.messages
          : []
        : body.prompt
          ? [{ role: 'user' as const, content: String(body.prompt) }]
          : [];

    if (messages.length === 0 || messages.some((m) => typeof m?.content !== 'string' || !m.content.trim())) {
      res.status(400).json({
        error: {
          code: 'invalid_request',
          message:
            mode === 'chat'
              ? 'Request body must include a non-empty messages array.'
              : 'Request body must include a non-empty prompt string.',
        },
      });
      return;
    }

    if (dep.status === 'paused' || dep.status === 'stopped') {
      recordLog({
        deploymentSlug: dep.slug,
        revision: dep.activeRevision,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream,
        statusCode: 503,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        ttftMs: null,
        tokensPerSec: null,
        errorCode: 'deployment_inactive',
      });
      res.status(503).json({
        error: {
          code: 'deployment_inactive',
          message: `Deployment is currently ${dep.status}. Resume the deployment before invoking inference.`,
        },
      });
      return;
    }

    // 1. Sliding-window 60s Rate Limiting (min of API key RPM and deployment RPM)
    const effectiveRpm = Math.min(apiKey.rateLimitRpm, dep.rateLimitRpm);
    const nowMs = Date.now();
    const bucketKey = `${apiKey.id}:${dep.slug}`;
    const recentHits = (rateWindows.get(bucketKey) ?? []).filter((ts) => ts > nowMs - 60_000);
    if (recentHits.length >= effectiveRpm) {
      rateWindows.set(bucketKey, recentHits);
      const resetSec = Math.max(1, Math.ceil((recentHits[0] + 60_000 - nowMs) / 1000));
      recordLog({
        deploymentSlug: dep.slug,
        revision: dep.activeRevision,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream,
        statusCode: 429,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        ttftMs: null,
        tokensPerSec: null,
        errorCode: 'rate_limit_exceeded',
      });
      res.setHeader('Retry-After', String(resetSec));
      res.setHeader('X-RateLimit-Limit', String(effectiveRpm));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('X-RateLimit-Reset', String(resetSec));
      res.status(429).json({
        error: {
          code: 'rate_limit_exceeded',
          message: `Rate limit exceeded (${effectiveRpm} requests/min). Retry in ${resetSec}s.`,
        },
      });
      return;
    }
    recentHits.push(nowMs);
    rateWindows.set(bucketKey, recentHits);
    const remainingRpm = Math.max(0, effectiveRpm - recentHits.length);

    res.setHeader('X-RateLimit-Limit', String(effectiveRpm));
    res.setHeader('X-RateLimit-Remaining', String(remainingRpm));

    // 2. Enforce Daily & Monthly Quotas
    const quota = getOrCreateQuota(state, apiKey.owner);
    const dayAgo = nowMs - 86400_000;
    const monthAgo = nowMs - 30 * 86400_000;
    const ownerLogs = state.requestLogs.filter((l) => l.owner === apiKey.owner);
    const ownerLogs24h = ownerLogs.filter((l) => new Date(l.createdAt).getTime() >= dayAgo);
    const ownerTokens24h = ownerLogs24h.reduce((s, l) => s + l.totalTokens, 0);
    const ownerTokens30d = ownerLogs
      .filter((l) => new Date(l.createdAt).getTime() >= monthAgo)
      .reduce((s, l) => s + l.totalTokens, 0);
    const depTokens24h = state.requestLogs
      .filter((l) => l.deploymentSlug === dep.slug && new Date(l.createdAt).getTime() >= dayAgo)
      .reduce((s, l) => s + l.totalTokens, 0);

    let quotaViolation: string | null = null;
    if (ownerLogs24h.length >= quota.dailyRequestLimit) quotaViolation = 'Daily request quota exceeded.';
    else if (ownerTokens24h >= quota.dailyTokenLimit) quotaViolation = 'Daily token quota exceeded.';
    else if (ownerTokens30d >= quota.monthlyTokenLimit) quotaViolation = 'Monthly token quota exceeded.';
    else if (depTokens24h >= dep.dailyTokenQuota) quotaViolation = 'Deployment daily token quota exceeded.';

    if (quotaViolation) {
      recordLog({
        deploymentSlug: dep.slug,
        revision: dep.activeRevision,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream,
        statusCode: 429,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
        ttftMs: null,
        tokensPerSec: null,
        errorCode: 'quota_exceeded',
      });
      res.status(429).json({ error: { code: 'quota_exceeded', message: quotaViolation } });
      return;
    }

    // 3. Validate Resource Limits (input tokens, output tokens, concurrency)
    const activeRev = dep.versions.find((v) => v.isActive) ?? dep.versions[0];
    const limits = activeRev?.resourceLimits || sanitizeResourceLimits();
    const estPromptTokens = estimateTokens(messages.map((m) => m.content).join('\n'));
    if (estPromptTokens > limits.maxInputTokens) {
      res.status(400).json({
        error: {
          code: 'context_length_exceeded',
          message: `Estimated input tokens (${estPromptTokens}) exceed container limit (${limits.maxInputTokens}).`,
        },
      });
      return;
    }

    const currentInflight = inflightRequests.get(dep.slug) || 0;
    const maxConcurrent = Math.min(limits.maxConcurrency, quota.maxConcurrentRequests);
    if (currentInflight >= maxConcurrent) {
      res.status(429).json({
        error: {
          code: 'concurrency_limit_exceeded',
          message: `Active concurrency limit (${maxConcurrent}) reached for this deployment.`,
        },
      });
      return;
    }

    const temperature = clampNum(body.temperature, 0.2, 0, 2);
    const maxTokens = clampNum(body.max_tokens, Math.min(512, limits.maxOutputTokens), 1, limits.maxOutputTokens, true);

    inflightRequests.set(dep.slug, currentInflight + 1);
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), limits.timeoutSeconds * 1000);
    req.on('close', () => abortController.abort());

    try {
      // Proxy strictly to server-configured isolated serving container
      if (dep.engine === 'vllm' && !VLLM_BASE_URL) {
        recordLog({
          deploymentSlug: dep.slug,
          revision: dep.activeRevision,
          owner: apiKey.owner,
          apiKeyId: apiKey.id,
          apiKeyPrefix: apiKey.prefix,
          endpoint: req.path,
          stream,
          statusCode: 503,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
          ttftMs: null,
          tokensPerSec: null,
          errorCode: 'serving_runtime_unavailable',
        });
        res.status(503).json({
          error: {
            code: 'serving_runtime_unavailable',
            message: 'Isolated vLLM serving container is not connected to this deployment.',
          },
        });
        return;
      }

      const upstreamUrl =
        dep.engine === 'vllm' ? `${VLLM_BASE_URL}/v1/chat/completions` : `${OLLAMA_BASE_URL}/api/chat`;
      const upstreamPayload =
        dep.engine === 'vllm'
          ? {
              model: dep.modelId,
              messages,
              temperature,
              max_tokens: maxTokens,
              stream,
            }
          : {
              model: dep.ollamaModelTag,
              messages,
              options: { temperature, num_predict: maxTokens },
              stream,
            };

      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(upstreamPayload),
          signal: abortController.signal,
        });
      } catch {
        recordLog({
          deploymentSlug: dep.slug,
          revision: dep.activeRevision,
          owner: apiKey.owner,
          apiKeyId: apiKey.id,
          apiKeyPrefix: apiKey.prefix,
          endpoint: req.path,
          stream,
          statusCode: 503,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
          ttftMs: null,
          tokensPerSec: null,
          errorCode: 'serving_runtime_unreachable',
        });
        // Strict privacy: never leak OLLAMA_BASE_URL / VLLM_BASE_URL or host error stack
        res.status(503).json({
          error: {
            code: 'serving_runtime_unreachable',
            message: 'Isolated model-serving container is unreachable.',
          },
        });
        return;
      }

      if (!upstream.ok) {
        recordLog({
          deploymentSlug: dep.slug,
          revision: dep.activeRevision,
          owner: apiKey.owner,
          apiKeyId: apiKey.id,
          apiKeyPrefix: apiKey.prefix,
          endpoint: req.path,
          stream,
          statusCode: 502,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
          ttftMs: null,
          tokensPerSec: null,
          errorCode: 'serving_upstream_error',
        });
        res.status(502).json({
          error: {
            code: 'serving_upstream_error',
            message: 'Model container returned an execution error.',
          },
        });
        return;
      }

      const completionId = `chatcmpl-${crypto.randomUUID().slice(0, 16)}`;
      const createdUnix = Math.floor(Date.now() / 1000);

      if (!stream) {
        const raw = (await upstream.json()) as Record<string, unknown>;
        const latencyMs = Math.max(1, Math.round(performance.now() - started));

        let assistantText = '';
        let promptTokens = estPromptTokens;
        let completionTokens = 0;

        if (dep.engine === 'vllm') {
          const choices = Array.isArray(raw.choices) ? (raw.choices as Array<{ message?: { content?: string } }>) : [];
          assistantText = String(choices[0]?.message?.content || '');
          const usage = (raw.usage || {}) as { prompt_tokens?: number; completion_tokens?: number };
          promptTokens = Number(usage.prompt_tokens || estPromptTokens);
          completionTokens = Number(usage.completion_tokens || estimateTokens(assistantText));
        } else {
          const msg = (raw.message || {}) as { content?: string };
          assistantText = String(msg.content || '');
          promptTokens = Number(raw.prompt_eval_count || estPromptTokens);
          completionTokens = Number(raw.eval_count || estimateTokens(assistantText));
        }

        const tokPerSec =
          latencyMs > 0 && completionTokens > 0
            ? Math.round((completionTokens / (latencyMs / 1000)) * 10) / 10
            : null;

        const logged = recordLog({
          deploymentSlug: dep.slug,
          revision: dep.activeRevision,
          owner: apiKey.owner,
          apiKeyId: apiKey.id,
          apiKeyPrefix: apiKey.prefix,
          endpoint: req.path,
          stream: false,
          statusCode: 200,
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          latencyMs,
          ttftMs: null,
          tokensPerSec: tokPerSec,
          errorCode: null,
        });

        res.setHeader('X-OpenForge-Request-Id', logged.requestId);
        if (mode === 'completions') {
          res.json({
            id: completionId,
            object: 'text_completion',
            created: createdUnix,
            model: dep.slug,
            choices: [{ index: 0, text: assistantText, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: promptTokens,
              completion_tokens: completionTokens,
              total_tokens: promptTokens + completionTokens,
            },
          });
        } else {
          res.json({
            id: completionId,
            object: 'chat.completion',
            created: createdUnix,
            model: dep.slug,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: assistantText },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: promptTokens,
              completion_tokens: completionTokens,
              total_tokens: promptTokens + completionTokens,
            },
          });
        }
        return;
      }

      // Streaming SSE Mode (OpenAI-compatible SSE chunks)
      if (!upstream.body) {
        res.status(502).json({ error: { code: 'empty_stream', message: 'Container returned empty stream.' } });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let ttftMs: number | null = null;
      let promptTokens = estPromptTokens;
      let completionTokens = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          if (dep.engine === 'vllm') {
            if (trimmed.startsWith('data:')) {
              const payloadStr = trimmed.slice(5).trim();
              if (payloadStr === '[DONE]') continue;
              if (ttftMs === null) ttftMs = Math.max(1, Math.round(performance.now() - started));
              res.write(`data: ${payloadStr}\n\n`);
              try {
                const parsed = JSON.parse(payloadStr) as {
                  choices?: Array<{ delta?: { content?: string } }>;
                  usage?: { prompt_tokens?: number; completion_tokens?: number };
                };
                const txt = parsed.choices?.[0]?.delta?.content || '';
                if (txt) completionTokens += estimateTokens(txt);
                if (parsed.usage) {
                  promptTokens = Number(parsed.usage.prompt_tokens || promptTokens);
                  completionTokens = Number(parsed.usage.completion_tokens || completionTokens);
                }
              } catch {
                // skip
              }
            }
          } else {
            try {
              const chunk = JSON.parse(trimmed) as {
                message?: { content?: string };
                done?: boolean;
                prompt_eval_count?: number;
                eval_count?: number;
              };
              const delta = chunk.message?.content || '';
              if (delta) {
                if (ttftMs === null) ttftMs = Math.max(1, Math.round(performance.now() - started));
                completionTokens += 1;
                const sseChunk = {
                  id: completionId,
                  object: 'chat.completion.chunk',
                  created: createdUnix,
                  model: dep.slug,
                  choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
                };
                res.write(`data: ${JSON.stringify(sseChunk)}\n\n`);
              }
              if (chunk.done) {
                if (chunk.prompt_eval_count) promptTokens = Number(chunk.prompt_eval_count);
                if (chunk.eval_count) completionTokens = Number(chunk.eval_count);
                const endChunk = {
                  id: completionId,
                  object: 'chat.completion.chunk',
                  created: createdUnix,
                  model: dep.slug,
                  choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                  usage: {
                    prompt_tokens: promptTokens,
                    completion_tokens: completionTokens,
                    total_tokens: promptTokens + completionTokens,
                  },
                };
                res.write(`data: ${JSON.stringify(endChunk)}\n\n`);
              }
            } catch {
              // ignore partial line
            }
          }
        }
      }

      res.write('data: [DONE]\n\n');
      res.end();

      const totalLatency = Math.max(1, Math.round(performance.now() - started));
      const tokPerSec =
        totalLatency > 0 && completionTokens > 0
          ? Math.round((completionTokens / (totalLatency / 1000)) * 10) / 10
          : null;

      recordLog({
        deploymentSlug: dep.slug,
        revision: dep.activeRevision,
        owner: apiKey.owner,
        apiKeyId: apiKey.id,
        apiKeyPrefix: apiKey.prefix,
        endpoint: req.path,
        stream: true,
        statusCode: 200,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        latencyMs: totalLatency,
        ttftMs,
        tokensPerSec: tokPerSec,
        errorCode: null,
      });
    } finally {
      clearTimeout(timeoutId);
      inflightRequests.set(dep.slug, Math.max(0, (inflightRequests.get(dep.slug) || 1) - 1));
    }
  };

  app.post('/v1/deployments/:slug/chat/completions', (req, res) => {
    void handleDeploymentInference(req, res, String(req.params.slug || '').trim(), 'chat');
  });

  app.post('/v1/deployments/:slug/completions', (req, res) => {
    void handleDeploymentInference(req, res, String(req.params.slug || '').trim(), 'completions');
  });

  app.post('/v1/chat/completions', (req, res) => {
    const modelParam = String((req.body as { model?: string })?.model || '').trim();
    if (!modelParam) {
      res.status(400).json({
        error: { code: 'missing_model', message: 'Field "model" (deployment slug) is required.' },
      });
      return;
    }
    void handleDeploymentInference(req, res, modelParam, 'chat');
  });
}
