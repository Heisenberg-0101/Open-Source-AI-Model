import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Columns2,
  Copy,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import { MarkdownMessage } from './MarkdownMessage';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

export interface PlaygroundMessage {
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

export interface PlaygroundConversation {
  id: string;
  title: string;
  mode: 'single' | 'compare';
  modelA: string;
  modelB: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  numCtx: number;
  messages: PlaygroundMessage[];
  createdAt: string;
  updatedAt: string;
}

interface ModelOption {
  id: string; // e.g. 'ollama-api:llama3.2:3b' | 'ollama-local:llama3.2:3b' | 'cloud:gemini-4-hydrogen'
  label: string;
  provider: 'ollama-api' | 'ollama-local' | 'cloud';
  modelName: string;
  meta: string;
}

interface ActiveStreamState {
  messageId: string;
  controller: AbortController;
}

const DEFAULT_SYSTEM_PROMPT =
  'You are a senior AI infrastructure engineer. Provide accurate, well-structured answers with clean Markdown and runnable code examples when helpful.';

const STARTER_PROMPTS = [
  'Compare KV cache memory growth in GQA vs standard MHA for an 8B model at 32k context.',
  'Write a production Python FastAPI SSE streaming endpoint with proper cancellation handling.',
  'Generate a concise JSON schema and PostgreSQL table DDL for tracking inference token usage.',
];

function createDraftConversation(modelA: string, modelB: string): PlaygroundConversation {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `conv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    title: 'New Conversation',
    mode: 'single',
    modelA,
    modelB,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    temperature: 0.2,
    maxTokens: 2048,
    topP: 0.9,
    numCtx: 8192,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function PlaygroundView() {
  const { navigate } = useRouter();
  const { user, prompts: savedPromptTemplates } = usePlatform();

  // Backend / Ollama connection state
  const [ollamaSource, setOllamaSource] = useState<'backend' | 'local'>('backend');
  const [ollamaStatus, setOllamaStatus] = useState<{
    loading: boolean;
    available: boolean;
    version?: string | null;
    error?: string | null;
  }>({ loading: true, available: false });
  const [ollamaModels, setOllamaModels] = useState<ModelOption[]>([]);
  const [geminiAvailable, setGeminiAvailable] = useState(false);

  // Conversations state
  const [conversations, setConversations] = useState<PlaygroundConversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [activeConvId, setActiveConvId] = useState<string>('');
  const [historySearch, setHistorySearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // UI panels & composer (side drawers open on desktop, closed on narrow screens)
  const [showHistoryRail, setShowHistoryRail] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showSettingsRail, setShowSettingsRail] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [thinkingLevel, setThinkingLevel] = useState<'low' | 'medium' | 'high'>('low');
  const [composerInput, setComposerInput] = useState('');
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  // Active streams per pane key ('single' | 'A' | 'B')
  const [activeStreams, setActiveStreams] = useState<Record<string, ActiveStreamState>>({});
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const conversationsRef = useRef<PlaygroundConversation[]>([]);
  conversationsRef.current = conversations;

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = {};
    if (user) {
      h['X-OpenForge-User'] = user.handle;
      h['X-OpenForge-Role'] = 'user';
    }
    return h;
  }, [user]);

  const availableModels = useMemo<ModelOption[]>(() => {
    const list: ModelOption[] = [...ollamaModels];
    if (geminiAvailable) {
      list.push({
        id: 'cloud:gemini-4-hydrogen',
        label: 'gemini-4-hydrogen (Cloud Proxy)',
        provider: 'cloud',
        modelName: 'gemini-4-hydrogen',
        meta: 'Server SSE',
      });
    }
    return list;
  }, [ollamaModels, geminiAvailable]);

  const persistConversation = useCallback(
    async (conv: PlaygroundConversation) => {
      if (!user) return;
      try {
        await fetch(`/api/v1/playground/conversations/${encodeURIComponent(conv.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(conv),
        });
      } catch {
        // Non-fatal background persistence error
      }
    },
    [authHeaders, user]
  );

  // Discover live Ollama models & backend capabilities
  const refreshModels = useCallback(async () => {
    setOllamaStatus((prev) => ({ ...prev, loading: true, error: null }));

    try {
      const healthRes = await fetch('/api/health');
      if (healthRes.ok) {
        const h = (await healthRes.json()) as { geminiConfigured?: boolean };
        setGeminiAvailable(Boolean(h.geminiConfigured));
      }
    } catch {
      // Ignore health probe error
    }

    try {
      if (ollamaSource === 'backend') {
        const res = await fetch('/api/v1/runtime/ollama/health', { headers: authHeaders() });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || `Runtime check failed (${res.status})`);
        }
        const hData = (await res.json()) as {
          available: boolean;
          version?: string;
          error?: string;
        };
        if (!hData.available) {
          setOllamaModels([]);
          setOllamaStatus({
            loading: false,
            available: false,
            error: hData.error || 'Ollama runtime offline.',
          });
          return;
        }

        const mRes = await fetch('/api/v1/runtime/ollama/models', { headers: authHeaders() });
        if (!mRes.ok) {
          const err = (await mRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || `Model list failed (${mRes.status})`);
        }
        const mData = (await mRes.json()) as {
          models: Array<{
            name: string;
            parameter_size?: string | null;
            quantization_level?: string | null;
            status: string;
          }>;
        };
        const mapped: ModelOption[] = mData.models.map((m) => ({
          id: `ollama-api:${m.name}`,
          label: m.name,
          provider: 'ollama-api',
          modelName: m.name,
          meta: [m.parameter_size, m.quantization_level, m.status === 'loaded' ? 'Loaded' : null]
            .filter(Boolean)
            .join(' · '),
        }));
        setOllamaModels(mapped);
        setOllamaStatus({
          loading: false,
          available: true,
          version: hData.version,
        });
      } else {
        const verRes = await fetch('http://127.0.0.1:11434/api/version');
        if (!verRes.ok) throw new Error(`Local Ollama returned HTTP ${verRes.status}`);
        const verData = (await verRes.json()) as { version?: string };
        const tagsRes = await fetch('http://127.0.0.1:11434/api/tags');
        if (!tagsRes.ok) throw new Error(`Local /api/tags failed (${tagsRes.status})`);
        const tagsData = (await tagsRes.json()) as {
          models?: Array<{
            name: string;
            details?: { parameter_size?: string; quantization_level?: string };
          }>;
        };
        const mapped: ModelOption[] = (tagsData.models || []).map((m) => ({
          id: `ollama-local:${m.name}`,
          label: m.name,
          provider: 'ollama-local',
          modelName: m.name,
          meta: [m.details?.parameter_size, m.details?.quantization_level]
            .filter(Boolean)
            .join(' · '),
        }));
        setOllamaModels(mapped);
        setOllamaStatus({
          loading: false,
          available: true,
          version: verData.version || 'local',
        });
      }
    } catch (err) {
      setOllamaModels([]);
      setOllamaStatus({
        loading: false,
        available: false,
        error:
          err instanceof Error
            ? err.message
            : 'Ollama server unreachable. Ensure Ollama is running.',
      });
    }
  }, [ollamaSource, authHeaders]);

  // Load persisted conversations from backend
  const loadConversations = useCallback(async () => {
    setConversationsLoading(true);
    setConversationsError(null);
    try {
      if (!user) {
        const draft = createDraftConversation('', '');
        setConversations([draft]);
        setActiveConvId(draft.id);
        return;
      }
      const res = await fetch('/api/v1/playground/conversations', { headers: authHeaders() });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Failed to load conversations (${res.status})`);
      }
      const data = (await res.json()) as { conversations: PlaygroundConversation[] };
      if (data.conversations.length > 0) {
        setConversations(data.conversations);
        setActiveConvId((prev) =>
          prev && data.conversations.some((c) => c.id === prev) ? prev : data.conversations[0].id
        );
      } else {
        const draft = createDraftConversation('', '');
        const createRes = await fetch('/api/v1/playground/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(draft),
        });
        const saved = createRes.ok ? ((await createRes.json()) as PlaygroundConversation) : draft;
        setConversations([saved]);
        setActiveConvId(saved.id);
      }
    } catch (err) {
      setConversationsError(
        err instanceof Error ? err.message : 'Unable to load conversation history.'
      );
      const fallback = createDraftConversation('', '');
      setConversations([fallback]);
      setActiveConvId(fallback.id);
    } finally {
      setConversationsLoading(false);
    }
  }, [authHeaders, user]);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Automatically default modelA / modelB to first discovered models (Ollama initially) when unset
  useEffect(() => {
    if (availableModels.length === 0 || !activeConvId) return;
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConvId) return c;
        const firstId = availableModels[0].id;
        const secondId = availableModels[1]?.id || firstId;
        const nextA = availableModels.some((m) => m.id === c.modelA) ? c.modelA : firstId;
        const nextB = availableModels.some((m) => m.id === c.modelB) ? c.modelB : secondId;
        if (nextA === c.modelA && nextB === c.modelB) return c;
        return { ...c, modelA: nextA, modelB: nextB };
      })
    );
  }, [availableModels, activeConvId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || conversations[0] || null,
    [conversations, activeConvId]
  );

  const isStreamingAny = Object.keys(activeStreams).length > 0;

  const updateActiveConversation = useCallback(
    (updater: (conv: PlaygroundConversation) => PlaygroundConversation, syncToBackend = true) => {
      let updatedSnapshot: PlaygroundConversation | null = null;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvId) return c;
          updatedSnapshot = updater(c);
          return updatedSnapshot;
        })
      );
      if (syncToBackend && updatedSnapshot) {
        void persistConversation(updatedSnapshot);
      }
    },
    [activeConvId, persistConversation]
  );

  const handleNewChat = async () => {
    if (isStreamingAny) handleStopAll();
    const defaultA = availableModels[0]?.id || '';
    const defaultB = availableModels[1]?.id || defaultA;
    const draft = createDraftConversation(defaultA, defaultB);
    if (activeConv) {
      draft.mode = activeConv.mode;
      draft.systemPrompt = activeConv.systemPrompt;
      draft.temperature = activeConv.temperature;
      draft.maxTokens = activeConv.maxTokens;
      draft.topP = activeConv.topP;
      draft.numCtx = activeConv.numCtx;
    }
    setConversations((prev) => [draft, ...prev]);
    setActiveConvId(draft.id);
    if (user) {
      try {
        await fetch('/api/v1/playground/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(draft),
        });
      } catch {
        // ignore
      }
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    setConfirmDeleteId(null);
    if (convId === activeConvId && isStreamingAny) {
      handleStopAll();
    }
    const remaining = conversations.filter((c) => c.id !== convId);
    if (user) {
      try {
        await fetch(`/api/v1/playground/conversations/${encodeURIComponent(convId)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
      } catch {
        // ignore
      }
    }
    if (remaining.length === 0) {
      const fresh = createDraftConversation(
        availableModels[0]?.id || '',
        availableModels[1]?.id || availableModels[0]?.id || ''
      );
      setConversations([fresh]);
      setActiveConvId(fresh.id);
      if (user) void persistConversation(fresh);
    } else {
      setConversations(remaining);
      if (activeConvId === convId) {
        setActiveConvId(remaining[0].id);
      }
    }
  };

  const handleStopPane = (paneKey: string) => {
    const active = activeStreams[paneKey];
    if (!active) return;
    active.controller.abort();
    setActiveStreams((prev) => {
      const next = { ...prev };
      delete next[paneKey];
      return next;
    });
  };

  const handleStopAll = () => {
    Object.values(activeStreams).forEach((s) => s.controller.abort());
    setActiveStreams({});
  };

  const streamSingleCompletion = async (params: {
    convId: string;
    paneKey: 'single' | 'A' | 'B';
    assistantMsgId: string;
    modelId: string;
    historyForRequest: Array<{ role: 'user' | 'assistant'; content: string }>;
    systemPrompt: string;
    temperature: number;
    maxTokens: number;
    topP: number;
    numCtx: number;
  }) => {
    const {
      convId,
      paneKey,
      assistantMsgId,
      modelId,
      historyForRequest,
      systemPrompt,
      temperature,
      maxTokens,
      topP,
      numCtx,
    } = params;

    const modelOption = availableModels.find((m) => m.id === modelId);
    if (!modelOption) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, error: 'No active model selected. Connect Ollama or pick a model.' }
                    : m
                ),
              }
            : c
        )
      );
      return;
    }

    const controller = new AbortController();
    setActiveStreams((prev) => ({
      ...prev,
      [paneKey]: { messageId: assistantMsgId, controller },
    }));

    const startedAt = performance.now();
    let ttftMs: number | undefined;

    const patchAssistant = (patch: Partial<PlaygroundMessage> | ((prevMsg: PlaygroundMessage) => PlaygroundMessage)) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            updatedAt: new Date().toISOString(),
            messages: c.messages.map((m) => {
              if (m.id !== assistantMsgId) return m;
              return typeof patch === 'function' ? patch(m) : { ...m, ...patch };
            }),
          };
        })
      );
    };

    try {
      if (modelOption.provider === 'ollama-local') {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelOption.modelName,
            messages: systemPrompt.trim()
              ? [{ role: 'system', content: systemPrompt }, ...historyForRequest]
              : historyForRequest,
            options: {
              temperature,
              top_p: topP,
              num_ctx: numCtx,
              num_predict: maxTokens,
            },
            stream: true,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Local Ollama returned HTTP ${res.status}`);
        }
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
              prompt_eval_count?: number;
              eval_count?: number;
              eval_duration?: number;
              error?: string;
            };
            if (chunk.error) throw new Error(chunk.error);
            const delta = chunk.message?.content || '';
            if (delta) {
              if (ttftMs === undefined) ttftMs = Math.round(performance.now() - startedAt);
              patchAssistant((m) => ({ ...m, content: m.content + delta, ttftMs }));
            }
            if (chunk.done) {
              const evalCount = Number(chunk.eval_count || 0);
              const evalNs = Number(chunk.eval_duration || 0);
              const tps =
                evalNs > 0 && evalCount > 0 ? Math.round((evalCount / (evalNs / 1e9)) * 10) / 10 : null;
              patchAssistant({
                latencyMs: Math.round(performance.now() - startedAt),
                ttftMs,
                promptTokens: Number(chunk.prompt_eval_count || 0),
                completionTokens: evalCount,
                tokensPerSec: tps,
              });
            }
          }
        }
      } else {
        const endpoint =
          modelOption.provider === 'ollama-api'
            ? '/api/v1/runtime/ollama/chat'
            : '/api/playground/chat';

        const payload =
          modelOption.provider === 'ollama-api'
            ? {
                model: modelOption.modelName,
                messages: systemPrompt.trim()
                  ? [{ role: 'system', content: systemPrompt }, ...historyForRequest]
                  : historyForRequest,
                temperature,
                top_p: topP,
                num_ctx: numCtx,
                num_predict: maxTokens,
              }
            : {
                messages: historyForRequest,
                systemInstruction: systemPrompt,
                thinkingLevel,
                temperature,
                topP,
                maxOutputTokens: maxTokens,
              };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Inference failed (HTTP ${res.status})`);
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Streaming response body unavailable.');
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
              if (ttftMs === undefined) ttftMs = Math.round(performance.now() - startedAt);
              patchAssistant((m) => ({ ...m, content: m.content + data.delta, ttftMs }));
            }
            if (data.done) {
              patchAssistant({
                latencyMs: data.latency_ms ?? Math.round(performance.now() - startedAt),
                ttftMs,
                promptTokens: data.prompt_tokens ?? 0,
                completionTokens: data.completion_tokens ?? 0,
                tokensPerSec: data.tokens_per_sec ?? null,
              });
            }
          }
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        patchAssistant({
          cancelled: true,
          latencyMs: Math.round(performance.now() - startedAt),
          ttftMs,
        });
      } else {
        patchAssistant({
          error: err instanceof Error ? err.message : 'Inference request failed.',
          latencyMs: Math.round(performance.now() - startedAt),
        });
      }
    } finally {
      setActiveStreams((prev) => {
        const next = { ...prev };
        delete next[paneKey];
        return next;
      });
      const latestConv = conversationsRef.current.find((c) => c.id === convId);
      if (latestConv) {
        void persistConversation(latestConv);
      }
    }
  };

  // Build linear context history up to (and including) targetUserMsgId for a given pane
  const buildContextForTurn = (
    messages: PlaygroundMessage[],
    targetUserMsgId: string,
    pane: 'single' | 'A' | 'B'
  ): Array<{ role: 'user' | 'assistant'; content: string }> => {
    const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const m of messages) {
      if (m.role === 'user') {
        out.push({ role: 'user', content: m.content });
        if (m.id === targetUserMsgId) break;
      } else if (m.role === 'assistant' && !m.error && m.content.trim()) {
        if (pane === 'single' ? !m.pane || m.pane === 'single' || m.pane === 'A' : m.pane === pane) {
          out.push({ role: 'assistant', content: m.content });
        }
      }
    }
    return out;
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConv || isStreamingAny) return;
    const prompt = composerInput.trim();
    if (!prompt) return;

    const modelAObj = availableModels.find((m) => m.id === activeConv.modelA);
    const modelBObj = availableModels.find((m) => m.id === activeConv.modelB);

    const userMsgId = `u-${Date.now()}`;
    const userMsg: PlaygroundMessage = {
      id: userMsgId,
      role: 'user',
      content: prompt,
    };

    const nextTitle =
      activeConv.messages.length === 0
        ? prompt.slice(0, 56) + (prompt.length > 56 ? '...' : '')
        : activeConv.title;

    if (activeConv.mode === 'single') {
      const assistantId = `a-${Date.now()}`;
      const assistantStub: PlaygroundMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        model: modelAObj?.label || activeConv.modelA || 'Unassigned',
        pane: 'single',
        parentTurnId: userMsgId,
      };
      const updatedMessages = [...activeConv.messages, userMsg, assistantStub];
      const nextConv: PlaygroundConversation = {
        ...activeConv,
        title: nextTitle,
        messages: updatedMessages,
        updatedAt: new Date().toISOString(),
      };
      setConversations((prev) => prev.map((c) => (c.id === activeConv.id ? nextConv : c)));
      setComposerInput('');
      void persistConversation(nextConv);

      const context = buildContextForTurn(updatedMessages, userMsgId, 'single');
      await streamSingleCompletion({
        convId: activeConv.id,
        paneKey: 'single',
        assistantMsgId: assistantId,
        modelId: activeConv.modelA,
        historyForRequest: context,
        systemPrompt: activeConv.systemPrompt,
        temperature: activeConv.temperature,
        maxTokens: activeConv.maxTokens,
        topP: activeConv.topP,
        numCtx: activeConv.numCtx,
      });
    } else {
      const assistantAId = `aA-${Date.now()}`;
      const assistantBId = `aB-${Date.now() + 1}`;
      const stubA: PlaygroundMessage = {
        id: assistantAId,
        role: 'assistant',
        content: '',
        model: modelAObj?.label || activeConv.modelA || 'Model A',
        pane: 'A',
        parentTurnId: userMsgId,
      };
      const stubB: PlaygroundMessage = {
        id: assistantBId,
        role: 'assistant',
        content: '',
        model: modelBObj?.label || activeConv.modelB || 'Model B',
        pane: 'B',
        parentTurnId: userMsgId,
      };
      const updatedMessages = [...activeConv.messages, userMsg, stubA, stubB];
      const nextConv: PlaygroundConversation = {
        ...activeConv,
        title: nextTitle,
        messages: updatedMessages,
        updatedAt: new Date().toISOString(),
      };
      setConversations((prev) => prev.map((c) => (c.id === activeConv.id ? nextConv : c)));
      setComposerInput('');
      void persistConversation(nextConv);

      const ctxA = buildContextForTurn(updatedMessages, userMsgId, 'A');
      const ctxB = buildContextForTurn(updatedMessages, userMsgId, 'B');

      await Promise.all([
        streamSingleCompletion({
          convId: activeConv.id,
          paneKey: 'A',
          assistantMsgId: assistantAId,
          modelId: activeConv.modelA,
          historyForRequest: ctxA,
          systemPrompt: activeConv.systemPrompt,
          temperature: activeConv.temperature,
          maxTokens: activeConv.maxTokens,
          topP: activeConv.topP,
          numCtx: activeConv.numCtx,
        }),
        streamSingleCompletion({
          convId: activeConv.id,
          paneKey: 'B',
          assistantMsgId: assistantBId,
          modelId: activeConv.modelB,
          historyForRequest: ctxB,
          systemPrompt: activeConv.systemPrompt,
          temperature: activeConv.temperature,
          maxTokens: activeConv.maxTokens,
          topP: activeConv.topP,
          numCtx: activeConv.numCtx,
        }),
      ]);
    }
  };

  const handleRegenerate = async (assistantMsg: PlaygroundMessage) => {
    if (!activeConv) return;
    const paneKey = assistantMsg.pane || 'single';
    if (activeStreams[paneKey]) return;

    // Locate parent user turn (fallback to nearest preceding user turn)
    let parentUserId = assistantMsg.parentTurnId;
    if (!parentUserId) {
      const idx = activeConv.messages.findIndex((m) => m.id === assistantMsg.id);
      for (let i = idx - 1; i >= 0; i--) {
        if (activeConv.messages[i].role === 'user') {
          parentUserId = activeConv.messages[i].id;
          break;
        }
      }
    }
    if (!parentUserId) return;

    const targetModelId = paneKey === 'B' ? activeConv.modelB : activeConv.modelA;
    const targetModelObj = availableModels.find((m) => m.id === targetModelId);

    const clearedMessages = activeConv.messages.map((m) =>
      m.id === assistantMsg.id
        ? {
            ...m,
            content: '',
            model: targetModelObj?.label || targetModelId || m.model,
            error: undefined,
            cancelled: false,
            latencyMs: undefined,
            ttftMs: undefined,
            promptTokens: undefined,
            completionTokens: undefined,
            tokensPerSec: undefined,
          }
        : m
    );
    const updatedConv: PlaygroundConversation = {
      ...activeConv,
      messages: clearedMessages,
      updatedAt: new Date().toISOString(),
    };
    setConversations((prev) => prev.map((c) => (c.id === activeConv.id ? updatedConv : c)));

    const context = buildContextForTurn(clearedMessages, parentUserId, paneKey);
    await streamSingleCompletion({
      convId: activeConv.id,
      paneKey,
      assistantMsgId: assistantMsg.id,
      modelId: targetModelId,
      historyForRequest: context,
      systemPrompt: activeConv.systemPrompt,
      temperature: activeConv.temperature,
      maxTokens: activeConv.maxTokens,
      topP: activeConv.topP,
      numCtx: activeConv.numCtx,
    });
  };

  const handleCopyMessage = async (msg: PlaygroundMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMessageId(msg.id);
      setTimeout(() => setCopiedMessageId(null), 1600);
    } catch {
      // ignore
    }
  };

  // Group turns into user + associated assistant replies for unified Single & Compare rendering
  const groupedTurns = useMemo(() => {
    if (!activeConv) return [];
    const groups: Array<{
      userMsg: PlaygroundMessage;
      replies: PlaygroundMessage[];
    }> = [];
    for (const msg of activeConv.messages) {
      if (msg.role === 'user') {
        groups.push({ userMsg: msg, replies: [] });
      } else if (groups.length > 0) {
        groups[groups.length - 1].replies.push(msg);
      }
    }
    return groups;
  }, [activeConv]);

  const sessionTokenTotals = useMemo(() => {
    if (!activeConv) return { prompt: 0, completion: 0 };
    return activeConv.messages.reduce(
      (acc, m) => ({
        prompt: acc.prompt + (m.promptTokens || 0),
        completion: acc.completion + (m.completionTokens || 0),
      }),
      { prompt: 0, completion: 0 }
    );
  }, [activeConv]);

  const filteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.modelA.toLowerCase().includes(q) ||
        c.modelB.toLowerCase().includes(q)
    );
  }, [conversations, historySearch]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [groupedTurns.length, isStreamingAny]);

  const renderAssistantCard = (msg: PlaygroundMessage, paneLabel?: string) => {
    const paneKey = msg.pane || 'single';
    const activeStream = activeStreams[paneKey];
    const isThisStreaming = activeStream?.messageId === msg.id;

    return (
      <div
        key={msg.id}
        className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 flex flex-col gap-3 min-w-0"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-[#1c3239]">
          <div className="flex items-center gap-2 text-xs min-w-0">
            {paneLabel && (
              <span className="font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                {paneLabel}
              </span>
            )}
            <span className="font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee] truncate">
              {msg.model || 'Model'}
            </span>
            {isThisStreaming && (
              <span className="text-blue-600 dark:text-blue-400 font-medium shrink-0">
                Streaming
              </span>
            )}
            {!isThisStreaming && msg.cancelled && (
              <span className="text-amber-600 dark:text-amber-400 shrink-0">Stopped</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isThisStreaming ? (
              <button
                type="button"
                onClick={() => handleStopPane(paneKey)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleRegenerate(msg)}
                  disabled={Boolean(activeStreams[paneKey])}
                  title="Regenerate response"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-40"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Regenerate</span>
                </button>
                {msg.content && (
                  <button
                    type="button"
                    onClick={() => void handleCopyMessage(msg)}
                    title="Copy full response"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
                  >
                    {copiedMessageId === msg.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="min-h-[28px]">
          {msg.error ? (
            <div className="flex items-start gap-2 p-3 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div>{msg.error}</div>
              </div>
            </div>
          ) : msg.content ? (
            <MarkdownMessage content={msg.content} />
          ) : isThisStreaming ? (
            <div className="flex items-center gap-2 text-xs text-[#518994] dark:text-[#6698a0] py-1">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Waiting for first token...</span>
            </div>
          ) : (
            <span className="text-xs text-[#477983]">Empty response.</span>
          )}
        </div>

        {(msg.latencyMs !== undefined ||
          msg.promptTokens !== undefined ||
          msg.completionTokens !== undefined) && (
          <div className="pt-2 border-t border-slate-100 dark:border-[#1c3239] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
            {msg.latencyMs !== undefined && <span>Latency: {msg.latencyMs} ms</span>}
            {msg.ttftMs !== undefined && <span>TTFT: {msg.ttftMs} ms</span>}
            {msg.tokensPerSec !== undefined && msg.tokensPerSec !== null && (
              <span>Speed: {msg.tokensPerSec} tok/s</span>
            )}
            {(msg.promptTokens || msg.completionTokens) ? (
              <span>
                Tokens: {msg.promptTokens ?? 0} in · {msg.completionTokens ?? 0} out (
                {(msg.promptTokens ?? 0) + (msg.completionTokens ?? 0)} total)
              </span>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative flex border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden h-[calc(100vh-11.5rem)] min-h-[640px]">
      {/* Left Conversation History Sidebar */}
      {showHistoryRail && (
        <aside className="absolute inset-y-0 left-0 z-30 w-68 shadow-lg lg:shadow-none lg:static lg:w-64 shrink-0 border-r border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] flex flex-col">
          <div className="p-3 border-b border-[#1f3b47] dark:border-[#233c44] space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleNewChat()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:opacity-90 transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setShowHistoryRail(false)}
                className="lg:hidden px-2 py-2 text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100 border border-[#1f3b47] dark:border-[#233c44] rounded-md"
              >
                Close
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#477983] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search history..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {conversationsLoading ? (
              <div className="p-3 space-y-2">
                <div className="h-10 rounded bg-[#162b36]/70 dark:bg-[#0d1c22]/70" />
                <div className="h-10 rounded bg-[#162b36]/70 dark:bg-[#0d1c22]/70" />
                <div className="h-10 rounded bg-[#162b36]/70 dark:bg-[#0d1c22]/70" />
              </div>
            ) : conversationsError ? (
              <div className="p-3 text-xs text-red-600 dark:text-red-400 space-y-2">
                <div>{conversationsError}</div>
                <button
                  type="button"
                  onClick={() => void loadConversations()}
                  className="text-blue-600 dark:text-blue-400 underline"
                >
                  Retry
                </button>
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-4 text-center text-xs text-[#518994] dark:text-[#6698a0]">
                No matching conversations.
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = conv.id === activeConv?.id;
                const isConfirming = confirmDeleteId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group rounded-md border transition-colors ${
                      isActive
                        ? 'bg-[#0f1d26] dark:bg-[#070c10] border-[#254654] dark:border-[#2b4850]'
                        : 'border-transparent hover:bg-[#0f1d26]/70 dark:hover:bg-[#0a1318]/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5 p-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setActiveConvId(conv.id);
                        }}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="text-xs font-medium text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                          {conv.title}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#518994] dark:text-[#6698a0] tabular-nums truncate">
                          <span>{conv.mode === 'compare' ? 'Compare' : 'Single'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{conv.messages.length} msgs</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatShortTime(conv.updatedAt)}</span>
                        </div>
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleDeleteConversation(conv.id)}
                            className="px-1.5 py-0.5 text-[11px] font-medium bg-red-600 text-white rounded"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 text-[11px] text-[#518994] hover:text-[#8ecdd7] dark:hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(conv.id)}
                          aria-label={`Delete ${conv.title}`}
                          className="p-1 text-[#477983] hover:text-red-600 dark:hover:text-red-400 opacity-70 group-hover:opacity-100 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Center Conversation & Comparison Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Workspace Toolbar */}
        <div className="px-4 py-2.5 border-b border-[#1f3b47] dark:border-[#233c44] flex flex-wrap items-center justify-between gap-3 bg-[#0b161d]/40 dark:bg-[#05080b]/30">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowHistoryRail((v) => !v)}
              title="Toggle conversation history"
              className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {/* Single vs Compare Mode Switch */}
            <div className="flex items-center gap-1 p-0.5 bg-[#12232d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
              <button
                type="button"
                disabled={isStreamingAny}
                onClick={() =>
                  updateActiveConversation((c) => ({ ...c, mode: 'single' }))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeConv?.mode !== 'compare'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Single</span>
              </button>
              <button
                type="button"
                disabled={isStreamingAny}
                onClick={() =>
                  updateActiveConversation((c) => ({ ...c, mode: 'compare' }))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeConv?.mode === 'compare'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Compare A / B</span>
              </button>
            </div>

            {/* Model A Selector */}
            <div className="flex items-center gap-1.5">
              {activeConv?.mode === 'compare' && (
                <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  A:
                </span>
              )}
              <select
                value={activeConv?.modelA || ''}
                disabled={availableModels.length === 0 || isStreamingAny}
                onChange={(e) =>
                  updateActiveConversation((c) => ({ ...c, modelA: e.target.value }))
                }
                aria-label="Select Model A"
                className="max-w-[230px] px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] disabled:opacity-50"
              >
                {availableModels.length === 0 ? (
                  <option value="">No models detected</option>
                ) : (
                  availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Model B Selector (Comparison Mode) */}
            {activeConv?.mode === 'compare' && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  B:
                </span>
                <select
                  value={activeConv?.modelB || ''}
                  disabled={availableModels.length === 0 || isStreamingAny}
                  onChange={(e) =>
                    updateActiveConversation((c) => ({ ...c, modelB: e.target.value }))
                  }
                  aria-label="Select Model B"
                  className="max-w-[230px] px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] disabled:opacity-50"
                >
                  {availableModels.length === 0 ? (
                    <option value="">No models detected</option>
                  ) : (
                    availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[#518994] dark:text-[#6698a0] tabular-nums">
              {ollamaStatus.loading ? (
                <span>Probing Ollama...</span>
              ) : ollamaStatus.available ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  Ollama v{ollamaStatus.version} · {ollamaModels.length} installed
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">Ollama offline</span>
              )}
            </span>

            <button
              type="button"
              onClick={() => void refreshModels()}
              title="Refresh connected models"
              className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ollamaStatus.loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setShowSettingsRail((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Parameters</span>
              <PanelRight className="w-3.5 h-3.5 md:hidden" />
            </button>
          </div>
        </div>

        {/* Ollama Offline / Missing Models Notice */}
        {!ollamaStatus.loading && ollamaModels.length === 0 && (
          <div className="px-4 py-2.5 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
            <span>
              {ollamaStatus.available
                ? 'Ollama is online with zero models pulled. Pull an allowlisted model to run local inference.'
                : ollamaStatus.error ||
                  'Ollama daemon is unreachable. Start Ollama locally or configure OLLAMA_BASE_URL.'}
              {geminiAvailable ? ' Cloud Proxy (gemini-4-hydrogen) remains active.' : ''}
            </span>
            <button
              type="button"
              onClick={() => navigate('/ollama')}
              className="font-medium underline underline-offset-2 whitespace-nowrap"
            >
              Open Ollama Runtime
            </button>
          </div>
        )}

        {/* Streamed Conversation Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {groupedTurns.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto py-8 space-y-5">
              <div className="space-y-2">
                <h2 className="font-display text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  {activeConv?.mode === 'compare'
                    ? 'Side-by-Side Model Comparison'
                    : 'OpenForge AI Playground'}
                </h2>
                <p className="text-xs text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                  Experiment with Ollama models and server inference endpoints with real-time streaming, Markdown code rendering, response regeneration, and latency/token telemetry.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 w-full">
                {STARTER_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setComposerInput(sample)}
                    className="text-left p-3 text-xs border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d]/70 dark:bg-[#05080b]/60 text-[#78b8c3] dark:text-[#8cc0c7] hover:border-blue-500/60 transition-colors"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            groupedTurns.map(({ userMsg, replies }) => (
              <div key={userMsg.id} className="space-y-3">
                {/* User Message */}
                <div className="flex justify-end">
                  <div className="max-w-3xl rounded-[2px] border border-[#1f3b47] dark:border-[#2b4850] bg-[#12232d] dark:bg-[#0d1c22] px-4 py-3 text-sm text-[#a4dce6] dark:text-[#8fe3ee] whitespace-pre-wrap">
                    {userMsg.content}
                  </div>
                </div>

                {/* Assistant Reply / Side-by-Side Compare Grid */}
                {activeConv?.mode === 'compare' && replies.length > 1 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
                    {replies.map((reply) =>
                      renderAssistantCard(
                        reply,
                        reply.pane === 'B' ? 'Model B' : 'Model A'
                      )
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {replies.map((reply) => renderAssistantCard(reply))}
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Sticky Bottom Composer */}
        <form
          onSubmit={handleSend}
          className="p-3.5 border-t border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#070c10] space-y-2"
        >
          <div className="flex items-end gap-2.5">
            <textarea
              rows={2}
              value={composerInput}
              onChange={(e) => setComposerInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                availableModels.length === 0
                  ? 'Connect an Ollama model or configure GEMINI_API_KEY to start...'
                  : activeConv?.mode === 'compare'
                    ? 'Send a prompt to stream Model A and Model B side-by-side (Enter to send)...'
                    : 'Send a message (Enter to send, Shift+Enter for newline)...'
              }
              className="flex-1 px-3 py-2 text-sm border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/30 resize-y max-h-40"
            />
            {isStreamingAny ? (
              <button
                type="button"
                onClick={handleStopAll}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!composerInput.trim() || availableModels.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-40 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{activeConv?.mode === 'compare' ? 'Compare' : 'Send'}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#518994] dark:text-[#6698a0] tabular-nums">
            <span>
              Temp {activeConv?.temperature ?? 0.2} · Max {activeConv?.maxTokens ?? 2048} tokens · Ctx{' '}
              {activeConv?.numCtx ?? 8192}
            </span>
            <span>
              Session total: {sessionTokenTotals.prompt + sessionTokenTotals.completion} tokens (
              {sessionTokenTotals.prompt} in / {sessionTokenTotals.completion} out)
            </span>
          </div>
        </form>
      </div>

      {/* Right Parameters, System Prompt & Connection Rail */}
      {showSettingsRail && activeConv && (
        <aside className="absolute inset-y-0 right-0 z-30 w-80 shadow-lg lg:shadow-none lg:static shrink-0 border-l border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] flex flex-col overflow-y-auto p-4 space-y-5">
          <div className="flex items-center justify-between lg:hidden pb-2 border-b border-[#1f3b47] dark:border-[#233c44]">
            <span className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              Playground Parameters
            </span>
            <button
              type="button"
              onClick={() => setShowSettingsRail(false)}
              className="text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100"
            >
              Close
            </button>
          </div>
          {/* System Prompt */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                System Prompt
              </label>
              {savedPromptTemplates.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = savedPromptTemplates.find((p) => p.id === e.target.value);
                    if (tpl) {
                      updateActiveConversation((c) => ({ ...c, systemPrompt: tpl.systemPrompt }));
                    }
                  }}
                  aria-label="Load prompt template"
                  className="max-w-[140px] px-2 py-1 text-[11px] border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#8cc0c7]"
                >
                  <option value="">Load preset...</option>
                  {savedPromptTemplates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.slug}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <textarea
              rows={5}
              value={activeConv.systemPrompt}
              onChange={(e) =>
                updateActiveConversation((c) => ({ ...c, systemPrompt: e.target.value }), false)
              }
              onBlur={() => void persistConversation(activeConv)}
              placeholder="Define role, constraints, or JSON formatting rules..."
              className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {/* Sampling & Token Settings */}
          <div className="space-y-4 pt-3 border-t border-[#1f3b47] dark:border-[#233c44]">
            <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              Model Parameters
            </div>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[#63a0ab] dark:text-[#6698a0]">Temperature</span>
                <span className="font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {activeConv.temperature.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={activeConv.temperature}
                onChange={(e) =>
                  updateActiveConversation((c) => ({
                    ...c,
                    temperature: Number(e.target.value),
                  }))
                }
                className="w-full"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[#63a0ab] dark:text-[#6698a0]">Max Tokens</span>
                <span className="font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {activeConv.maxTokens}
                </span>
              </div>
              <input
                type="range"
                min={128}
                max={8192}
                step={128}
                value={activeConv.maxTokens}
                onChange={(e) =>
                  updateActiveConversation((c) => ({
                    ...c,
                    maxTokens: Number(e.target.value),
                  }))
                }
                className="w-full"
              />
            </label>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[#63a0ab] dark:text-[#6698a0]">Top P</span>
                <span className="font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {activeConv.topP.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={activeConv.topP}
                onChange={(e) =>
                  updateActiveConversation((c) => ({
                    ...c,
                    topP: Number(e.target.value),
                  }))
                }
                className="w-full"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Context Window (`num_ctx`)</span>
              <select
                value={activeConv.numCtx}
                onChange={(e) =>
                  updateActiveConversation((c) => ({
                    ...c,
                    numCtx: Number(e.target.value),
                  }))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
              >
                <option value={4096}>4,096 tokens</option>
                <option value={8192}>8,192 tokens</option>
                <option value={16384}>16,384 tokens</option>
                <option value={32768}>32,768 tokens</option>
              </select>
            </label>

            {geminiAvailable && (
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                  Cloud Reasoning Effort
                </span>
                <select
                  value={thinkingLevel}
                  onChange={(e) => setThinkingLevel(e.target.value as 'low' | 'medium' | 'high')}
                  className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                >
                  <option value="low">Low (fastest)</option>
                  <option value="medium">Medium</option>
                  <option value="high">High (deep reasoning)</option>
                </select>
              </label>
            )}
          </div>

          {/* Ollama Connection Source */}
          <div className="space-y-2.5 pt-3 border-t border-[#1f3b47] dark:border-[#233c44]">
            <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              Ollama Target
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#12232d] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
              <button
                type="button"
                onClick={() => setOllamaSource('backend')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  ollamaSource === 'backend'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#518994] dark:text-[#6698a0]'
                }`}
              >
                Backend API
              </button>
              <button
                type="button"
                onClick={() => setOllamaSource('local')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  ollamaSource === 'local'
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#518994] dark:text-[#6698a0]'
                }`}
              >
                127.0.0.1:11434
              </button>
            </div>
            <p className="text-[11px] text-[#518994] dark:text-[#6698a0] leading-relaxed">
              Backend API proxies strictly to <code className="font-mono">OLLAMA_BASE_URL</code>. Use{' '}
              <code className="font-mono">127.0.0.1:11434</code> to talk directly to your local workstation.
            </p>
            <button
              type="button"
              onClick={() => navigate('/ollama')}
              className="w-full py-1.5 px-3 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
            >
              Manage Ollama Models
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
