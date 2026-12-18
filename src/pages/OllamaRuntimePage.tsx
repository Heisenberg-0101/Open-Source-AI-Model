import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Info,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../components/ui/States';
import { usePlatform } from '../lib/store';

interface OllamaConfig {
  model_name: string;
  system_prompt: string;
  temperature: number;
  top_p: number;
  num_ctx: number;
  num_predict: number;
  keep_alive: string;
  updated_at?: string;
}

interface OllamaModelItem {
  name: string;
  digest: string;
  size_bytes: number;
  modified_at?: string | null;
  family?: string | null;
  parameter_size?: string | null;
  quantization_level?: string | null;
  status: 'loaded' | 'idle';
  size_vram_bytes: number;
  expires_at?: string | null;
  config?: OllamaConfig | null;
}

interface OllamaHealth {
  available: boolean;
  version?: string | null;
  allowlist_enforced: boolean;
  allowed_models: string[];
  running_count: number;
  error?: string | null;
}

interface OllamaShowInfo {
  model: string;
  modelfile: string;
  parameters: string;
  template: string;
  license: string;
  details: Record<string, unknown>;
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  metrics?: string;
}

const DEFAULT_ALLOWLIST = [
  'llama3.2:1b',
  'llama3.2:3b',
  'llama3.1:8b',
  'qwen2.5-coder:7b',
  'qwen2.5-coder:14b',
  'deepseek-r1:8b',
  'deepseek-r1:14b',
  'mistral:7b',
  'nomic-embed-text:latest',
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function OllamaRuntimePage() {
  const { user } = usePlatform();

  // Connection mode: Platform Runtime API (Express/FastAPI proxy) vs Direct Browser-to-Localhost
  const [connectionMode, setConnectionMode] = useState<'backend' | 'local'>('backend');
  const [backendBaseUrl, setBackendBaseUrl] = useState(''); // '' = same-origin Express /api/v1/runtime/ollama
  const [bearerToken, setBearerToken] = useState('');
  const [actAsAdmin, setActAsAdmin] = useState(true);

  const [health, setHealth] = useState<OllamaHealth | null>(null);
  const [models, setModels] = useState<OllamaModelItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pull state
  const [pullModelName, setPullModelName] = useState(DEFAULT_ALLOWLIST[0]);
  const [pulling, setPulling] = useState(false);
  const [pullStatus, setPullStatus] = useState<string | null>(null);
  const [pullPercent, setPullPercent] = useState<number | null>(null);
  const [pullBytesLabel, setPullBytesLabel] = useState<string>('');
  const [pullError, setPullError] = useState<string | null>(null);

  // Model inspection & config modal/panel
  const [inspectedInfo, setInspectedInfo] = useState<OllamaShowInfo | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [configDraft, setConfigDraft] = useState<OllamaConfig | null>(null);
  const [configSaving, setConfigSaving] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);

  // Delete confirmation modal
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Streaming Chat with selected installed model
  const [selectedChatModel, setSelectedChatModel] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatStreaming, setChatStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const buildAuthHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (bearerToken.trim()) {
      headers.Authorization = `Bearer ${bearerToken.trim()}`;
    } else if (user) {
      headers['X-OpenForge-User'] = user.handle;
      headers['X-OpenForge-Role'] = actAsAdmin ? 'admin' : 'user';
    }
    return headers;
  }, [bearerToken, user, actAsAdmin]);

  const apiRoot =
    connectionMode === 'backend'
      ? `${backendBaseUrl.replace(/\/$/, '')}/api/v1/runtime/ollama`
      : 'http://127.0.0.1:11434/api';

  const refreshServerState = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (connectionMode === 'backend') {
        const headers = buildAuthHeaders();
        const healthRes = await fetch(`${apiRoot}/health`, { headers });
        if (!healthRes.ok) {
          const err = (await healthRes.json().catch(() => ({}))) as { error?: { message?: string } | string };
          const msg =
            typeof err.error === 'string'
              ? err.error
              : err.error?.message || `Runtime health check failed (HTTP ${healthRes.status})`;
          throw new Error(msg);
        }
        const healthData = (await healthRes.json()) as OllamaHealth;
        setHealth(healthData);

        if (!healthData.available) {
          setModels([]);
          setErrorMsg(healthData.error || 'Ollama server is offline.');
          return;
        }

        const modelsRes = await fetch(`${apiRoot}/models`, { headers });
        if (!modelsRes.ok) {
          const err = (await modelsRes.json().catch(() => ({}))) as { error?: { message?: string } | string };
          throw new Error(
            typeof err.error === 'string'
              ? err.error
              : err.error?.message || `Failed to list models (HTTP ${modelsRes.status})`
          );
        }
        const modelsData = (await modelsRes.json()) as { models: OllamaModelItem[] };
        setModels(modelsData.models);
        if (modelsData.models.length > 0 && !modelsData.models.some((m) => m.name === selectedChatModel)) {
          setSelectedChatModel(modelsData.models[0].name);
        }
      } else {
        // Direct localhost:11434 mode (no SSRF — strictly pinned to 127.0.0.1:11434)
        const verRes = await fetch('http://127.0.0.1:11434/api/version');
        if (!verRes.ok) throw new Error(`Local Ollama returned HTTP ${verRes.status}`);
        const verJson = (await verRes.json()) as { version?: string };

        const [tagsRes, psRes] = await Promise.all([
          fetch('http://127.0.0.1:11434/api/tags'),
          fetch('http://127.0.0.1:11434/api/ps'),
        ]);
        if (!tagsRes.ok) throw new Error(`Local /api/tags failed (${tagsRes.status})`);

        const tagsData = (await tagsRes.json()) as {
          models?: Array<{
            name: string;
            digest?: string;
            size?: number;
            modified_at?: string;
            details?: { family?: string; parameter_size?: string; quantization_level?: string };
          }>;
        };
        const psData = psRes.ok
          ? ((await psRes.json()) as {
              models?: Array<{ name: string; size_vram?: number; expires_at?: string }>;
            })
          : { models: [] };

        const psMap = new Map((psData.models || []).map((p) => [p.name, p]));
        const mapped: OllamaModelItem[] = (tagsData.models || []).map((item) => {
          const running = psMap.get(item.name);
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
          };
        });

        setHealth({
          available: true,
          version: verJson.version || 'local',
          allowlist_enforced: true,
          allowed_models: DEFAULT_ALLOWLIST,
          running_count: psMap.size,
        });
        setModels(mapped);
        if (mapped.length > 0 && !mapped.some((m) => m.name === selectedChatModel)) {
          setSelectedChatModel(mapped[0].name);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not reach Ollama server.';
      setHealth({
        available: false,
        allowlist_enforced: true,
        allowed_models: DEFAULT_ALLOWLIST,
        running_count: 0,
        error: msg,
      });
      setModels([]);
      setErrorMsg(
        connectionMode === 'local'
          ? `Cannot reach local Ollama on http://127.0.0.1:11434 (${msg}). Start Ollama with OLLAMA_ORIGINS="*" ollama serve.`
          : msg
      );
    } finally {
      setLoading(false);
    }
  }, [connectionMode, apiRoot, buildAuthHeaders, selectedChatModel]);

  useEffect(() => {
    void refreshServerState();
  }, [connectionMode]);

  const handleInspectModel = async (modelName: string) => {
    setInspectLoading(true);
    setErrorMsg(null);
    try {
      if (connectionMode === 'backend') {
        const res = await fetch(
          `${apiRoot}/models/info?model=${encodeURIComponent(modelName)}`,
          { headers: buildAuthHeaders() }
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Failed to inspect model (${res.status})`);
        }
        setInspectedInfo((await res.json()) as OllamaShowInfo);
      } else {
        const res = await fetch('http://127.0.0.1:11434/api/show', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: modelName }),
        });
        if (!res.ok) throw new Error(`Local /api/show failed (${res.status})`);
        const data = (await res.json()) as OllamaShowInfo;
        setInspectedInfo({ ...data, model: modelName });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Model inspection failed.');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleOpenConfig = (model: OllamaModelItem) => {
    setConfigFeedback(null);
    setConfigDraft(
      model.config || {
        model_name: model.name,
        system_prompt: '',
        temperature: 0.2,
        top_p: 0.9,
        num_ctx: 8192,
        num_predict: 2048,
        keep_alive: '5m',
      }
    );
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configDraft) return;
    setConfigSaving(true);
    setConfigFeedback(null);
    try {
      if (connectionMode === 'backend') {
        const res = await fetch(`${apiRoot}/models/config`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(),
          },
          body: JSON.stringify(configDraft),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
          throw new Error(
            typeof body.error === 'string'
              ? body.error
              : body.error?.message || `Failed to save config (${res.status})`
          );
        }
      }
      setConfigFeedback('Configuration saved.');
      await refreshServerState();
    } catch (err) {
      setConfigFeedback(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setConfigSaving(false);
    }
  };

  const handlePullModel = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = pullModelName.trim();
    if (!target || pulling) return;

    setPulling(true);
    setPullError(null);
    setPullStatus('Contacting Ollama registry...');
    setPullPercent(null);
    setPullBytesLabel('');

    try {
      if (connectionMode === 'backend') {
        const res = await fetch(`${apiRoot}/pull`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(),
          },
          body: JSON.stringify({ model: target }),
        });

        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
          throw new Error(
            typeof body.error === 'string'
              ? body.error
              : body.error?.message || `Pull rejected (HTTP ${res.status})`
          );
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Streaming unavailable.');
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';

          for (const evt of events) {
            if (!evt.startsWith('data: ')) continue;
            const data = JSON.parse(evt.slice(6)) as {
              status?: string;
              digest?: string | null;
              total?: number;
              completed?: number;
              percent?: number | null;
              error?: string;
              done?: boolean;
            };
            if (data.error) throw new Error(data.error);
            if (data.status) setPullStatus(data.status);
            if (typeof data.percent === 'number') setPullPercent(data.percent);
            if (data.total && data.total > 0) {
              setPullBytesLabel(`${formatBytes(data.completed || 0)} / ${formatBytes(data.total)}`);
            }
            if (data.done) {
              setPullStatus(`Completed pull for ${target}`);
              setPullPercent(100);
            }
          }
        }
      } else {
        // Direct localhost pull (enforce allowlist client-side too)
        if (!DEFAULT_ALLOWLIST.includes(target)) {
          throw new Error(`Model '${target}' is not in the controlled allowlist.`);
        }
        const res = await fetch('http://127.0.0.1:11434/api/pull', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: target, stream: true }),
        });
        if (!res.ok || !res.body) throw new Error(`Local pull failed (HTTP ${res.status})`);
        const reader = res.body.getReader();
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
            const chunk = JSON.parse(line) as {
              status?: string;
              total?: number;
              completed?: number;
              error?: string;
            };
            if (chunk.error) throw new Error(chunk.error);
            if (chunk.status) setPullStatus(chunk.status);
            if (chunk.total && chunk.total > 0) {
              setPullPercent(Math.round(((chunk.completed || 0) / chunk.total) * 1000) / 10);
              setPullBytesLabel(`${formatBytes(chunk.completed || 0)} / ${formatBytes(chunk.total)}`);
            }
          }
        }
        setPullStatus(`Completed pull for ${target}`);
        setPullPercent(100);
      }

      await refreshServerState();
    } catch (err) {
      setPullError(err instanceof Error ? err.message : 'Model pull failed.');
      setPullStatus(null);
    } finally {
      setPulling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      if (connectionMode === 'backend') {
        const res = await fetch(
          `${apiRoot}/models?model=${encodeURIComponent(pendingDelete)}&confirm=true`,
          { method: 'DELETE', headers: buildAuthHeaders() }
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
          throw new Error(
            typeof body.error === 'string'
              ? body.error
              : body.error?.message || `Delete failed (HTTP ${res.status})`
          );
        }
      } else {
        const res = await fetch('http://127.0.0.1:11434/api/delete', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: pendingDelete }),
        });
        if (!res.ok) throw new Error(`Local delete failed (HTTP ${res.status})`);
      }

      if (inspectedInfo?.model === pendingDelete) setInspectedInfo(null);
      if (configDraft?.model_name === pendingDelete) setConfigDraft(null);
      setPendingDelete(null);
      await refreshServerState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete operation failed.');
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt || chatStreaming || !selectedChatModel) return;

    setChatError(null);
    const userTurn: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: prompt };
    const assistantId = `a-${Date.now()}`;
    const history = [...chatMessages, userTurn];
    setChatMessages([...history, { id: assistantId, role: 'assistant', content: '' }]);
    setChatInput('');
    setChatStreaming(true);

    try {
      const payloadMessages = history.map((m) => ({ role: m.role, content: m.content }));
      if (connectionMode === 'backend') {
        const res = await fetch(`${apiRoot}/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildAuthHeaders(),
          },
          body: JSON.stringify({
            model: selectedChatModel,
            messages: payloadMessages,
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
          throw new Error(
            typeof body.error === 'string'
              ? body.error
              : body.error?.message || `Chat failed (HTTP ${res.status})`
          );
        }
        const reader = res.body?.getReader();
        if (!reader) throw new Error('Stream unavailable.');
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';
          for (const evt of events) {
            if (!evt.startsWith('data: ')) continue;
            const data = JSON.parse(evt.slice(6)) as {
              delta?: string;
              error?: string;
              done?: boolean;
              prompt_tokens?: number;
              completion_tokens?: number;
              tokens_per_sec?: number | null;
              latency_ms?: number;
            };
            if (data.error) throw new Error(data.error);
            if (data.delta) {
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + data.delta } : m
                )
              );
            }
            if (data.done) {
              const tps = data.tokens_per_sec ? `${data.tokens_per_sec} tok/s · ` : '';
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        metrics: `${tps}${data.completion_tokens ?? 0} tokens · ${data.latency_ms ?? 0} ms`,
                      }
                    : m
                )
              );
            }
          }
        }
      } else {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: selectedChatModel,
            messages: payloadMessages,
            stream: true,
          }),
        });
        if (!res.ok || !res.body) throw new Error(`Local Ollama chat failed (${res.status})`);
        const reader = res.body.getReader();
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
            const chunk = JSON.parse(line) as {
              message?: { content?: string };
              done?: boolean;
              eval_count?: number;
              eval_duration?: number;
              error?: string;
            };
            if (chunk.error) throw new Error(chunk.error);
            const delta = chunk.message?.content || '';
            if (delta) {
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + delta } : m
                )
              );
            }
            if (chunk.done) {
              const tokens = Number(chunk.eval_count || 0);
              const ns = Number(chunk.eval_duration || 0);
              const tps = ns > 0 && tokens > 0 ? `${((tokens / ns) * 1e9).toFixed(1)} tok/s · ` : '';
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, metrics: `${tps}${tokens} tokens` } : m
                )
              );
            }
          }
        }
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Inference request failed.');
      setChatMessages((prev) => prev.filter((m) => m.id !== assistantId || m.content.length > 0));
    } finally {
      setChatStreaming(false);
    }
  };

  const allowlist = health?.allowed_models?.length ? health.allowed_models : DEFAULT_ALLOWLIST;

  return (
    <AppShell
      breadcrumb="Ollama Runtime"
      primaryAction={{
        label: loading ? 'Checking...' : 'Check Server',
        onClick: () => void refreshServerState(),
      }}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
              Ollama Model Management &amp; Inference
            </h1>
            <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
              Connect directly to an active Ollama runtime, pull allowlisted weights with progress, manage parameters, and stream inference.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {health?.available ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Online · Ollama v{health.version} · {health.running_count} loaded
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-red-600 dark:text-red-400">
                <XCircle className="w-4 h-4" />
                <span>Offline</span>
              </span>
            )}
          </div>
        </div>

        {/* Connection & RBAC Controls */}
        <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
              <button
                type="button"
                onClick={() => setConnectionMode('backend')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  connectionMode === 'backend'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0]'
                }`}
              >
                Backend Runtime API
              </button>
              <button
                type="button"
                onClick={() => setConnectionMode('local')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  connectionMode === 'local'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0]'
                }`}
              >
                Local Workstation (127.0.0.1:11434)
              </button>
            </div>

            {connectionMode === 'backend' && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2">
                  <span className="text-[#518994] dark:text-[#6698a0]">API Origin</span>
                  <input
                    type="text"
                    value={backendBaseUrl}
                    onChange={(e) => setBackendBaseUrl(e.target.value)}
                    placeholder="Same-origin (or http://localhost:8000)"
                    className="w-56 px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <span className="text-[#518994] dark:text-[#6698a0]">Bearer / API Key</span>
                  <input
                    type="password"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="Optional JWT or of_live_..."
                    className="w-44 px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#63a0ab] dark:text-[#8cc0c7]">
                  <input
                    type="checkbox"
                    checked={actAsAdmin}
                    onChange={(e) => setActAsAdmin(e.target.checked)}
                  />
                  <span>Admin role</span>
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#518994] dark:text-[#6698a0] pt-2 border-t border-[#1f3b47] dark:border-[#233c44]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                Server endpoint is pinned via environment configuration. Pull operations enforce the server model allowlist.
              </span>
            </span>
            <button
              type="button"
              onClick={() => void refreshServerState()}
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <ErrorBanner message={errorMsg} onRetry={() => void refreshServerState()} />
        )}

        {/* Allowlisted Pull Panel */}
        <form
          onSubmit={handlePullModel}
          className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-[#78b8c3] dark:text-[#8cc0c7]">
              Pull Allowlisted Model to Ollama
            </div>
            <span className="text-xs text-[#518994] dark:text-[#6698a0]">
              Requires Admin permissions · Real registry download
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={allowlist.includes(pullModelName) ? pullModelName : '__custom'}
              onChange={(e) => {
                if (e.target.value !== '__custom') setPullModelName(e.target.value);
              }}
              aria-label="Allowlisted models"
              className="sm:w-64 px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
            >
              {allowlist.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              <option value="__custom">Custom tag (validated by server)</option>
            </select>
            <input
              type="text"
              value={pullModelName}
              onChange={(e) => setPullModelName(e.target.value)}
              placeholder="e.g. llama3.2:3b"
              className="flex-1 px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
            />
            <button
              type="submit"
              disabled={pulling || !pullModelName.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{pulling ? 'Pulling...' : 'Pull Model'}</span>
            </button>
          </div>

          {(pullStatus || pullError) && (
            <div className="pt-2 space-y-2">
              {pullError ? (
                <div className="text-xs text-red-600 dark:text-red-400">{pullError}</div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-[#63a0ab] dark:text-[#8cc0c7] tabular-nums">
                    <span className="font-mono truncate">{pullStatus}</span>
                    <span>
                      {pullBytesLabel}
                      {pullPercent !== null ? ` · ${pullPercent.toFixed(1)}%` : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#12232d] dark:bg-[#0d1c22] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all"
                      style={{ width: `${pullPercent ?? 15}%` }}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </form>

        {/* Installed Models + Inspector / Config / Chat */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Installed Models Table */}
          <div className="xl:col-span-7 space-y-6">
            {loading ? (
              <LoadingSkeleton rows={4} />
            ) : models.length === 0 ? (
              <EmptyState
                title="No installed Ollama models visible"
                description={
                  health?.available
                    ? 'Your Ollama server is online with zero models installed. Pull an allowlisted model above.'
                    : 'Connect to a running Ollama server to list, configure, pull, and chat with installed models.'
                }
                actionLabel="Retry Connection"
                onAction={() => void refreshServerState()}
              />
            ) : (
              <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Installed Models ({models.length})
                  </h2>
                  <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                    Live `/api/tags` + `/api/ps`
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                        <th className="py-2.5 px-4 font-medium">Model</th>
                        <th className="py-2.5 px-3 font-medium">Quant</th>
                        <th className="py-2.5 px-3 font-medium text-right">Size</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] tabular-nums">
                      {models.map((m) => (
                        <tr key={m.name} className="hover:bg-[#0b161d]/60 dark:hover:bg-[#0d1c22]/40">
                          <td className="py-3 px-4">
                            <div className="font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                              {m.name}
                            </div>
                            <div className="text-[#518994] dark:text-[#6698a0]">
                              {m.family || 'gguf'} · {m.parameter_size || '—'}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono text-[#63a0ab] dark:text-[#8cc0c7]">
                            {m.quantization_level || '—'}
                          </td>
                          <td className="py-3 px-3 font-mono text-right text-[#78b8c3] dark:text-[#8cc0c7]">
                            {formatBytes(m.size_bytes)}
                          </td>
                          <td className="py-3 px-3">
                            {m.status === 'loaded' ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                Loaded ({formatBytes(m.size_vram_bytes)})
                              </span>
                            ) : (
                              <span className="text-[#518994] dark:text-[#6698a0]">Idle</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedChatModel(m.name)}
                                className="px-2 py-1 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded"
                              >
                                Chat
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleInspectModel(m.name)}
                                aria-label={`Inspect ${m.name}`}
                                className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                              >
                                <Info className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenConfig(m)}
                                aria-label={`Configure ${m.name}`}
                                className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                              >
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDelete(m.name)}
                                aria-label={`Delete ${m.name}`}
                                className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Model Details Inspector */}
            {(inspectLoading || inspectedInfo) && (
              <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                    {inspectLoading ? 'Loading model details...' : `Model Info · ${inspectedInfo?.model}`}
                  </h3>
                  {inspectedInfo && (
                    <button
                      type="button"
                      onClick={() => setInspectedInfo(null)}
                      className="text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100"
                    >
                      Close
                    </button>
                  )}
                </div>
                {inspectedInfo && (
                  <div className="space-y-3 text-xs">
                    {inspectedInfo.parameters && (
                      <div>
                        <div className="text-[#518994] dark:text-[#6698a0] mb-1">Parameters</div>
                        <pre className="p-3 rounded bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] font-mono overflow-x-auto">
                          {inspectedInfo.parameters}
                        </pre>
                      </div>
                    )}
                    <div>
                      <div className="text-[#518994] dark:text-[#6698a0] mb-1">Modelfile</div>
                      <pre className="p-3 rounded bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] font-mono overflow-x-auto max-h-44">
                        {inspectedInfo.modelfile || 'No Modelfile returned.'}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Model Parameter Configuration Form */}
            {configDraft && (
              <form
                onSubmit={handleSaveConfig}
                className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                    Configure · {configDraft.model_name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setConfigDraft(null)}
                    className="text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <label className="block space-y-1">
                    <span className="text-[#518994] dark:text-[#6698a0]">Temperature</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={2}
                      value={configDraft.temperature}
                      onChange={(e) =>
                        setConfigDraft({ ...configDraft, temperature: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[#518994] dark:text-[#6698a0]">Top P</span>
                    <input
                      type="number"
                      step="0.05"
                      min={0}
                      max={1}
                      value={configDraft.top_p}
                      onChange={(e) =>
                        setConfigDraft({ ...configDraft, top_p: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[#518994] dark:text-[#6698a0]">Context (`num_ctx`)</span>
                    <input
                      type="number"
                      step={512}
                      min={512}
                      max={131072}
                      value={configDraft.num_ctx}
                      onChange={(e) =>
                        setConfigDraft({ ...configDraft, num_ctx: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[#518994] dark:text-[#6698a0]">Keep Alive</span>
                    <input
                      type="text"
                      value={configDraft.keep_alive}
                      onChange={(e) =>
                        setConfigDraft({ ...configDraft, keep_alive: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                    />
                  </label>
                </div>

                <label className="block space-y-1 text-xs">
                  <span className="text-[#518994] dark:text-[#6698a0]">Default System Prompt</span>
                  <textarea
                    rows={2}
                    value={configDraft.system_prompt}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, system_prompt: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>

                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                    {configFeedback || 'Applied automatically on runtime inference calls.'}
                  </span>
                  <button
                    type="submit"
                    disabled={configSaving}
                    className="px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                  >
                    {configSaving ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Streaming Chat Panel */}
          <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] flex flex-col min-h-[520px]">
            <div className="p-3.5 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <select
                  value={selectedChatModel}
                  onChange={(e) => setSelectedChatModel(e.target.value)}
                  disabled={models.length === 0}
                  aria-label="Select installed model to chat"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b] disabled:opacity-50"
                >
                  {models.length === 0 ? (
                    <option value="">No installed models available</option>
                  ) : (
                    models.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  setChatMessages([]);
                  setChatError(null);
                }}
                className="text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100 shrink-0"
              >
                Clear
              </button>
            </div>

            <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[390px]">
              {chatMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-10 space-y-1.5">
                  <div className="text-xs font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                    Direct Ollama Inference
                  </div>
                  <p className="text-xs text-[#518994] dark:text-[#6698a0] max-w-xs">
                    Select an installed model above and send a message to stream real tokens from Ollama.
                  </p>
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-[2px] border text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#0b161d] dark:bg-[#05080b] border-[#1f3b47] dark:border-[#233c44] ml-6'
                        : 'bg-[#0f1d26] dark:bg-[#070c10] border-[#1f3b47] dark:border-[#233c44] mr-6'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[#518994] dark:text-[#6698a0] mb-1">
                      <span className="font-medium capitalize">{msg.role}</span>
                      {msg.metrics && <span className="font-mono tabular-nums">{msg.metrics}</span>}
                    </div>
                    <div className="whitespace-pre-wrap text-[#8ecdd7] dark:text-[#b4dce2]">
                      {msg.content || (chatStreaming ? 'Streaming...' : '')}
                    </div>
                  </div>
                ))
              )}

              {chatError && (
                <div className="p-3 rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                  {chatError}
                </div>
              )}
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3.5 border-t border-[#1f3b47] dark:border-[#233c44] flex items-end gap-2"
            >
              <textarea
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendChat(e);
                  }
                }}
                disabled={!selectedChatModel}
                placeholder={
                  selectedChatModel
                    ? `Message ${selectedChatModel}...`
                    : 'Connect to Ollama with an installed model first...'
                }
                className="flex-1 px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={chatStreaming || !selectedChatModel || !chatInput.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Confirm Model Deletion
                </h3>
                <p className="text-xs text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                  Are you sure you want to permanently remove{' '}
                  <code className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                    {pendingDelete}
                  </code>{' '}
                  from the Ollama runtime storage?
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Model'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
