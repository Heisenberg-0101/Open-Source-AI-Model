import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { registerModelHubRoutes } from './server-hub.js';
import { registerStudioRoutes } from './server-studio.js';
import { registerDeploymentRoutes } from './server-deployments.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Strictly server-configured Ollama base URL (never user-supplied)
const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const OLLAMA_ENFORCE_ALLOWLIST = process.env.OLLAMA_ENFORCE_ALLOWLIST !== 'false';
const OLLAMA_ALLOWED_MODELS = (
  process.env.OLLAMA_ALLOWED_MODELS ||
  'llama3.2:1b,llama3.2:3b,llama3.1:8b,qwen2.5-coder:7b,qwen2.5-coder:14b,deepseek-r1:8b,deepseek-r1:14b,mistral:7b,nomic-embed-text:latest'
)
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

const MODEL_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,158}$/;

interface OllamaConfigRecord {
  model_name: string;
  system_prompt: string;
  temperature: number;
  top_p: number;
  num_ctx: number;
  num_predict: number;
  keep_alive: string;
  updated_at: string;
}

const modelConfigs = new Map<string, OllamaConfigRecord>();

interface PlaygroundTurnRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  pane?: 'single' | 'A' | 'B';
  parentTurnId?: string;
  latencyMs?: number;
  ttftMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  tokensPerSec?: number | null;
  cancelled?: boolean;
  error?: string;
}

interface PlaygroundConversationRecord {
  id: string;
  owner: string;
  title: string;
  mode: 'single' | 'compare';
  modelA: string;
  modelB: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  numCtx: number;
  messages: PlaygroundTurnRecord[];
  createdAt: string;
  updatedAt: string;
}

const CONVERSATIONS_FILE = path.resolve(__dirname, '.openforge-conversations.json');

function readConversationStore(): PlaygroundConversationRecord[] {
  try {
    if (!fs.existsSync(CONVERSATIONS_FILE)) return [];
    const raw = fs.readFileSync(CONVERSATIONS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PlaygroundConversationRecord[]) : [];
  } catch {
    return [];
  }
}

function writeConversationStore(items: PlaygroundConversationRecord[]): void {
  try {
    fs.writeFileSync(CONVERSATIONS_FILE, JSON.stringify(items.slice(0, 200), null, 2), 'utf-8');
  } catch {
    // Ignore write failure in read-only filesystems
  }
}

const conversationStore: PlaygroundConversationRecord[] = readConversationStore();

interface PromptVersionSnapshotRecord {
  version: number;
  note: string;
  systemPrompt: string;
  userTemplate: string;
  variables: Record<string, string>;
  temperature: number;
  maxTokens: number;
  topP: number;
  numCtx: number;
  createdAt: string;
}

interface StudioPromptRecord {
  id: string;
  owner: string;
  slug: string;
  category: string;
  description: string;
  version: number;
  systemPrompt: string;
  userTemplate: string;
  variables: Record<string, string>;
  temperature: number;
  maxTokens: number;
  topP: number;
  numCtx: number;
  sharedToCommunity: boolean;
  versions: PromptVersionSnapshotRecord[];
  updatedAt: string;
}

interface PromptRunOutputRecord {
  pane: 'A' | 'B';
  modelId: string;
  modelLabel: string;
  content: string;
  latencyMs?: number;
  ttftMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  tokensPerSec?: number | null;
  error?: string;
  ruleChecks?: Array<{ label: string; passed: boolean; detail: string }>;
  humanScore?: number; // 1-5 rubric score
  humanNotes?: string;
}

interface PromptExecutionRunRecord {
  id: string;
  owner: string;
  promptId: string;
  promptSlug: string;
  promptVersion: number;
  compiledSystem: string;
  compiledUser: string;
  estimatedInputTokens: number;
  variables: Record<string, string>;
  temperature: number;
  maxTokens: number;
  outputs: PromptRunOutputRecord[];
  createdAt: string;
}

interface PromptStudioDiskState {
  prompts: StudioPromptRecord[];
  runs: PromptExecutionRunRecord[];
}

const PROMPTS_FILE = path.resolve(__dirname, '.openforge-prompts.json');

function readPromptStudioStore(): PromptStudioDiskState {
  try {
    if (!fs.existsSync(PROMPTS_FILE)) return { prompts: [], runs: [] };
    const raw = fs.readFileSync(PROMPTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PromptStudioDiskState>;
    return {
      prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
    };
  } catch {
    return { prompts: [], runs: [] };
  }
}

function writePromptStudioStore(state: PromptStudioDiskState): void {
  try {
    fs.writeFileSync(
      PROMPTS_FILE,
      JSON.stringify(
        {
          prompts: state.prompts.slice(0, 200),
          runs: state.runs.slice(0, 300),
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch {
    // Ignore write failure in read-only filesystems
  }
}

const promptStudioStore: PromptStudioDiskState = readPromptStudioStore();

function isValidModelName(name: string): boolean {
  return MODEL_NAME_RE.test(name) && !name.includes('..');
}

function getRequestActor(req: express.Request): { user: string; role: string } | null {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const expectedToken = process.env.OPENFORGE_RUNTIME_TOKEN?.trim();
    if (expectedToken && token !== expectedToken) {
      return null;
    }
    if (!token) return null;
    const roleHeader = String(req.headers['x-openforge-role'] || 'user').toLowerCase();
    return {
      user: 'token_authenticated_user',
      role: roleHeader === 'admin' ? 'admin' : 'user',
    };
  }

  // Preview-mode header fallback is allowed only outside production
  if (!isProduction) {
    const userHeader = String(req.headers['x-openforge-user'] || '').trim();
    if (userHeader) {
      const roleHeader = String(req.headers['x-openforge-role'] || 'user').toLowerCase();
      return {
        user: userHeader,
        role: roleHeader === 'admin' ? 'admin' : 'user',
      };
    }
  }
  return null;
}

function clampFinite(value: unknown, fallback: number, min: number, max: number, round = false): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  return round ? Math.round(clamped) : clamped;
}

function requireRuntimeUser(req: express.Request, res: express.Response): { user: string; role: string } | null {
  const actor = getRequestActor(req);
  if (!actor) {
    res.status(401).json({ error: 'Authentication required to access the Ollama runtime.' });
    return null;
  }
  return actor;
}

function requireRuntimeAdmin(req: express.Request, res: express.Response): { user: string; role: string } | null {
  const actor = requireRuntimeUser(req, res);
  if (!actor) return null;
  if (actor.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required for this model operation.' });
    return null;
  }
  return actor;
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'openforge-control-plane',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  registerModelHubRoutes(app, { getRequestActor, requireRuntimeUser });
  registerStudioRoutes(app, { getRequestActor, requireRuntimeUser });
  registerDeploymentRoutes(app, { getRequestActor, requireRuntimeUser });

  // --- Playground Conversation History CRUD ---
  app.get('/api/v1/playground/conversations', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const mine = conversationStore
      .filter((c) => c.owner === actor.user)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    res.json({ conversations: mine });
  });

  app.post('/api/v1/playground/conversations', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const body = (req.body || {}) as Partial<PlaygroundConversationRecord>;
    const now = new Date().toISOString();
    const record: PlaygroundConversationRecord = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : crypto.randomUUID(),
      owner: actor.user,
      title: String(body.title || 'New Conversation').trim().slice(0, 140) || 'New Conversation',
      mode: body.mode === 'compare' ? 'compare' : 'single',
      modelA: String(body.modelA || '').slice(0, 160),
      modelB: String(body.modelB || '').slice(0, 160),
      systemPrompt: String(body.systemPrompt || '').slice(0, 16000),
      temperature: clampFinite(body.temperature, 0.2, 0, 2),
      maxTokens: clampFinite(body.maxTokens, 2048, 64, 32768, true),
      topP: clampFinite(body.topP, 0.9, 0, 1),
      numCtx: clampFinite(body.numCtx, 8192, 512, 131072, true),
      messages: Array.isArray(body.messages) ? body.messages.slice(-200) : [],
      createdAt: now,
      updatedAt: now,
    };

    const existingIdx = conversationStore.findIndex((c) => c.id === record.id && c.owner === actor.user);
    if (existingIdx >= 0) {
      conversationStore[existingIdx] = record;
    } else {
      conversationStore.unshift(record);
    }
    writeConversationStore(conversationStore);
    res.status(201).json(record);
  });

  app.put('/api/v1/playground/conversations/:id', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const convId = String(req.params.id || '').trim();
    const idx = conversationStore.findIndex((c) => c.id === convId && c.owner === actor.user);
    const body = (req.body || {}) as Partial<PlaygroundConversationRecord>;
    const now = new Date().toISOString();

    if (idx < 0) {
      const created: PlaygroundConversationRecord = {
        id: convId.slice(0, 64) || crypto.randomUUID(),
        owner: actor.user,
        title: String(body.title || 'New Conversation').trim().slice(0, 140) || 'New Conversation',
        mode: body.mode === 'compare' ? 'compare' : 'single',
        modelA: String(body.modelA || '').slice(0, 160),
        modelB: String(body.modelB || '').slice(0, 160),
        systemPrompt: String(body.systemPrompt || '').slice(0, 16000),
        temperature: clampFinite(body.temperature, 0.2, 0, 2),
        maxTokens: clampFinite(body.maxTokens, 2048, 64, 32768, true),
        topP: clampFinite(body.topP, 0.9, 0, 1),
        numCtx: clampFinite(body.numCtx, 8192, 512, 131072, true),
        messages: Array.isArray(body.messages) ? body.messages.slice(-200) : [],
        createdAt: now,
        updatedAt: now,
      };
      conversationStore.unshift(created);
      writeConversationStore(conversationStore);
      res.json(created);
      return;
    }

    const existing = conversationStore[idx];
    const updated: PlaygroundConversationRecord = {
      ...existing,
      title: body.title !== undefined ? String(body.title).trim().slice(0, 140) || existing.title : existing.title,
      mode: body.mode === 'compare' ? 'compare' : body.mode === 'single' ? 'single' : existing.mode,
      modelA: body.modelA !== undefined ? String(body.modelA).slice(0, 160) : existing.modelA,
      modelB: body.modelB !== undefined ? String(body.modelB).slice(0, 160) : existing.modelB,
      systemPrompt:
        body.systemPrompt !== undefined ? String(body.systemPrompt).slice(0, 16000) : existing.systemPrompt,
      temperature: body.temperature !== undefined ? clampFinite(body.temperature, existing.temperature, 0, 2) : existing.temperature,
      maxTokens: body.maxTokens !== undefined ? clampFinite(body.maxTokens, existing.maxTokens, 64, 32768, true) : existing.maxTokens,
      topP: body.topP !== undefined ? clampFinite(body.topP, existing.topP, 0, 1) : existing.topP,
      numCtx: body.numCtx !== undefined ? clampFinite(body.numCtx, existing.numCtx, 512, 131072, true) : existing.numCtx,
      messages: Array.isArray(body.messages) ? body.messages.slice(-200) : existing.messages,
      updatedAt: now,
    };

    conversationStore[idx] = updated;
    writeConversationStore(conversationStore);
    res.json(updated);
  });

  app.delete('/api/v1/playground/conversations/:id', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const convId = String(req.params.id || '').trim();
    const idx = conversationStore.findIndex((c) => c.id === convId && c.owner === actor.user);
    if (idx < 0) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    conversationStore.splice(idx, 1);
    writeConversationStore(conversationStore);
    res.json({ deleted: convId });
  });

  // --- Prompt Studio Library & Execution History CRUD ---
  app.get('/api/v1/prompts/studio', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const prompts = promptStudioStore.prompts.filter((p) => p.owner === actor.user);
    const runs = promptStudioStore.runs
      .filter((r) => r.owner === actor.user)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ prompts, runs });
  });

  app.put('/api/v1/prompts/studio/:id', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const id = String(req.params.id || '').trim().slice(0, 64);
    if (!id) {
      res.status(400).json({ error: 'Invalid prompt ID.' });
      return;
    }

    const body = (req.body || {}) as Partial<StudioPromptRecord>;
    const now = new Date().toISOString();
    const record: StudioPromptRecord = {
      id,
      owner: actor.user,
      slug: String(body.slug || 'untitled-prompt').trim().slice(0, 120) || 'untitled-prompt',
      category: String(body.category || 'General').trim().slice(0, 48) || 'General',
      description: String(body.description || '').slice(0, 500),
      version: clampFinite(body.version, 1, 1, 10000, true),
      systemPrompt: String(body.systemPrompt || '').slice(0, 32000),
      userTemplate: String(body.userTemplate || '').slice(0, 32000),
      variables: body.variables && typeof body.variables === 'object' ? body.variables : {},
      temperature: clampFinite(body.temperature, 0.2, 0, 2),
      maxTokens: clampFinite(body.maxTokens, 2048, 64, 32768, true),
      topP: clampFinite(body.topP, 0.9, 0, 1),
      numCtx: clampFinite(body.numCtx, 8192, 512, 131072, true),
      sharedToCommunity: Boolean(body.sharedToCommunity),
      versions: Array.isArray(body.versions) ? body.versions.slice(-50) : [],
      updatedAt: now,
    };

    const idx = promptStudioStore.prompts.findIndex((p) => p.id === id && p.owner === actor.user);
    if (idx >= 0) {
      promptStudioStore.prompts[idx] = record;
    } else {
      promptStudioStore.prompts.unshift(record);
    }
    writePromptStudioStore(promptStudioStore);
    res.json(record);
  });

  app.delete('/api/v1/prompts/studio/:id', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const id = String(req.params.id || '').trim();
    const idx = promptStudioStore.prompts.findIndex((p) => p.id === id && p.owner === actor.user);
    if (idx < 0) {
      res.status(404).json({ error: 'Prompt not found.' });
      return;
    }
    promptStudioStore.prompts.splice(idx, 1);
    writePromptStudioStore(promptStudioStore);
    res.json({ deleted: id });
  });

  app.post('/api/v1/prompts/runs', (req, res) => {
    const actor = requireRuntimeUser(req, res);
    if (!actor) return;

    const body = (req.body || {}) as Partial<PromptExecutionRunRecord>;
    const run: PromptExecutionRunRecord = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : crypto.randomUUID(),
      owner: actor.user,
      promptId: String(body.promptId || '').slice(0, 64),
      promptSlug: String(body.promptSlug || 'untitled').slice(0, 120),
      promptVersion: clampFinite(body.promptVersion, 1, 1, 10000, true),
      compiledSystem: String(body.compiledSystem || '').slice(0, 32000),
      compiledUser: String(body.compiledUser || '').slice(0, 32000),
      estimatedInputTokens: clampFinite(body.estimatedInputTokens, 0, 0, 1000000, true),
      variables: body.variables && typeof body.variables === 'object' ? body.variables : {},
      temperature: clampFinite(body.temperature, 0.2, 0, 2),
      maxTokens: clampFinite(body.maxTokens, 2048, 64, 32768, true),
      outputs: Array.isArray(body.outputs) ? body.outputs.slice(0, 4) : [],
      createdAt: body.createdAt || new Date().toISOString(),
    };

    const existingIdx = promptStudioStore.runs.findIndex((r) => r.id === run.id && r.owner === actor.user);
    if (existingIdx >= 0) {
      promptStudioStore.runs[existingIdx] = run;
    } else {
      promptStudioStore.runs.unshift(run);
    }
    writePromptStudioStore(promptStudioStore);
    res.status(201).json(run);
  });

  // --- Ollama Runtime Endpoints (proxied strictly to server OLLAMA_BASE_URL) ---
  app.get('/api/v1/runtime/ollama/health', async (req, res) => {
    if (!requireRuntimeUser(req, res)) return;

    try {
      const verRes = await fetch(`${OLLAMA_BASE_URL}/api/version`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!verRes.ok) {
        res.json({
          available: false,
          allowlist_enforced: OLLAMA_ENFORCE_ALLOWLIST,
          allowed_models: OLLAMA_ALLOWED_MODELS,
          running_count: 0,
          error: `Ollama returned HTTP ${verRes.status}`,
        });
        return;
      }
      const verJson = (await verRes.json()) as { version?: string };

      let runningCount = 0;
      try {
        const psRes = await fetch(`${OLLAMA_BASE_URL}/api/ps`, {
          signal: AbortSignal.timeout(3000),
        });
        if (psRes.ok) {
          const psJson = (await psRes.json()) as { models?: unknown[] };
          runningCount = Array.isArray(psJson.models) ? psJson.models.length : 0;
        }
      } catch {
        // ignore ps failure if version succeeded
      }

      res.json({
        available: true,
        version: verJson.version || 'unknown',
        allowlist_enforced: OLLAMA_ENFORCE_ALLOWLIST,
        allowed_models: OLLAMA_ALLOWED_MODELS,
        running_count: runningCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      res.json({
        available: false,
        allowlist_enforced: OLLAMA_ENFORCE_ALLOWLIST,
        allowed_models: OLLAMA_ALLOWED_MODELS,
        running_count: 0,
        error: `Ollama server unreachable (${msg})`,
      });
    }
  });

  app.get('/api/v1/runtime/ollama/models', async (req, res) => {
    if (!requireRuntimeUser(req, res)) return;

    try {
      const tagsRes = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
        signal: AbortSignal.timeout(6000),
      });
      if (!tagsRes.ok) {
        res.status(502).json({ error: `Ollama /api/tags returned HTTP ${tagsRes.status}` });
        return;
      }
      const tagsData = (await tagsRes.json()) as {
        models?: Array<{
          name: string;
          digest?: string;
          size?: number;
          modified_at?: string;
          details?: {
            family?: string;
            parameter_size?: string;
            quantization_level?: string;
          };
        }>;
      };

      const runningMap = new Map<string, { size_vram?: number; expires_at?: string }>();
      try {
        const psRes = await fetch(`${OLLAMA_BASE_URL}/api/ps`, {
          signal: AbortSignal.timeout(4000),
        });
        if (psRes.ok) {
          const psData = (await psRes.json()) as {
            models?: Array<{ name: string; size_vram?: number; expires_at?: string }>;
          };
          for (const rm of psData.models || []) {
            runningMap.set(rm.name, rm);
          }
        }
      } catch {
        // ignore ps secondary failure
      }

      const models = (tagsData.models || []).map((item) => {
        const running = runningMap.get(item.name);
        return {
          name: item.name,
          digest: item.digest || '',
          size_bytes: item.size || 0,
          modified_at: item.modified_at || null,
          family: item.details?.family || null,
          parameter_size: item.details?.parameter_size || null,
          quantization_level: item.details?.quantization_level || null,
          status: running ? 'loaded' : 'idle',
          size_vram_bytes: running?.size_vram || 0,
          expires_at: running?.expires_at || null,
          config: modelConfigs.get(item.name) || null,
        };
      });

      res.json({ models, running_count: runningMap.size });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama unavailable';
      res.status(503).json({ error: `Ollama server unavailable: ${msg}` });
    }
  });

  app.get('/api/v1/runtime/ollama/models/info', async (req, res) => {
    if (!requireRuntimeUser(req, res)) return;

    const modelName = String(req.query.model || '').trim();
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model identifier.' });
      return;
    }

    try {
      const upstream = await fetch(`${OLLAMA_BASE_URL}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName }),
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        const text = await upstream.text();
        res.status(upstream.status === 404 ? 404 : 502).json({
          error: text || `Ollama /api/show failed (${upstream.status})`,
        });
        return;
      }
      const data = (await upstream.json()) as Record<string, unknown>;
      res.json({
        model: modelName,
        modelfile: String(data.modelfile || ''),
        parameters: String(data.parameters || ''),
        template: String(data.template || ''),
        license: String(data.license || ''),
        details: (data.details as Record<string, unknown>) || {},
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama unavailable';
      res.status(503).json({ error: `Ollama server unavailable: ${msg}` });
    }
  });

  app.get('/api/v1/runtime/ollama/models/config', (req, res) => {
    if (!requireRuntimeUser(req, res)) return;
    const modelName = String(req.query.model || '').trim();
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model identifier.' });
      return;
    }
    res.json(modelConfigs.get(modelName) || null);
  });

  app.put('/api/v1/runtime/ollama/models/config', (req, res) => {
    if (!requireRuntimeAdmin(req, res)) return;

    const body = req.body as Partial<OllamaConfigRecord>;
    const modelName = String(body.model_name || '').trim();
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model_name.' });
      return;
    }

    const record: OllamaConfigRecord = {
      model_name: modelName,
      system_prompt: String(body.system_prompt || '').slice(0, 16000),
      temperature: clampFinite(body.temperature, 0.2, 0, 2),
      top_p: clampFinite(body.top_p, 0.9, 0, 1),
      num_ctx: clampFinite(body.num_ctx, 8192, 512, 131072, true),
      num_predict: clampFinite(body.num_predict, 2048, -1, 32768, true),
      keep_alive: /^[0-9]+(s|m|h)$|^0$|^-1$/.test(String(body.keep_alive || '5m'))
        ? String(body.keep_alive || '5m')
        : '5m',
      updated_at: new Date().toISOString(),
    };
    modelConfigs.set(modelName, record);
    res.json(record);
  });

  app.post('/api/v1/runtime/ollama/pull', async (req, res) => {
    if (!requireRuntimeAdmin(req, res)) return;

    const modelName = String((req.body as { model?: string })?.model || '').trim();
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model name.' });
      return;
    }
    if (OLLAMA_ENFORCE_ALLOWLIST && !OLLAMA_ALLOWED_MODELS.includes(modelName)) {
      res.status(403).json({
        error: `Model '${modelName}' is not in the server's controlled allowlist.`,
      });
      return;
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${OLLAMA_BASE_URL}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, stream: true }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama unreachable';
      res.status(503).json({ error: `Ollama server unavailable: ${msg}` });
      return;
    }

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '');
      res.status(upstream.status >= 400 ? upstream.status : 502).json({
        error: text || `Ollama pull failed (HTTP ${upstream.status})`,
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    try {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line) as {
              status?: string;
              digest?: string;
              total?: number;
              completed?: number;
              error?: string;
            };
            if (chunk.error) {
              res.write(`data: ${JSON.stringify({ error: chunk.error })}\n\n`);
              res.end();
              return;
            }
            const total = Number(chunk.total || 0);
            const completed = Number(chunk.completed || 0);
            const percent = total > 0 ? Math.round((completed / total) * 1000) / 10 : null;
            res.write(
              `data: ${JSON.stringify({
                status: chunk.status || '',
                digest: chunk.digest || null,
                total,
                completed,
                percent,
              })}\n\n`
            );
          } catch {
            // skip partial json
          }
        }
      }

      res.write(`data: ${JSON.stringify({ done: true, model: modelName })}\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama unreachable';
      res.write(`data: ${JSON.stringify({ error: `Ollama pull error: ${msg}` })}\n\n`);
      res.end();
    }
  });

  app.delete('/api/v1/runtime/ollama/models', async (req, res) => {
    if (!requireRuntimeAdmin(req, res)) return;

    const modelName = String(req.query.model || '').trim();
    const confirm = String(req.query.confirm || '').toLowerCase() === 'true';

    if (!confirm) {
      res.status(400).json({ error: 'Model deletion requires confirm=true.' });
      return;
    }
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model identifier.' });
      return;
    }

    try {
      const upstream = await fetch(`${OLLAMA_BASE_URL}/api/delete`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName }),
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        res.status(upstream.status === 404 ? 404 : 502).json({
          error: text || `Ollama delete failed (HTTP ${upstream.status})`,
        });
        return;
      }
      modelConfigs.delete(modelName);
      res.json({ message: `Deleted Ollama model '${modelName}'` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama unavailable';
      res.status(503).json({ error: `Ollama server unavailable: ${msg}` });
    }
  });

  app.post('/api/v1/runtime/ollama/chat', async (req, res) => {
    if (!requireRuntimeUser(req, res)) return;

    const body = req.body as {
      model?: string;
      messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      temperature?: number;
      top_p?: number;
      num_ctx?: number;
      num_predict?: number;
      keep_alive?: string;
    };

    const modelName = String(body.model || '').trim();
    if (!isValidModelName(modelName)) {
      res.status(400).json({ error: 'Invalid model identifier.' });
      return;
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'At least one message is required.' });
      return;
    }

    const saved = modelConfigs.get(modelName);
    const mergedMessages = [...messages];
    if (saved?.system_prompt && !mergedMessages.some((m) => m.role === 'system')) {
      mergedMessages.unshift({ role: 'system', content: saved.system_prompt });
    }

    const started = performance.now();
    const abortController = new AbortController();
    req.on('close', () => abortController.abort());
    let upstream: Response;

    try {
      upstream = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          messages: mergedMessages,
          options: {
            temperature: clampFinite(body.temperature, saved?.temperature ?? 0.2, 0, 2),
            top_p: clampFinite(body.top_p, saved?.top_p ?? 0.9, 0, 1),
            num_ctx: clampFinite(body.num_ctx, saved?.num_ctx ?? 8192, 512, 131072, true),
            num_predict: clampFinite(body.num_predict, saved?.num_predict ?? 2048, -1, 32768, true),
          },
          keep_alive: body.keep_alive ?? saved?.keep_alive ?? '5m',
          stream: true,
        }),
        signal: abortController.signal,
      });
    } catch (err) {
      if (abortController.signal.aborted) {
        res.end();
        return;
      }
      const msg = err instanceof Error ? err.message : 'Ollama unreachable';
      res.status(503).json({ error: `Ollama server unavailable: ${msg}` });
      return;
    }

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '');
      res.status(upstream.status >= 400 ? upstream.status : 502).json({
        error: text || `Ollama chat failed (HTTP ${upstream.status})`,
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    try {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        if (abortController.signal.aborted) {
          await reader.cancel().catch(() => {});
          break;
        }
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line) as {
              message?: { content?: string };
              done?: boolean;
              prompt_eval_count?: number;
              eval_count?: number;
              eval_duration?: number;
              error?: string;
            };
            if (chunk.error) {
              res.write(`data: ${JSON.stringify({ error: chunk.error })}\n\n`);
              res.end();
              return;
            }
            const delta = chunk.message?.content || '';
            if (delta) {
              res.write(`data: ${JSON.stringify({ delta })}\n\n`);
            }
            if (chunk.done) {
              const evalCount = Number(chunk.eval_count || 0);
              const evalNs = Number(chunk.eval_duration || 0);
              const tokPerSec =
                evalNs > 0 && evalCount > 0
                  ? Math.round((evalCount / (evalNs / 1e9)) * 10) / 10
                  : null;
              res.write(
                `data: ${JSON.stringify({
                  done: true,
                  prompt_tokens: Number(chunk.prompt_eval_count || 0),
                  completion_tokens: evalCount,
                  tokens_per_sec: tokPerSec,
                  latency_ms: Math.round(performance.now() - started),
                })}\n\n`
              );
            }
          } catch {
            // ignore partial line
          }
        }
      }
      res.end();
    } catch (err) {
      if (abortController.signal.aborted) {
        res.end();
        return;
      }
      const msg = err instanceof Error ? err.message : 'Ollama unreachable';
      res.write(`data: ${JSON.stringify({ error: `Ollama chat error: ${msg}` })}\n\n`);
      res.end();
    }
  });

  app.post('/api/playground/chat', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Add a key to use the cloud inference endpoint, or select an Ollama model.',
      });
      return;
    }

    const body = req.body as {
      messages?: ChatTurn[];
      systemInstruction?: string;
      thinkingLevel?: 'low' | 'medium' | 'high';
      temperature?: number;
      topP?: number;
      maxOutputTokens?: number;
    };

    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'At least one user message is required.' });
      return;
    }

    const interactionInput = messages.map((turn) => ({
      type: turn.role === 'user' ? ('user_input' as const) : ('model_output' as const),
      content: [{ type: 'text' as const, text: turn.content }],
    }));

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const started = performance.now();
    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    let promptTokens = 0;
    let completionTokens = 0;

    try {
      const stream = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: interactionInput,
        system_instruction:
          body.systemInstruction ||
          'You are a concise AI engineering assistant inside the OpenForge model playground.',
        generation_config: {
          thinking_level: body.thinkingLevel || 'low',
          temperature: clampFinite(body.temperature, 0.2, 0, 2),
          top_p: clampFinite(body.topP, 0.9, 0, 1),
          max_output_tokens: clampFinite(body.maxOutputTokens, 2048, 64, 8192, true),
        },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (abortController.signal.aborted) break;
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
        }
        const maybeInteraction = (event as { interaction?: { usage?: { total_input_tokens?: number; total_output_tokens?: number } } }).interaction;
        if (maybeInteraction?.usage) {
          promptTokens = Number(maybeInteraction.usage.total_input_tokens || 0);
          completionTokens = Number(maybeInteraction.usage.total_output_tokens || 0);
        }
      }

      if (!abortController.signal.aborted) {
        const latencyMs = Math.round(performance.now() - started);
        const tokPerSec =
          latencyMs > 0 && completionTokens > 0
            ? Math.round((completionTokens / (latencyMs / 1000)) * 10) / 10
            : null;
        res.write(
          `data: ${JSON.stringify({
            done: true,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            tokens_per_sec: tokPerSec,
            latency_ms: latencyMs,
          })}\n\n`
        );
      }
      res.end();
    } catch (err) {
      if (abortController.signal.aborted) {
        res.end();
        return;
      }
      const message = err instanceof Error ? err.message : 'Inference upstream failed.';
      res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
      res.end();
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OpenForge server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
