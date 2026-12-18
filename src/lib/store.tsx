import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import {
  ApiKeyRecord,
  CommunityDiscussion,
  DatasetItem,
  DeploymentEndpoint,
  FineTuneJob,
  HubModel,
  INITIAL_API_KEYS,
  INITIAL_DATASETS,
  INITIAL_DEPLOYMENTS,
  INITIAL_DISCUSSIONS,
  INITIAL_JOBS,
  INITIAL_LOCAL_RUNTIME,
  INITIAL_MODELS,
  INITIAL_PROMPTS,
  LocalRuntimeModel,
  PromptTemplate,
} from '../data/platformData';
import {
  fetchHubModels,
  fetchStorageQuota,
  HubStorageQuota,
  toggleRepoBookmark,
  toggleRepoStar,
} from './hubClient';
import {
  DatasetRepositoryRecord,
  fetchStudioDatasets,
  fetchStudioJobs,
  fetchWorkerStatus,
  FineTuneJobRecord,
  WorkerProbeResult,
} from './studioClient';
import {
  DeploymentAnalyticsBreakdown,
  DeploymentAnalyticsSummary,
  EligibleModelCandidate,
  fetchDeploymentAnalytics,
  fetchDeploymentLogs,
  fetchDeployments,
  fetchEligibleModels,
  fetchManagedApiKeys,
  fetchQuotas,
  fetchServingRuntimeStatus,
  InferenceRequestLogView,
  ManagedApiKeyView,
  PublicDeploymentView,
  ServingRuntimeStatus,
  TenantQuotaView,
} from './deploymentsClient';

export interface UserProfile {
  name: string;
  handle: string;
  email: string;
  role: string;
  organization: string;
  bio: string;
  defaultRuntime: 'server' | 'ollama';
  avatarUrl: string;
}

const DEFAULT_USER: UserProfile = {
  name: 'Aria Chen',
  handle: 'achen_infra',
  email: 'aria@openforge.dev',
  role: 'Principal AI Architect',
  organization: 'openforge-core',
  bio: 'Building low-latency inference routers, GGUF quantization pipelines, and multi-tenant GPU schedulers.',
  defaultRuntime: 'server',
  avatarUrl: `${import.meta.env.BASE_URL}src/assets/images/avatar_engineer_1797577669716.jpg`,
};

interface PlatformContextValue {
  darkMode: boolean;
  toggleTheme: () => void;
  user: UserProfile | null;
  signIn: (email: string, name?: string) => void;
  signOut: () => void;
  updateProfile: (patch: Partial<UserProfile>) => void;
  models: HubModel[];
  hubLoading: boolean;
  storageQuota: HubStorageQuota | null;
  refreshHub: () => Promise<void>;
  addModel: (model: HubModel) => void;
  upsertModel: (model: HubModel) => void;
  starredIds: string[];
  toggleStar: (id: string) => void;
  bookmarkedIds: string[];
  toggleBookmark: (id: string) => void;
  localRuntime: LocalRuntimeModel[];
  toggleLocalLoad: (name: string) => void;
  prompts: PromptTemplate[];
  savePrompt: (updated: PromptTemplate) => void;
  createPrompt: (created: PromptTemplate) => void;
  datasets: DatasetItem[];
  addDataset: (ds: DatasetItem) => void;
  jobs: FineTuneJob[];
  launchJob: (job: FineTuneJob) => void;
  studioDatasets: DatasetRepositoryRecord[];
  studioJobs: FineTuneJobRecord[];
  workerStatus: WorkerProbeResult | null;
  refreshStudio: () => Promise<void>;
  managedDeployments: PublicDeploymentView[];
  eligibleModels: EligibleModelCandidate[];
  managedApiKeys: ManagedApiKeyView[];
  tenantQuota: TenantQuotaView | null;
  deploymentAnalytics: {
    summary: DeploymentAnalyticsSummary;
    perDeployment: DeploymentAnalyticsBreakdown[];
  } | null;
  deploymentLogs: InferenceRequestLogView[];
  servingRuntime: ServingRuntimeStatus | null;
  refreshDeployments: () => Promise<void>;
  deployments: DeploymentEndpoint[];
  addDeployment: (dep: DeploymentEndpoint) => void;
  toggleDeploymentState: (id: string) => void;
  apiKeys: ApiKeyRecord[];
  addApiKey: (key: ApiKeyRecord) => void;
  revokeApiKey: (id: string) => void;
  discussions: CommunityDiscussion[];
  addDiscussion: (disc: CommunityDiscussion) => void;
  activePlaygroundModel: HubModel | null;
  setActivePlaygroundModel: (model: HubModel | null) => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('openforge_hud_theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('openforge_hud_theme', darkMode ? 'dark' : 'slate');
    } catch {
      // ignore
    }
  }, [darkMode]);

  const [user, setUser] = useState<UserProfile | null>(() =>
    loadStored<UserProfile | null>('openforge_user', DEFAULT_USER)
  );
  const [models, setModels] = useState<HubModel[]>(INITIAL_MODELS);
  const [hubLoading, setHubLoading] = useState<boolean>(false);
  const [storageQuota, setStorageQuota] = useState<HubStorageQuota | null>(null);
  const [starredIds, setStarredIds] = useState<string[]>(() =>
    loadStored<string[]>('openforge_stars', ['openforge/qwen2.5-coder-32b'])
  );
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    loadStored<string[]>('openforge_bookmarks', ['openforge/qwen2.5-coder-32b'])
  );
  const [localRuntime, setLocalRuntime] = useState<LocalRuntimeModel[]>(INITIAL_LOCAL_RUNTIME);
  const [prompts, setPrompts] = useState<PromptTemplate[]>(() =>
    loadStored<PromptTemplate[]>('openforge_prompts', INITIAL_PROMPTS)
  );
  const [datasets, setDatasets] = useState<DatasetItem[]>(() =>
    loadStored<DatasetItem[]>('openforge_datasets', INITIAL_DATASETS)
  );
  const [jobs, setJobs] = useState<FineTuneJob[]>(INITIAL_JOBS);
  const [studioDatasets, setStudioDatasets] = useState<DatasetRepositoryRecord[]>([]);
  const [studioJobs, setStudioJobs] = useState<FineTuneJobRecord[]>([]);
  const [workerStatus, setWorkerStatus] = useState<WorkerProbeResult | null>(null);
  const [managedDeployments, setManagedDeployments] = useState<PublicDeploymentView[]>([]);
  const [eligibleModels, setEligibleModels] = useState<EligibleModelCandidate[]>([]);
  const [managedApiKeys, setManagedApiKeys] = useState<ManagedApiKeyView[]>([]);
  const [tenantQuota, setTenantQuota] = useState<TenantQuotaView | null>(null);
  const [deploymentAnalytics, setDeploymentAnalytics] = useState<{
    summary: DeploymentAnalyticsSummary;
    perDeployment: DeploymentAnalyticsBreakdown[];
  } | null>(null);
  const [deploymentLogs, setDeploymentLogs] = useState<InferenceRequestLogView[]>([]);
  const [servingRuntime, setServingRuntime] = useState<ServingRuntimeStatus | null>(null);
  const [deployments, setDeployments] = useState<DeploymentEndpoint[]>(INITIAL_DEPLOYMENTS);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>(INITIAL_API_KEYS);
  const [discussions, setDiscussions] = useState<CommunityDiscussion[]>(INITIAL_DISCUSSIONS);
  const [activePlaygroundModel, setActivePlaygroundModel] = useState<HubModel | null>(
    INITIAL_MODELS[0]
  );

  const persist = (key: string, value: unknown) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore
    }
  };

  const refreshHub = useCallback(async () => {
    setHubLoading(true);
    try {
      const actor = user ? { handle: user.handle, role: user.role } : null;
      const [modelsRes, quotaRes] = await Promise.all([
        fetchHubModels(undefined, actor),
        fetchStorageQuota(actor),
      ]);
      const items = modelsRes.items as HubModel[];
      if (Array.isArray(items) && items.length > 0) {
        setModels(items);
        if (user) {
          const stars = items
            .filter((m) => Array.isArray(m.starredBy) && m.starredBy.includes(user.handle))
            .map((m) => m.id);
          const marks = items
            .filter((m) => Array.isArray(m.bookmarkedBy) && m.bookmarkedBy.includes(user.handle))
            .map((m) => m.id);
          setStarredIds(stars);
          setBookmarkedIds(marks);
          persist('openforge_stars', stars);
          persist('openforge_bookmarks', marks);
        }
      }
      setStorageQuota(quotaRes);
    } catch {
      // Keep fallback state if server temporarily unavailable
    } finally {
      setHubLoading(false);
    }
  }, [user]);

  const refreshStudio = useCallback(async () => {
    try {
      const actor = user ? { handle: user.handle, role: user.role } : null;
      const [dsRes, jobsRes, workerRes] = await Promise.all([
        fetchStudioDatasets(undefined, actor),
        fetchStudioJobs(actor),
        fetchWorkerStatus(actor),
      ]);
      setStudioDatasets(dsRes.items);
      setStudioJobs(jobsRes.items);
      setWorkerStatus(workerRes);

      if (dsRes.items.length > 0) {
        const mappedDatasets: DatasetItem[] = dsRes.items.map((ds) => {
          const cur = ds.versions.find((v) => v.tag === ds.currentVersion) ?? ds.versions[0];
          return {
            id: ds.id,
            namespace: ds.namespace,
            slug: ds.slug,
            format: ds.format === 'Parquet' ? 'Parquet' : 'JSONL',
            rows: cur?.rowCount ?? 0,
            sizeMb: Number((((cur?.totalSizeBytes ?? 0) / (1024 * 1024))).toFixed(2)),
            avgTokens: cur?.avgTokens ?? 0,
            license: ds.license,
            status: cur?.validationStatus === 'passed' ? 'ready' : 'validating',
            sampleRows: [],
          };
        });
        setDatasets(mappedDatasets);
      }

      const mappedJobs: FineTuneJob[] = jobsRes.items.map((j) => ({
        id: j.id,
        name: j.config.jobName,
        baseModel: j.config.baseModel,
        dataset: `${j.config.datasetId}@${j.config.datasetVersion}`,
        method: j.config.method,
        rank: j.config.loraRank,
        learningRate: String(j.config.learningRate),
        epochs: j.config.epochs,
        progressPct: j.progressPct,
        currentLoss: j.metrics.length > 0 ? j.metrics[j.metrics.length - 1].trainLoss : 0,
        status: j.status === 'running' ? 'training' : j.status === 'completed' ? 'completed' : 'queued',
        gpuNode: j.workerTarget,
        lossCurve: j.metrics.map((m) => m.trainLoss),
      }));
      setJobs(mappedJobs);
    } catch {
      // Keep safe state if backend is unreachable
    }
  }, [user]);

  const refreshDeployments = useCallback(async () => {
    try {
      const actor = user ? { handle: user.handle, role: user.role } : null;
      const [depRes, eligRes, runtimeRes] = await Promise.all([
        fetchDeployments(actor),
        fetchEligibleModels(actor),
        fetchServingRuntimeStatus(),
      ]);
      setManagedDeployments(depRes.items);
      setEligibleModels(eligRes.items);
      setServingRuntime(runtimeRes);

      if (depRes.items.length > 0) {
        setDeployments(
          depRes.items.map((d) => ({
            id: d.id,
            slug: d.slug,
            modelTag: d.modelId,
            engine: d.engine === 'vllm' ? 'vLLM' : 'Ollama',
            gpuProfile: d.containerIsolation.resourceLimits.gpuProfile,
            replicas: `rev-${d.activeRevision}`,
            p95TtftMs: d.metrics.p95LatencyMs ?? 0,
            tokensPerSec: d.metrics.avgTokensPerSec ?? 0,
            status: d.status === 'healthy' ? 'healthy' : 'scaling',
          }))
        );
      }

      if (actor) {
        const [keysRes, quotaRes, analyticsRes, logsRes] = await Promise.all([
          fetchManagedApiKeys(actor),
          fetchQuotas(actor),
          fetchDeploymentAnalytics(undefined, actor),
          fetchDeploymentLogs({ limit: 80 }, actor),
        ]);
        setManagedApiKeys(keysRes.items);
        setTenantQuota(quotaRes);
        setDeploymentAnalytics(analyticsRes);
        setDeploymentLogs(logsRes.items);
      }
    } catch {
      // Keep fallback state if backend unreachable
    }
  }, [user]);

  useEffect(() => {
    void refreshHub();
    void refreshStudio();
    void refreshDeployments();
  }, [refreshHub, refreshStudio, refreshDeployments]);

  const signIn = (email: string, name?: string) => {
    const cleanEmail = email.trim() || DEFAULT_USER.email;
    const handle = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_') || 'developer';
    const nextUser: UserProfile = {
      ...DEFAULT_USER,
      email: cleanEmail,
      name: name?.trim() || DEFAULT_USER.name,
      handle,
    };
    setUser(nextUser);
    persist('openforge_user', nextUser);
  };

  const signOut = () => {
    setUser(null);
    persist('openforge_user', null);
  };

  const updateProfile = (patch: Partial<UserProfile>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...patch };
      persist('openforge_user', updated);
      return updated;
    });
  };

  const upsertModel = (model: HubModel) => {
    setModels((prev) => [model, ...prev.filter((m) => m.id !== model.id)]);
  };

  const addModel = (model: HubModel) => {
    upsertModel(model);
  };

  const toggleStar = (id: string) => {
    const already = starredIds.includes(id);
    const nextStars = already ? starredIds.filter((s) => s !== id) : [...starredIds, id];
    setStarredIds(nextStars);
    persist('openforge_stars', nextStars);
    setModels((prev) =>
      prev.map((m) => (m.id === id ? { ...m, stars: Math.max(0, m.stars + (already ? -1 : 1)) } : m))
    );

    const [namespace, slug] = id.split('/');
    if (namespace && slug && user) {
      void toggleRepoStar(namespace, slug, { handle: user.handle, role: user.role })
        .then((res) => {
          upsertModel(res.repository as HubModel);
        })
        .catch(() => {
          // keep optimistic
        });
    }
  };

  const toggleBookmark = (id: string) => {
    const already = bookmarkedIds.includes(id);
    const nextMarks = already ? bookmarkedIds.filter((s) => s !== id) : [...bookmarkedIds, id];
    setBookmarkedIds(nextMarks);
    persist('openforge_bookmarks', nextMarks);

    const [namespace, slug] = id.split('/');
    if (namespace && slug && user) {
      void toggleRepoBookmark(namespace, slug, { handle: user.handle, role: user.role })
        .then((res) => {
          upsertModel(res.repository as HubModel);
        })
        .catch(() => {
          // keep optimistic
        });
    }
  };

  const toggleLocalLoad = (name: string) => {
    setLocalRuntime((prev) =>
      prev.map((m) =>
        m.name === name
          ? {
              ...m,
              status: m.status === 'loaded' ? 'idle' : 'loaded',
              vramUsedGb: m.status === 'loaded' ? 0 : Number((m.sizeGb * 1.2).toFixed(1)),
            }
          : m
      )
    );
  };

  const savePrompt = (updated: PromptTemplate) => {
    setPrompts((prev) => {
      const next = prev.map((p) => (p.id === updated.id ? updated : p));
      persist('openforge_prompts', next);
      return next;
    });
  };

  const createPrompt = (created: PromptTemplate) => {
    setPrompts((prev) => {
      const next = [created, ...prev];
      persist('openforge_prompts', next);
      return next;
    });
  };

  const addDataset = (ds: DatasetItem) => {
    setDatasets((prev) => {
      const next = [ds, ...prev];
      persist('openforge_datasets', next);
      return next;
    });
  };

  const launchJob = (job: FineTuneJob) => setJobs((prev) => [job, ...prev]);

  const addDeployment = (dep: DeploymentEndpoint) =>
    setDeployments((prev) => [dep, ...prev]);

  const toggleDeploymentState = (id: string) => {
    setDeployments((prev) =>
      prev.map((d) =>
        d.id === id
          ? { ...d, status: d.status === 'healthy' ? 'scaling' : 'healthy' }
          : d
      )
    );
  };

  const addApiKey = (key: ApiKeyRecord) => setApiKeys((prev) => [key, ...prev]);
  const revokeApiKey = (id: string) =>
    setApiKeys((prev) => prev.filter((k) => k.id !== id));
  const addDiscussion = (disc: CommunityDiscussion) =>
    setDiscussions((prev) => [disc, ...prev]);

  return (
    <PlatformContext.Provider
      value={{
        darkMode,
        toggleTheme: () => setDarkMode((d) => !d),
        user,
        signIn,
        signOut,
        updateProfile,
        models,
        hubLoading,
        storageQuota,
        refreshHub,
        addModel,
        upsertModel,
        starredIds,
        toggleStar,
        bookmarkedIds,
        toggleBookmark,
        localRuntime,
        toggleLocalLoad,
        prompts,
        savePrompt,
        createPrompt,
        datasets,
        addDataset,
        jobs,
        launchJob,
        studioDatasets,
        studioJobs,
        workerStatus,
        refreshStudio,
        managedDeployments,
        eligibleModels,
        managedApiKeys,
        tenantQuota,
        deploymentAnalytics,
        deploymentLogs,
        servingRuntime,
        refreshDeployments,
        deployments,
        addDeployment,
        toggleDeploymentState,
        apiKeys,
        addApiKey,
        revokeApiKey,
        discussions,
        addDiscussion,
        activePlaygroundModel,
        setActivePlaygroundModel,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('usePlatform must be used within PlatformProvider');
  return ctx;
}
