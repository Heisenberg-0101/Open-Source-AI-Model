import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  History,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { MarkdownMessage } from './MarkdownMessage';
import { PromptTemplate } from '../data/platformData';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

export interface PromptVersionSnapshot {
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

export interface StudioPrompt {
  id: string;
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
  versions: PromptVersionSnapshot[];
  updatedAt: string;
}

export interface RuleCheckResult {
  label: string;
  passed: boolean;
  detail: string;
}

export interface PromptRunOutput {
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
  cancelled?: boolean;
  ruleChecks?: RuleCheckResult[];
  humanScore?: number;
  humanNotes?: string;
}

export interface PromptExecutionRun {
  id: string;
  promptId: string;
  promptSlug: string;
  promptVersion: number;
  compiledSystem: string;
  compiledUser: string;
  estimatedInputTokens: number;
  variables: Record<string, string>;
  temperature: number;
  maxTokens: number;
  outputs: PromptRunOutput[];
  createdAt: string;
}

interface ModelOption {
  id: string;
  label: string;
  provider: 'ollama-api' | 'ollama-local' | 'cloud';
  modelName: string;
}

interface EvalConfig {
  requireJson: boolean;
  requiredKeywords: string;
  forbiddenStrings: string;
  maxLatencyMs: number;
  maxWords: number;
}

const CATEGORIES = ['General', 'Engineering', 'SQL & Data', 'Security', 'Reasoning', 'Evaluation'];

/**
 * Deterministic BPE-style token estimator (~4 chars / word+punctuation split).
 * Clearly labeled as an estimate; actual token counts are reported by the runtime after execution.
 */
function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const segments = trimmed.match(/[\w]+|[^\s\w]/g) ?? [];
  let count = 0;
  for (const seg of segments) {
    count += seg.length <= 4 ? 1 : Math.ceil(seg.length / 4);
  }
  return Math.max(1, count);
}

function seedStudioPrompt(p: PromptTemplate): StudioPrompt {
  const category = p.slug.includes('sql')
    ? 'SQL & Data'
    : p.slug.includes('security')
      ? 'Security'
      : 'Engineering';
  const now = new Date().toISOString();
  return {
    id: p.id,
    slug: p.slug,
    category,
    description: p.description,
    version: p.version,
    systemPrompt: p.systemPrompt,
    userTemplate: p.userTemplate,
    variables: p.variables,
    temperature: p.temperature,
    maxTokens: 2048,
    topP: 0.9,
    numCtx: 8192,
    sharedToCommunity: false,
    versions: [
      {
        version: p.version,
        note: 'Initial template baseline',
        systemPrompt: p.systemPrompt,
        userTemplate: p.userTemplate,
        variables: p.variables,
        temperature: p.temperature,
        maxTokens: 2048,
        topP: 0.9,
        numCtx: 8192,
        createdAt: now,
      },
    ],
    updatedAt: now,
  };
}

function evaluateOutputAgainstRules(
  output: PromptRunOutput,
  rules: EvalConfig
): RuleCheckResult[] {
  const checks: RuleCheckResult[] = [];
  const text = output.content || '';

  checks.push({
    label: 'Non-empty output',
    passed: !output.error && text.trim().length > 0,
    detail: output.error ? `Error: ${output.error}` : `${text.trim().length} chars`,
  });

  if (rules.requireJson) {
    let validJson = false;
    let detail = 'Valid JSON parsed';
    try {
      const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const candidate = fenced ? fenced[1].trim() : text.trim();
      JSON.parse(candidate);
      validJson = true;
    } catch (e) {
      detail = e instanceof Error ? e.message : 'Invalid JSON syntax';
    }
    checks.push({ label: 'Valid JSON structure', passed: validJson, detail });
  }

  const reqKeywords = rules.requiredKeywords
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (reqKeywords.length > 0) {
    const missing = reqKeywords.filter((kw) => !text.toLowerCase().includes(kw.toLowerCase()));
    checks.push({
      label: 'Required keywords present',
      passed: missing.length === 0,
      detail: missing.length === 0 ? `All ${reqKeywords.length} found` : `Missing: ${missing.join(', ')}`,
    });
  }

  const forbidden = rules.forbiddenStrings
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (forbidden.length > 0) {
    const found = forbidden.filter((fw) => text.toLowerCase().includes(fw.toLowerCase()));
    checks.push({
      label: 'No forbidden strings',
      passed: found.length === 0,
      detail: found.length === 0 ? 'Clean' : `Matched: ${found.join(', ')}`,
    });
  }

  if (rules.maxLatencyMs > 0 && output.latencyMs !== undefined) {
    checks.push({
      label: `Latency <= ${rules.maxLatencyMs} ms`,
      passed: output.latencyMs <= rules.maxLatencyMs,
      detail: `${output.latencyMs} ms`,
    });
  }

  if (rules.maxWords > 0) {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    checks.push({
      label: `Word count <= ${rules.maxWords}`,
      passed: words <= rules.maxWords,
      detail: `${words} words`,
    });
  }

  return checks;
}

export function PromptStudioView() {
  const { navigate } = useRouter();
  const { user, prompts: storePrompts, savePrompt, createPrompt, addDiscussion } = usePlatform();

  // Library & Organization State
  const [library, setLibrary] = useState<StudioPrompt[]>(() => storePrompts.map(seedStudioPrompt));
  const [runs, setRuns] = useState<PromptExecutionRun[]>([]);
  const [loadingStudio, setLoadingStudio] = useState(true);
  const [selectedId, setSelectedId] = useState<string>(storePrompts[0]?.id ?? '');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [showLibraryRail, setShowLibraryRail] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1180 : true
  );

  // Editor Draft State (Left Pane)
  const [slug, setSlug] = useState('');
  const [category, setCategory] = useState('Engineering');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [userTemplate, setUserTemplate] = useState('');
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [temperature, setTemperature] = useState(0.2);
  const [maxTokens, setMaxTokens] = useState(2048);
  const [topP, setTopP] = useState(0.9);
  const [numCtx, setNumCtx] = useState(8192);
  const [commitNote, setCommitNote] = useState('');
  const [leftTab, setLeftTab] = useState<'editor' | 'preview' | 'versions'>('editor');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  // Live Runtime Models (Ollama initially + Cloud Proxy if configured)
  const [ollamaSource, setOllamaSource] = useState<'backend' | 'local'>('backend');
  const [ollamaStatus, setOllamaStatus] = useState<{
    loading: boolean;
    available: boolean;
    version?: string | null;
    error?: string | null;
  }>({ loading: true, available: false });
  const [ollamaModels, setOllamaModels] = useState<ModelOption[]>([]);
  const [geminiAvailable, setGeminiAvailable] = useState(false);

  // Right Pane Output, Compare & Evaluation State
  const [compareMode, setCompareMode] = useState(false);
  const [modelA, setModelA] = useState('');
  const [modelB, setModelB] = useState('');
  const [rightTab, setRightTab] = useState<'output' | 'evaluate' | 'history'>('output');
  const [currentOutputs, setCurrentOutputs] = useState<PromptRunOutput[]>([]);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [activeControllers, setActiveControllers] = useState<Record<string, AbortController>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Evaluation Rules & AI Candidate Critique
  const [evalRules, setEvalRules] = useState<EvalConfig>({
    requireJson: false,
    requiredKeywords: '',
    forbiddenStrings: 'As an AI,TODO',
    maxLatencyMs: 8000,
    maxWords: 1200,
  });
  const [critiqueLoading, setCritiqueLoading] = useState(false);
  const [critiqueError, setCritiqueError] = useState<string | null>(null);
  const [candidateSuggestion, setCandidateSuggestion] = useState<{
    rationale: string;
    systemPrompt: string;
    userTemplate: string;
  } | null>(null);

  // Modals: Import/Export & Share to Community
  const [showImportExport, setShowImportExport] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareRepo, setShareRepo] = useState('openforge/prompt-library');
  const [shareTitle, setShareTitle] = useState('');
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = {};
    if (user) {
      h['X-OpenForge-User'] = user.handle;
      h['X-OpenForge-Role'] = 'user';
    }
    return h;
  }, [user]);

  const activePrompt = useMemo(
    () => library.find((p) => p.id === selectedId) ?? library[0] ?? null,
    [library, selectedId]
  );

  const hydrateDraftFromPrompt = useCallback((p: StudioPrompt) => {
    setSelectedId(p.id);
    setSlug(p.slug);
    setCategory(p.category || 'General');
    setDescription(p.description || '');
    setSystemPrompt(p.systemPrompt);
    setUserTemplate(p.userTemplate);
    setVariables({ ...(p.variables || {}) });
    setTemperature(p.temperature ?? 0.2);
    setMaxTokens(p.maxTokens ?? 2048);
    setTopP(p.topP ?? 0.9);
    setNumCtx(p.numCtx ?? 8192);
    setCommitNote('');
    setCandidateSuggestion(null);
    setCritiqueError(null);
  }, []);

  // Load persisted studio prompts and execution history
  const loadStudioState = useCallback(async () => {
    setLoadingStudio(true);
    try {
      if (!user) {
        const seeded = storePrompts.map(seedStudioPrompt);
        setLibrary(seeded);
        if (seeded[0]) hydrateDraftFromPrompt(seeded[0]);
        return;
      }
      const res = await fetch('/api/v1/prompts/studio', { headers: authHeaders() });
      if (!res.ok) throw new Error('Failed to load Prompt Studio');
      const data = (await res.json()) as {
        prompts: StudioPrompt[];
        runs: PromptExecutionRun[];
      };

      if (data.prompts.length > 0) {
        setLibrary(data.prompts);
        hydrateDraftFromPrompt(data.prompts[0]);
      } else {
        const seeded = storePrompts.map(seedStudioPrompt);
        setLibrary(seeded);
        if (seeded[0]) hydrateDraftFromPrompt(seeded[0]);
        await Promise.all(
          seeded.map((item) =>
            fetch(`/api/v1/prompts/studio/${encodeURIComponent(item.id)}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', ...authHeaders() },
              body: JSON.stringify(item),
            })
          )
        );
      }
      setRuns(data.runs || []);
    } catch {
      const seeded = storePrompts.map(seedStudioPrompt);
      setLibrary(seeded);
      if (seeded[0]) hydrateDraftFromPrompt(seeded[0]);
    } finally {
      setLoadingStudio(false);
    }
  }, [authHeaders, hydrateDraftFromPrompt, storePrompts, user]);

  // Discover real Ollama & server models
  const refreshModels = useCallback(async () => {
    setOllamaStatus((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const hRes = await fetch('/api/health');
      if (hRes.ok) {
        const h = (await hRes.json()) as { geminiConfigured?: boolean };
        setGeminiAvailable(Boolean(h.geminiConfigured));
      }
    } catch {
      // ignore
    }

    try {
      if (ollamaSource === 'backend') {
        const res = await fetch('/api/v1/runtime/ollama/health', { headers: authHeaders() });
        if (!res.ok) throw new Error(`Runtime probe failed (${res.status})`);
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
            error: hData.error || 'Ollama offline.',
          });
          return;
        }
        const mRes = await fetch('/api/v1/runtime/ollama/models', { headers: authHeaders() });
        if (!mRes.ok) throw new Error(`Failed to list models (${mRes.status})`);
        const mData = (await mRes.json()) as { models: Array<{ name: string }> };
        setOllamaModels(
          mData.models.map((m) => ({
            id: `ollama-api:${m.name}`,
            label: m.name,
            provider: 'ollama-api',
            modelName: m.name,
          }))
        );
        setOllamaStatus({ loading: false, available: true, version: hData.version });
      } else {
        const verRes = await fetch('http://127.0.0.1:11434/api/version');
        if (!verRes.ok) throw new Error(`Local Ollama returned HTTP ${verRes.status}`);
        const ver = (await verRes.json()) as { version?: string };
        const tagsRes = await fetch('http://127.0.0.1:11434/api/tags');
        if (!tagsRes.ok) throw new Error(`Local /api/tags failed (${tagsRes.status})`);
        const tags = (await tagsRes.json()) as { models?: Array<{ name: string }> };
        setOllamaModels(
          (tags.models || []).map((m) => ({
            id: `ollama-local:${m.name}`,
            label: m.name,
            provider: 'ollama-local',
            modelName: m.name,
          }))
        );
        setOllamaStatus({ loading: false, available: true, version: ver.version || 'local' });
      }
    } catch (err) {
      setOllamaModels([]);
      setOllamaStatus({
        loading: false,
        available: false,
        error: err instanceof Error ? err.message : 'Ollama server unreachable.',
      });
    }
  }, [authHeaders, ollamaSource]);

  useEffect(() => {
    void loadStudioState();
  }, []);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  const availableModels = useMemo<ModelOption[]>(() => {
    const list = [...ollamaModels];
    if (geminiAvailable) {
      list.push({
        id: 'cloud:gemini-4-hydrogen',
        label: 'gemini-4-hydrogen (Cloud Proxy)',
        provider: 'cloud',
        modelName: 'gemini-4-hydrogen',
      });
    }
    return list;
  }, [ollamaModels, geminiAvailable]);

  useEffect(() => {
    if (availableModels.length === 0) return;
    if (!availableModels.some((m) => m.id === modelA)) {
      setModelA(availableModels[0].id);
    }
    if (!availableModels.some((m) => m.id === modelB)) {
      setModelB((availableModels[1] ?? availableModels[0]).id);
    }
  }, [availableModels, modelA, modelB]);

  // Extract dynamic {{variable}} placeholders from BOTH System Prompt and User Template
  const detectedVariables = useMemo(() => {
    const combined = `${systemPrompt}\n${userTemplate}`;
    const matches = [...combined.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g)].map((m) => m[1]);
    return Array.from(new Set(matches));
  }, [systemPrompt, userTemplate]);

  const interpolate = useCallback(
    (template: string) => {
      let out = template;
      for (const key of detectedVariables) {
        const val = variables[key];
        if (val !== undefined && val !== '') {
          out = out.replaceAll(`{{${key}}}`, val);
        }
      }
      return out;
    },
    [detectedVariables, variables]
  );

  const compiledSystem = useMemo(() => interpolate(systemPrompt), [interpolate, systemPrompt]);
  const compiledUser = useMemo(() => interpolate(userTemplate), [interpolate, userTemplate]);

  const unresolvedVariables = useMemo(() => {
    return detectedVariables.filter((k) => !(variables[k] ?? '').trim());
  }, [detectedVariables, variables]);

  const tokenStats = useMemo(() => {
    const sysTok = estimateTokens(compiledSystem);
    const usrTok = estimateTokens(compiledUser);
    const total = sysTok + usrTok;
    const budgetPct = Math.min(100, Math.round((total / Math.max(1, numCtx)) * 1000) / 10);
    return { sysTok, usrTok, total, budgetPct };
  }, [compiledSystem, compiledUser, numCtx]);

  const persistStudioPrompt = useCallback(
    async (record: StudioPrompt) => {
      if (!user) return;
      try {
        await fetch(`/api/v1/prompts/studio/${encodeURIComponent(record.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(record),
        });
      } catch {
        // ignore network error
      }
    },
    [authHeaders, user]
  );

  const persistExecutionRun = useCallback(
    async (run: PromptExecutionRun) => {
      if (!user) return;
      try {
        await fetch('/api/v1/prompts/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(run),
        });
      } catch {
        // ignore
      }
    },
    [authHeaders, user]
  );

  const handleSaveCommit = async () => {
    if (!activePrompt) return;
    const nextVersion = activePrompt.version + 1;
    const now = new Date().toISOString();
    const snapshot: PromptVersionSnapshot = {
      version: nextVersion,
      note: commitNote.trim() || `Saved revision v${nextVersion}`,
      systemPrompt,
      userTemplate,
      variables: { ...variables },
      temperature,
      maxTokens,
      topP,
      numCtx,
      createdAt: now,
    };

    const updated: StudioPrompt = {
      ...activePrompt,
      slug: slug.trim() || activePrompt.slug,
      category,
      description,
      version: nextVersion,
      systemPrompt,
      userTemplate,
      variables: { ...variables },
      temperature,
      maxTokens,
      topP,
      numCtx,
      versions: [snapshot, ...(activePrompt.versions || [])].slice(0, 50),
      updatedAt: now,
    };

    setLibrary((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    savePrompt({
      id: updated.id,
      slug: updated.slug,
      version: updated.version,
      description: updated.description,
      systemPrompt: updated.systemPrompt,
      userTemplate: updated.userTemplate,
      variables: updated.variables,
      temperature: updated.temperature,
      updatedAt: 'just now',
    });
    setCommitNote('');
    setSaveFeedback(`Committed v${nextVersion}`);
    setTimeout(() => setSaveFeedback(null), 2200);
    await persistStudioPrompt(updated);
  };

  const handleCreateNewPrompt = async () => {
    const id = `prm-${Date.now()}`;
    const now = new Date().toISOString();
    const created: StudioPrompt = {
      id,
      slug: `prompt-template-${library.length + 1}`,
      category: categoryFilter !== 'All' ? categoryFilter : 'Engineering',
      description: 'New versioned prompt template',
      version: 1,
      systemPrompt: 'You are a concise, precise technical assistant.',
      userTemplate: 'Objective: {{objective}}\nContext:\n{{context}}\n\nRequirements: {{constraints}}',
      variables: {
        objective: 'Design an idempotent webhook processor',
        context: 'FastAPI + PostgreSQL + Redis queue',
        constraints: 'Include retry backoff and signature verification',
      },
      temperature: 0.2,
      maxTokens: 2048,
      topP: 0.9,
      numCtx: 8192,
      sharedToCommunity: false,
      versions: [
        {
          version: 1,
          note: 'Created template',
          systemPrompt: 'You are a concise, precise technical assistant.',
          userTemplate: 'Objective: {{objective}}\nContext:\n{{context}}\n\nRequirements: {{constraints}}',
          variables: {
            objective: 'Design an idempotent webhook processor',
            context: 'FastAPI + PostgreSQL + Redis queue',
            constraints: 'Include retry backoff and signature verification',
          },
          temperature: 0.2,
          maxTokens: 2048,
          topP: 0.9,
          numCtx: 8192,
          createdAt: now,
        },
      ],
      updatedAt: now,
    };

    setLibrary((prev) => [created, ...prev]);
    createPrompt({
      id: created.id,
      slug: created.slug,
      version: 1,
      description: created.description,
      systemPrompt: created.systemPrompt,
      userTemplate: created.userTemplate,
      variables: created.variables,
      temperature: created.temperature,
      updatedAt: 'just now',
    });
    hydrateDraftFromPrompt(created);
    await persistStudioPrompt(created);
  };

  const handleDuplicatePrompt = async () => {
    if (!activePrompt) return;
    const id = `prm-${Date.now()}`;
    const now = new Date().toISOString();
    const copy: StudioPrompt = {
      ...activePrompt,
      id,
      slug: `${slug || activePrompt.slug}-copy`,
      version: 1,
      sharedToCommunity: false,
      versions: [
        {
          version: 1,
          note: `Duplicated from ${activePrompt.slug} v${activePrompt.version}`,
          systemPrompt,
          userTemplate,
          variables: { ...variables },
          temperature,
          maxTokens,
          topP,
          numCtx,
          createdAt: now,
        },
      ],
      updatedAt: now,
    };
    setLibrary((prev) => [copy, ...prev]);
    hydrateDraftFromPrompt(copy);
    await persistStudioPrompt(copy);
  };

  const handleDeletePrompt = async (id: string) => {
    setConfirmDeleteId(null);
    const remaining = library.filter((p) => p.id !== id);
    if (user) {
      await fetch(`/api/v1/prompts/studio/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }).catch(() => {});
    }
    if (remaining.length === 0) {
      setLibrary([]);
      await handleCreateNewPrompt();
    } else {
      setLibrary(remaining);
      if (selectedId === id) {
        hydrateDraftFromPrompt(remaining[0]);
      }
    }
  };

  const handleRestoreVersion = (snap: PromptVersionSnapshot) => {
    setSystemPrompt(snap.systemPrompt);
    setUserTemplate(snap.userTemplate);
    setVariables({ ...(snap.variables || {}) });
    setTemperature(snap.temperature);
    setMaxTokens(snap.maxTokens);
    setTopP(snap.topP);
    setNumCtx(snap.numCtx);
    setLeftTab('editor');
    setSaveFeedback(`Restored v${snap.version} to editor (unsaved)`);
    setTimeout(() => setSaveFeedback(null), 2500);
  };

  const isRunning = Object.keys(activeControllers).length > 0;

  const handleStopAll = () => {
    Object.values(activeControllers).forEach((c) => c.abort());
    setActiveControllers({});
  };

  const executeModelPane = async (
    pane: 'A' | 'B',
    targetModelId: string,
    runOutputsRef: PromptRunOutput[]
  ): Promise<PromptRunOutput> => {
    const modelOpt = availableModels.find((m) => m.id === targetModelId);
    const baseOutput: PromptRunOutput = {
      pane,
      modelId: targetModelId,
      modelLabel: modelOpt?.label || targetModelId || 'Unselected',
      content: '',
    };

    const updateOutputState = (patch: Partial<PromptRunOutput> | ((prev: PromptRunOutput) => PromptRunOutput)) => {
      const idx = runOutputsRef.findIndex((o) => o.pane === pane);
      if (idx >= 0) {
        runOutputsRef[idx] =
          typeof patch === 'function' ? patch(runOutputsRef[idx]) : { ...runOutputsRef[idx], ...patch };
      }
      setCurrentOutputs([...runOutputsRef]);
    };

    if (!modelOpt) {
      const errOut = {
        ...baseOutput,
        error: 'No live model selected. Connect Ollama or configure GEMINI_API_KEY.',
      };
      updateOutputState(errOut);
      return errOut;
    }

    const controller = new AbortController();
    setActiveControllers((prev) => ({ ...prev, [pane]: controller }));

    const started = performance.now();
    let ttftMs: number | undefined;

    try {
      if (modelOpt.provider === 'ollama-local') {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelOpt.modelName,
            messages: [
              ...(compiledSystem.trim() ? [{ role: 'system', content: compiledSystem }] : []),
              { role: 'user', content: compiledUser },
            ],
            options: { temperature, top_p: topP, num_ctx: numCtx, num_predict: maxTokens },
            stream: true,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`Local Ollama HTTP ${res.status}`);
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
              if (ttftMs === undefined) ttftMs = Math.round(performance.now() - started);
              updateOutputState((prev) => ({ ...prev, content: prev.content + delta, ttftMs }));
            }
            if (chunk.done) {
              const evalCount = Number(chunk.eval_count || 0);
              const evalNs = Number(chunk.eval_duration || 0);
              updateOutputState({
                latencyMs: Math.round(performance.now() - started),
                ttftMs,
                promptTokens: Number(chunk.prompt_eval_count || 0),
                completionTokens: evalCount,
                tokensPerSec:
                  evalNs > 0 && evalCount > 0 ? Math.round((evalCount / (evalNs / 1e9)) * 10) / 10 : null,
              });
            }
          }
        }
      } else {
        const endpoint =
          modelOpt.provider === 'ollama-api'
            ? '/api/v1/runtime/ollama/chat'
            : '/api/playground/chat';
        const bodyPayload =
          modelOpt.provider === 'ollama-api'
            ? {
                model: modelOpt.modelName,
                messages: [
                  ...(compiledSystem.trim() ? [{ role: 'system', content: compiledSystem }] : []),
                  { role: 'user', content: compiledUser },
                ],
                temperature,
                top_p: topP,
                num_ctx: numCtx,
                num_predict: maxTokens,
              }
            : {
                systemInstruction: compiledSystem,
                messages: [{ role: 'user', content: compiledUser }],
                thinkingLevel: 'low',
                temperature,
                topP,
                maxOutputTokens: maxTokens,
              };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(bodyPayload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || `Inference failed (HTTP ${res.status})`);
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Stream unavailable');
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
              if (ttftMs === undefined) ttftMs = Math.round(performance.now() - started);
              updateOutputState((prev) => ({ ...prev, content: prev.content + data.delta, ttftMs }));
            }
            if (data.done) {
              updateOutputState({
                latencyMs: data.latency_ms ?? Math.round(performance.now() - started),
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
        updateOutputState({
          cancelled: true,
          latencyMs: Math.round(performance.now() - started),
          ttftMs,
        });
      } else {
        updateOutputState({
          error: err instanceof Error ? err.message : 'Execution error.',
          latencyMs: Math.round(performance.now() - started),
        });
      }
    } finally {
      setActiveControllers((prev) => {
        const next = { ...prev };
        delete next[pane];
        return next;
      });
    }

    const latest = runOutputsRef.find((o) => o.pane === pane) ?? baseOutput;
    const ruleChecks = evaluateOutputAgainstRules(latest, evalRules);
    const finalized: PromptRunOutput = { ...latest, ruleChecks };
    updateOutputState(finalized);
    return finalized;
  };

  const handleRunTest = async () => {
    if (isRunning || !compiledUser.trim()) return;
    setRightTab('output');

    const modelAOpt = availableModels.find((m) => m.id === modelA);
    const modelBOpt = availableModels.find((m) => m.id === modelB);

    const initialOutputs: PromptRunOutput[] = compareMode
      ? [
          {
            pane: 'A',
            modelId: modelA,
            modelLabel: modelAOpt?.label || modelA || 'Model A',
            content: '',
          },
          {
            pane: 'B',
            modelId: modelB,
            modelLabel: modelBOpt?.label || modelB || 'Model B',
            content: '',
          },
        ]
      : [
          {
            pane: 'A',
            modelId: modelA,
            modelLabel: modelAOpt?.label || modelA || 'Model A',
            content: '',
          },
        ];

    const outputsTracker = [...initialOutputs];
    setCurrentOutputs(outputsTracker);

    const finalOutputs = compareMode
      ? await Promise.all([
          executeModelPane('A', modelA, outputsTracker),
          executeModelPane('B', modelB, outputsTracker),
        ])
      : [await executeModelPane('A', modelA, outputsTracker)];

    const runId =
      typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `run-${Date.now()}`;
    const runRecord: PromptExecutionRun = {
      id: runId,
      promptId: activePrompt?.id || 'draft',
      promptSlug: slug || activePrompt?.slug || 'untitled',
      promptVersion: activePrompt?.version || 1,
      compiledSystem,
      compiledUser,
      estimatedInputTokens: tokenStats.total,
      variables: { ...variables },
      temperature,
      maxTokens,
      outputs: finalOutputs,
      createdAt: new Date().toISOString(),
    };

    setCurrentRunId(runId);
    setRuns((prev) => [runRecord, ...prev]);
    await persistExecutionRun(runRecord);
  };

  const handleScoreOutput = async (pane: 'A' | 'B', score: number, notes?: string) => {
    setCurrentOutputs((prev) =>
      prev.map((o) =>
        o.pane === pane ? { ...o, humanScore: score, humanNotes: notes ?? o.humanNotes } : o
      )
    );
    if (!currentRunId) return;
    let updatedRun: PromptExecutionRun | null = null;
    setRuns((prev) =>
      prev.map((r) => {
        if (r.id !== currentRunId) return r;
        updatedRun = {
          ...r,
          outputs: r.outputs.map((o) =>
            o.pane === pane
              ? { ...o, humanScore: score, humanNotes: notes ?? o.humanNotes }
              : o
          ),
        };
        return updatedRun;
      })
    );
    if (updatedRun) await persistExecutionRun(updatedRun);
  };

  const handleRecomputeRules = () => {
    setCurrentOutputs((prev) =>
      prev.map((o) => ({ ...o, ruleChecks: evaluateOutputAgainstRules(o, evalRules) }))
    );
  };

  const handleGenerateCritique = async () => {
    const modelOpt = availableModels.find((m) => m.id === modelA);
    if (!modelOpt) {
      setCritiqueError('Connect an Ollama model or Cloud Proxy first.');
      return;
    }
    setCritiqueLoading(true);
    setCritiqueError(null);
    setCandidateSuggestion(null);

    const primaryOut = currentOutputs[0];
    const failedSummary = primaryOut?.ruleChecks
      ?.filter((c) => !c.passed)
      .map((c) => `${c.label}: ${c.detail}`)
      .join('; ');

    const critiquePrompt = `Analyze this prompt template and propose an unverified candidate revision in JSON with keys "rationale", "systemPrompt", and "userTemplate". Preserve {{variable}} placeholders.

Current System Prompt:
${systemPrompt}

Current User Template:
${userTemplate}

${primaryOut?.content ? `Observed Output Snippet:\n${primaryOut.content.slice(0, 1200)}` : ''}
${failedSummary ? `Failed Assertions:\n${failedSummary}` : ''}

Respond strictly with valid JSON.`;

    try {
      const endpoint =
        modelOpt.provider === 'ollama-local'
          ? 'http://127.0.0.1:11434/api/chat'
          : modelOpt.provider === 'ollama-api'
            ? '/api/v1/runtime/ollama/chat'
            : '/api/playground/chat';

      const payload =
        modelOpt.provider === 'cloud'
          ? {
              systemInstruction: 'Return strict JSON only with rationale, systemPrompt, userTemplate.',
              messages: [{ role: 'user', content: critiquePrompt }],
              temperature: 0.2,
              maxOutputTokens: 1500,
            }
          : {
              model: modelOpt.modelName,
              messages: [
                {
                  role: 'system',
                  content: 'Return strict JSON only with keys rationale, systemPrompt, userTemplate.',
                },
                { role: 'user', content: critiquePrompt },
              ],
              temperature: 0.2,
              stream: modelOpt.provider === 'ollama-api',
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(modelOpt.provider === 'ollama-local' ? {} : authHeaders()),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Critique failed (HTTP ${res.status})`);
      }

      let rawText = '';
      if (modelOpt.provider === 'ollama-local') {
        const data = (await res.json()) as { message?: { content?: string } };
        rawText = data.message?.content || '';
      } else {
        const reader = res.body?.getReader();
        if (!reader) throw new Error('Stream unavailable');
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
            const parsedEvt = JSON.parse(evt.slice(6)) as { delta?: string; error?: string };
            if (parsedEvt.error) throw new Error(parsedEvt.error);
            if (parsedEvt.delta) rawText += parsedEvt.delta;
          }
        }
      }

      const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const parsed = JSON.parse(fenced ? fenced[1].trim() : rawText.trim()) as {
        rationale?: string;
        systemPrompt?: string;
        userTemplate?: string;
      };
      if (!parsed.systemPrompt || !parsed.userTemplate) {
        throw new Error('Model response did not include candidate systemPrompt and userTemplate.');
      }
      setCandidateSuggestion({
        rationale: parsed.rationale || 'Candidate prompt draft generated.',
        systemPrompt: parsed.systemPrompt,
        userTemplate: parsed.userTemplate,
      });
    } catch (err) {
      setCritiqueError(
        err instanceof Error ? err.message : 'Unable to generate candidate revision.'
      );
    } finally {
      setCritiqueLoading(false);
    }
  };

  const handleExportJson = (allPrompts: boolean) => {
    const payload = allPrompts
      ? { exportedAt: new Date().toISOString(), prompts: library }
      : {
          exportedAt: new Date().toISOString(),
          prompt: {
            ...activePrompt,
            slug,
            category,
            description,
            systemPrompt,
            userTemplate,
            variables,
            temperature,
            maxTokens,
            topP,
            numCtx,
          },
        };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = allPrompts ? 'openforge-prompts-library.json' : `${slug || 'prompt'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (raw: string) => {
    setImportError(null);
    try {
      const parsed = JSON.parse(raw) as {
        prompts?: Partial<StudioPrompt>[];
        prompt?: Partial<StudioPrompt>;
      } & Partial<StudioPrompt>;

      const candidates: Partial<StudioPrompt>[] = Array.isArray(parsed.prompts)
        ? parsed.prompts
        : parsed.prompt
          ? [parsed.prompt]
          : [parsed];

      const imported: StudioPrompt[] = [];
      const now = new Date().toISOString();
      for (const item of candidates) {
        if (!item.systemPrompt && !item.userTemplate) continue;
        const id = `prm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const cleanSlug = String(item.slug || `imported-prompt-${library.length + imported.length + 1}`);
        const record: StudioPrompt = {
          id,
          slug: cleanSlug,
          category: String(item.category || 'General'),
          description: String(item.description || 'Imported prompt template'),
          version: Number(item.version || 1),
          systemPrompt: String(item.systemPrompt || ''),
          userTemplate: String(item.userTemplate || ''),
          variables:
            item.variables && typeof item.variables === 'object' ? item.variables : {},
          temperature: Number(item.temperature ?? 0.2),
          maxTokens: Number(item.maxTokens ?? 2048),
          topP: Number(item.topP ?? 0.9),
          numCtx: Number(item.numCtx ?? 8192),
          sharedToCommunity: false,
          versions: Array.isArray(item.versions) && item.versions.length > 0
            ? item.versions
            : [
                {
                  version: 1,
                  note: 'Imported template',
                  systemPrompt: String(item.systemPrompt || ''),
                  userTemplate: String(item.userTemplate || ''),
                  variables:
                    item.variables && typeof item.variables === 'object' ? item.variables : {},
                  temperature: Number(item.temperature ?? 0.2),
                  maxTokens: Number(item.maxTokens ?? 2048),
                  topP: Number(item.topP ?? 0.9),
                  numCtx: Number(item.numCtx ?? 8192),
                  createdAt: now,
                },
              ],
          updatedAt: now,
        };
        imported.push(record);
      }

      if (imported.length === 0) {
        throw new Error('No valid prompt fields (systemPrompt / userTemplate) found in JSON.');
      }

      setLibrary((prev) => [...imported, ...prev]);
      hydrateDraftFromPrompt(imported[0]);
      await Promise.all(imported.map((r) => persistStudioPrompt(r)));
      setImportJsonText('');
      setShowImportExport(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON format.');
    }
  };

  const handleShareCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePrompt) return;
    addDiscussion({
      id: `disc-${Date.now()}`,
      repo: shareRepo.trim() || 'openforge/prompt-library',
      title:
        shareTitle.trim() ||
        `Prompt Template: ${slug} (v${activePrompt.version}) — ${category}`,
      author: user?.handle || 'developer',
      type: 'Discussion',
      replies: 0,
      updatedAt: 'just now',
      status: 'open',
    });

    const updated: StudioPrompt = { ...activePrompt, sharedToCommunity: true };
    setLibrary((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    await persistStudioPrompt(updated);
    setShareFeedback('Published to Community Discussions.');
    setTimeout(() => {
      setShareFeedback(null);
      setShowShareModal(false);
    }, 1200);
  };

  const filteredLibrary = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return library.filter((p) => {
      const catOk = categoryFilter === 'All' || p.category === categoryFilter;
      const searchOk =
        !q ||
        p.slug.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [library, categoryFilter, searchQuery]);

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Studio Controls Bar */}
      <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLibraryRail((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Library ({library.length})</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCreateNewPrompt()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Prompt</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDuplicatePrompt()}
            disabled={!activePrompt}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-40"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate</span>
          </button>

          <button
            type="button"
            onClick={() => setShowImportExport(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import / Export</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShareTitle(`Prompt Template: ${slug} (v${activePrompt?.version ?? 1})`);
              setShowShareModal(true);
            }}
            disabled={!activePrompt}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-40"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{activePrompt?.sharedToCommunity ? 'Shared' : 'Share to Community'}</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs tabular-nums">
          {saveFeedback && (
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              {saveFeedback}
            </span>
          )}
          <span className="text-[#518994] dark:text-[#6698a0] font-mono">
            Est. Input: ~{tokenStats.total} tokens ({tokenStats.budgetPct}% of {numCtx})
          </span>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="relative flex flex-col xl:flex-row gap-4 items-stretch min-h-[680px]">
        {/* Far-Left Collapsible Prompt Library Drawer */}
        {showLibraryRail && (
          <aside className="xl:w-64 shrink-0 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] flex flex-col max-h-[760px]">
            <div className="p-3 border-b border-[#1f3b47] dark:border-[#233c44] space-y-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search prompts..."
                className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0b161d] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
              />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter prompt category"
                className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#78b8c3] dark:text-[#8cc0c7]"
              >
                <option value="All">All Categories</option>
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-[#172a30]">
              {loadingStudio ? (
                <div className="p-4 text-xs text-[#518994]">Loading templates...</div>
              ) : filteredLibrary.length === 0 ? (
                <div className="p-4 text-xs text-[#518994] text-center">No matching prompts.</div>
              ) : (
                filteredLibrary.map((item) => {
                  const isSelected = item.id === activePrompt?.id;
                  const confirming = confirmDeleteId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/25'
                          : 'hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => hydrateDraftFromPrompt(item)}
                          className="flex-1 text-left min-w-0"
                        >
                          <div className="text-xs font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                            {item.slug}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#518994] dark:text-[#6698a0] truncate">
                            {item.category} · v{item.version}
                            {item.sharedToCommunity ? ' · Community' : ''}
                          </div>
                        </button>

                        {confirming ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleDeletePrompt(item.id)}
                              className="px-1.5 py-0.5 text-[11px] bg-red-600 text-white rounded"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 text-[11px] text-[#518994]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            aria-label={`Delete ${item.slug}`}
                            className="p-1 text-[#477983] hover:text-red-600 dark:hover:text-red-400 shrink-0"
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

        {/* LEFT PANE: Prompt Editor, Variables, Parameters & Version History */}
        <section className="flex-1 min-w-0 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] flex flex-col">
          {/* Prompt Metadata & Version Commit Bar */}
          <div className="p-4 border-b border-[#1f3b47] dark:border-[#233c44] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  aria-label="Prompt slug"
                  className="px-2.5 py-1 text-sm font-mono font-semibold border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0b161d] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] w-56"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  aria-label="Prompt category"
                  className="px-2 py-1 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b] text-[#78b8c3] dark:text-[#8cc0c7]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <span className="text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                  v{activePrompt?.version ?? 1}
                </span>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-[#12232d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                {(
                  [
                    ['editor', 'Editor'],
                    ['preview', 'Compiled'],
                    ['versions', `Versions (${activePrompt?.versions?.length ?? 1})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLeftTab(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      leftTab === key
                        ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                        : 'text-[#63a0ab] dark:text-[#6698a0]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Prompt description or intended use case..."
                className="flex-1 px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b] text-[#78b8c3] dark:text-[#8cc0c7]"
              />
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  value={commitNote}
                  onChange={(e) => setCommitNote(e.target.value)}
                  placeholder="Version note..."
                  className="w-36 px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b] text-[#78b8c3] dark:text-[#8cc0c7]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveCommit()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#8ecdd7] dark:text-[#8fe3ee] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Commit v{(activePrompt?.version ?? 0) + 1}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Left Pane Body */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4">
            {leftTab === 'editor' && (
              <>
                {/* System Prompt Section */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#8ecdd7] dark:text-[#b4dce2]">
                      System Prompt
                    </span>
                    <span className="font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                      {systemPrompt.length} chars · ~{tokenStats.sysTok} tokens
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    placeholder="Define system role, formatting constraints, and safety boundaries..."
                    className="w-full px-3 py-2 text-xs font-mono leading-relaxed border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0b161d] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                {/* User Prompt Template Section */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#8ecdd7] dark:text-[#b4dce2]">
                      User Prompt Template (`{`{{variable}}`}`)
                    </span>
                    <span className="font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                      {userTemplate.length} chars · ~{tokenStats.usrTok} tokens (compiled)
                    </span>
                  </div>
                  <textarea
                    rows={6}
                    value={userTemplate}
                    onChange={(e) => setUserTemplate(e.target.value)}
                    placeholder="Write instructions using {{variable}} placeholders..."
                    className="w-full px-3 py-2 text-xs font-mono leading-relaxed border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0b161d] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee] focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                {/* Dynamic Prompt Variables */}
                <div className="pt-3 border-t border-[#1f3b47] dark:border-[#233c44] space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#8ecdd7] dark:text-[#b4dce2]">
                      Dynamic Variables ({detectedVariables.length})
                    </span>
                    {unresolvedVariables.length > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {unresolvedVariables.length} unfilled
                      </span>
                    )}
                  </div>
                  {detectedVariables.length === 0 ? (
                    <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                      Add <code className="font-mono">{`{{variable_name}}`}</code> inside System or User prompts to bind dynamic inputs.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {detectedVariables.map((varName) => (
                        <label key={varName} className="block space-y-1">
                          <span className="text-[11px] font-mono text-[#63a0ab] dark:text-[#6698a0]">
                            {`{{${varName}}}`}
                          </span>
                          <textarea
                            rows={2}
                            value={variables[varName] ?? ''}
                            onChange={(e) =>
                              setVariables((prev) => ({ ...prev, [varName]: e.target.value }))
                            }
                            placeholder={`Value for ${varName}...`}
                            className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {/* Temperature & Generation Settings */}
                <div className="pt-3 border-t border-[#1f3b47] dark:border-[#233c44] space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#8ecdd7] dark:text-[#b4dce2]">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Generation Parameters</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0] tabular-nums">
                        Temp ({temperature.toFixed(1)})
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={temperature}
                        onChange={(e) => setTemperature(Number(e.target.value))}
                        className="w-full"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0] tabular-nums">
                        Top P ({topP.toFixed(2)})
                      </span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={topP}
                        onChange={(e) => setTopP(Number(e.target.value))}
                        className="w-full"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0]">Max Tokens</span>
                      <input
                        type="number"
                        min={64}
                        max={32768}
                        step={64}
                        value={maxTokens}
                        onChange={(e) => setMaxTokens(Number(e.target.value))}
                        className="w-full px-2 py-1 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0]">Context (`num_ctx`)</span>
                      <select
                        value={numCtx}
                        onChange={(e) => setNumCtx(Number(e.target.value))}
                        className="w-full px-2 py-1 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                      >
                        <option value={4096}>4,096</option>
                        <option value={8192}>8,192</option>
                        <option value={16384}>16,384</option>
                        <option value={32768}>32,768</option>
                      </select>
                    </label>
                  </div>
                </div>
              </>
            )}

            {leftTab === 'preview' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                    Compiled System Prompt (~{tokenStats.sysTok} est. tokens)
                  </div>
                  <pre className="p-3.5 rounded-md border border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-xs font-mono whitespace-pre-wrap leading-relaxed">
                    {compiledSystem || 'No system prompt configured.'}
                  </pre>
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                    Compiled User Prompt (~{tokenStats.usrTok} est. tokens)
                  </div>
                  <pre className="p-3.5 rounded-md border border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-xs font-mono whitespace-pre-wrap leading-relaxed">
                    {compiledUser || 'Empty user prompt.'}
                  </pre>
                </div>
              </div>
            )}

            {leftTab === 'versions' && (
              <div className="space-y-3">
                {(activePrompt?.versions || []).map((snap) => (
                  <div
                    key={snap.version}
                    className="border border-[#1f3b47] dark:border-[#233c44] rounded-md p-3.5 space-y-2 bg-[#0b161d]/60 dark:bg-[#05080b]/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs">
                        <span className="font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                          v{snap.version}
                        </span>
                        <span className="mx-1.5 text-[#477983]">·</span>
                        <span className="text-[#78b8c3] dark:text-[#8cc0c7]">{snap.note}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreVersion(snap)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0f1d26] dark:hover:bg-[#0d1c22]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Restore</span>
                      </button>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                      Temp {snap.temperature} · Max {snap.maxTokens} · {new Date(snap.createdAt).toLocaleString()}
                    </div>
                    <pre className="p-2.5 rounded bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] text-[11px] font-mono whitespace-pre-wrap max-h-28 overflow-y-auto">
                      {snap.userTemplate}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: Live Model Testing, Comparison, Evaluation & History */}
        <section className="flex-1 min-w-0 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] flex flex-col">
          {/* Model Execution Toolbar */}
          <div className="p-4 border-b border-[#1f3b47] dark:border-[#233c44] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-[#12232d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                {(
                  [
                    ['output', 'Live Output'],
                    ['evaluate', 'Eval & Scoring'],
                    ['history', `Runs (${runs.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRightTab(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      rightTab === key
                        ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                        : 'text-[#63a0ab] dark:text-[#6698a0]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setCompareMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors ${
                    compareMode
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400 bg-blue-50/60 dark:bg-blue-950/20'
                      : 'border-[#1f3b47] dark:border-[#2b4850] text-[#78b8c3] dark:text-[#8cc0c7]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Compare Models</span>
                </button>

                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStopAll}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={availableModels.length === 0 || !compiledUser.trim()}
                    onClick={() => void handleRunTest()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{compareMode ? 'Compare Run' : 'Run Test'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Real Connected Model Selectors */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={modelA}
                disabled={availableModels.length === 0 || isRunning}
                onChange={(e) => setModelA(e.target.value)}
                aria-label="Primary test model"
                className="flex-1 min-w-[160px] px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
              >
                {availableModels.length === 0 ? (
                  <option value="">No live models connected</option>
                ) : (
                  availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {compareMode ? `A: ${m.label}` : m.label}
                    </option>
                  ))
                )}
              </select>

              {compareMode && (
                <select
                  value={modelB}
                  disabled={availableModels.length === 0 || isRunning}
                  onChange={(e) => setModelB(e.target.value)}
                  aria-label="Comparison model B"
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {availableModels.length === 0 ? (
                    <option value="">No live models connected</option>
                  ) : (
                    availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        B: {m.label}
                      </option>
                    ))
                  )}
                </select>
              )}

              <div className="flex items-center gap-1 p-0.5 bg-[#12232d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded">
                <button
                  type="button"
                  onClick={() => setOllamaSource('backend')}
                  className={`px-2 py-1 text-[11px] rounded ${
                    ollamaSource === 'backend'
                      ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee]'
                      : 'text-[#518994]'
                  }`}
                >
                  Backend
                </button>
                <button
                  type="button"
                  onClick={() => setOllamaSource('local')}
                  className={`px-2 py-1 text-[11px] rounded ${
                    ollamaSource === 'local'
                      ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee]'
                      : 'text-[#518994]'
                  }`}
                >
                  127.0.0.1
                </button>
              </div>

              <button
                type="button"
                onClick={() => void refreshModels()}
                aria-label="Refresh connected models"
                className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${ollamaStatus.loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {!ollamaStatus.loading && ollamaModels.length === 0 && (
              <div className="text-[11px] text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2 pt-1">
                <span>
                  {ollamaStatus.error || 'No Ollama models found.'}
                  {geminiAvailable ? ' Cloud Proxy active as fallback.' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/ollama')}
                  className="underline font-medium"
                >
                  Open Ollama Runtime
                </button>
              </div>
            )}
          </div>

          {/* Right Pane Body */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4">
            {rightTab === 'output' && (
              <>
                {currentOutputs.length === 0 ? (
                  <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center space-y-2 p-6">
                    <FileCode2 className="w-7 h-7 text-[#477983]" />
                    <div className="text-sm font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                      Ready to Execute Real Prompt Test
                    </div>
                    <p className="text-xs text-[#518994] dark:text-[#6698a0] max-w-md leading-relaxed">
                      Edit your system prompt, user template, and dynamic variables on the left, then click{' '}
                      <strong>Run Test</strong> or <strong>Compare Models</strong> to stream live outputs from connected models.
                    </p>
                  </div>
                ) : (
                  <div
                    className={`grid gap-4 ${
                      currentOutputs.length > 1 ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    {currentOutputs.map((out) => (
                      <div
                        key={out.pane}
                        className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] p-4 bg-[#0b161d]/40 dark:bg-[#05080b]/40 flex flex-col gap-3 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1f3b47] dark:border-[#233c44] text-xs">
                          <span className="font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                            {currentOutputs.length > 1 ? `${out.pane}: ` : ''}
                            {out.modelLabel}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            {out.content && (
                              <button
                                type="button"
                                onClick={() => void handleCopyText(`out-${out.pane}`, out.content)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#63a0ab] dark:text-[#8cc0c7]"
                              >
                                {copiedKey === `out-${out.pane}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedKey === `out-${out.pane}` ? 'Copied' : 'Copy'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {out.error ? (
                          <div className="flex items-start gap-2 p-3 rounded border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{out.error}</span>
                          </div>
                        ) : out.content ? (
                          <MarkdownMessage content={out.content} />
                        ) : activeControllers[out.pane] ? (
                          <div className="text-xs text-[#518994] flex items-center gap-2">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Streaming response...</span>
                          </div>
                        ) : out.cancelled ? (
                          <span className="text-xs text-amber-600 dark:text-amber-400">
                            Cancelled before first token.
                          </span>
                        ) : null}

                        {(out.latencyMs !== undefined ||
                          out.promptTokens !== undefined ||
                          out.ruleChecks) && (
                          <div className="pt-2 border-t border-[#1f3b47] dark:border-[#233c44] space-y-1.5 text-[11px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                              {out.latencyMs !== undefined && <span>Latency: {out.latencyMs} ms</span>}
                              {out.ttftMs !== undefined && <span>TTFT: {out.ttftMs} ms</span>}
                              {out.tokensPerSec !== null && out.tokensPerSec !== undefined && (
                                <span>{out.tokensPerSec} tok/s</span>
                              )}
                              {(out.promptTokens || out.completionTokens) ? (
                                <span>
                                  {out.promptTokens ?? 0} in · {out.completionTokens ?? 0} out
                                </span>
                              ) : null}
                            </div>
                            {out.ruleChecks && out.ruleChecks.length > 0 && (
                              <div className="text-[#78b8c3] dark:text-[#8cc0c7]">
                                Assertions:{' '}
                                {out.ruleChecks.filter((c) => c.passed).length}/
                                {out.ruleChecks.length} passed
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {rightTab === 'evaluate' && (
              <div className="space-y-5">
                {/* Deterministic Evaluation Assertions */}
                <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-md p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                      Objective Rule Assertions
                    </span>
                    <button
                      type="button"
                      onClick={handleRecomputeRules}
                      disabled={currentOutputs.length === 0}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40"
                    >
                      Re-check Outputs
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="inline-flex items-center gap-2 text-[#78b8c3] dark:text-[#8cc0c7]">
                      <input
                        type="checkbox"
                        checked={evalRules.requireJson}
                        onChange={(e) =>
                          setEvalRules((r) => ({ ...r, requireJson: e.target.checked }))
                        }
                      />
                      <span>Require valid JSON output</span>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0]">Max Latency (ms)</span>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={evalRules.maxLatencyMs}
                        onChange={(e) =>
                          setEvalRules((r) => ({ ...r, maxLatencyMs: Number(e.target.value) }))
                        }
                        className="w-full px-2 py-1 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0]">
                        Required Keywords (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={evalRules.requiredKeywords}
                        onChange={(e) =>
                          setEvalRules((r) => ({ ...r, requiredKeywords: e.target.value }))
                        }
                        placeholder="SELECT,FROM"
                        className="w-full px-2 py-1 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[#518994] dark:text-[#6698a0]">
                        Forbidden Strings (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={evalRules.forbiddenStrings}
                        onChange={(e) =>
                          setEvalRules((r) => ({ ...r, forbiddenStrings: e.target.value }))
                        }
                        className="w-full px-2 py-1 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                      />
                    </label>
                  </div>
                </div>

                {/* Per-Output Assertions + Human Rubric Scoring */}
                {currentOutputs.length === 0 ? (
                  <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                    Run a prompt test first to score outputs and check assertions.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {currentOutputs.map((out) => (
                      <div
                        key={out.pane}
                        className="border border-[#1f3b47] dark:border-[#233c44] rounded-md p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                            {out.pane}: {out.modelLabel}
                          </span>
                          <div className="flex items-center gap-1 text-xs">
                            <span className="text-[#518994] mr-1">Human Score:</span>
                            {[1, 2, 3, 4, 5].map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => void handleScoreOutput(out.pane, s)}
                                aria-label={`Rate ${out.pane} ${s} out of 5`}
                                className={`p-1 rounded ${
                                  (out.humanScore ?? 0) >= s
                                    ? 'text-amber-500'
                                    : 'text-slate-300 dark:text-[#78b8c3]'
                                }`}
                              >
                                <Star className="w-3.5 h-3.5 fill-current" />
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {(out.ruleChecks || []).map((chk) => (
                            <div
                              key={chk.label}
                              className="flex items-center justify-between text-xs gap-2"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                {chk.passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5 text-red-600" />
                                )}
                                <span>{chk.label}</span>
                              </span>
                              <span className="font-mono text-[#518994] dark:text-[#6698a0]">
                                {chk.detail}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Candidate Prompt Critique (Explicitly unverified until evaluated) */}
                <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                        Draft Candidate Revision (Unverified)
                      </div>
                      <p className="text-[11px] text-[#518994] dark:text-[#6698a0]">
                        AI-suggested prompt edits are hypotheses only — always verify with rule assertions and real output scoring before committing.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={critiqueLoading || availableModels.length === 0}
                      onClick={() => void handleGenerateCritique()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-40"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{critiqueLoading ? 'Drafting...' : 'Suggest Candidate'}</span>
                    </button>
                  </div>

                  {critiqueError && (
                    <div className="text-xs text-red-600 dark:text-red-400">{critiqueError}</div>
                  )}

                  {candidateSuggestion && (
                    <div className="space-y-2.5 pt-2 border-t border-[#1f3b47] dark:border-[#233c44] text-xs">
                      <div className="text-amber-700 dark:text-amber-300 font-medium">
                        Unverified Candidate — run a test after loading to measure whether assertions and scores improve.
                      </div>
                      <p className="text-[#63a0ab] dark:text-[#6698a0]">
                        {candidateSuggestion.rationale}
                      </p>
                      <pre className="p-2.5 rounded bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] font-mono whitespace-pre-wrap max-h-36 overflow-y-auto">
                        {candidateSuggestion.userTemplate}
                      </pre>
                      <button
                        type="button"
                        onClick={() => {
                          setSystemPrompt(candidateSuggestion.systemPrompt);
                          setUserTemplate(candidateSuggestion.userTemplate);
                          setLeftTab('editor');
                          setSaveFeedback('Candidate loaded — run test to verify before committing');
                        }}
                        className="px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                      >
                        Load Candidate into Editor
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {rightTab === 'history' && (
              <div className="space-y-3">
                {runs.length === 0 ? (
                  <div className="text-center py-10 text-xs text-[#518994] dark:text-[#6698a0]">
                    No execution runs logged yet.
                  </div>
                ) : (
                  runs.map((r) => (
                    <div
                      key={r.id}
                      className="border border-[#1f3b47] dark:border-[#233c44] rounded-md p-3.5 space-y-2 bg-[#0b161d]/60 dark:bg-[#05080b]/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                          {r.promptSlug} · v{r.promptVersion}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                          {new Date(r.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {r.outputs.map((o) => (
                          <div
                            key={o.pane}
                            className="p-2 rounded bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                              <span className="text-[#8ecdd7] dark:text-[#b4dce2]">
                                {o.pane}: {o.modelLabel}
                              </span>
                              <span className="tabular-nums text-[#518994] dark:text-[#6698a0]">
                                {o.latencyMs ?? 0} ms · {(o.promptTokens ?? 0) + (o.completionTokens ?? 0)} tokens
                                {o.humanScore ? ` · ${o.humanScore}/5` : ''}
                              </span>
                            </div>
                            <p className="text-[#63a0ab] dark:text-[#6698a0] line-clamp-2">
                              {o.error || o.content}
                            </p>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentOutputs(r.outputs);
                          setCurrentRunId(r.id);
                          setRightTab('output');
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Inspect Run Outputs</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Import / Export Modal */}
      {showImportExport && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Import &amp; Export Prompts
              </h3>
              <button
                type="button"
                onClick={() => setShowImportExport(false)}
                className="text-xs text-[#518994] hover:text-[#a4dce6] dark:hover:text-slate-100"
              >
                Close
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleExportJson(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Active Prompt (.json)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportJson(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Full Library (.json)</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  file.text().then((txt) => void handleImportJson(txt));
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Choose .json File</span>
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs text-[#518994] dark:text-[#6698a0]">
                Or paste Prompt JSON payload
              </label>
              <textarea
                rows={6}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder='{"slug": "my-prompt", "systemPrompt": "...", "userTemplate": "..."}'
                className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0b161d] dark:bg-[#05080b]"
              />
              {importError && <div className="text-xs text-red-600">{importError}</div>}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!importJsonText.trim()}
                  onClick={() => void handleImportJson(importJsonText)}
                  className="px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-40"
                >
                  Import JSON
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share to Community Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleShareCommunity}
            className="w-full max-w-md bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Share Prompt with Community
              </h3>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="text-xs text-[#518994]"
              >
                Close
              </button>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="text-[#518994] dark:text-[#6698a0]">Discussion Title</span>
              <input
                type="text"
                required
                value={shareTitle}
                onChange={(e) => setShareTitle(e.target.value)}
                className="w-full px-3 py-2 border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-[#518994] dark:text-[#6698a0]">Target Repository / Collection</span>
              <input
                type="text"
                required
                value={shareRepo}
                onChange={(e) => setShareRepo(e.target.value)}
                className="w-full px-3 py-2 font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
              />
            </label>
            {shareFeedback && (
              <div className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                {shareFeedback}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => navigate('/community')}
                className="px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
              >
                View Community
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                Publish Prompt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
