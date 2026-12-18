import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Gauge,
  KeyRound,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { HubActorIdentity } from '../lib/hubClient';
import {
  activateDeploymentVersion,
  createDeployment,
  createDeploymentVersion,
  createManagedApiKey,
  deleteDeployment,
  DeploymentAnalyticsBreakdown,
  DeploymentAnalyticsSummary,
  EligibleModelCandidate,
  InferenceRequestLogView,
  ManagedApiKeyView,
  PublicDeploymentView,
  revokeManagedApiKey,
  ServingEngine,
  ServingRuntimeStatus,
  TenantQuotaView,
  updateDeploymentSettings,
  updateQuotas,
} from '../lib/deploymentsClient';
import { CodeBlock } from './CodeBlock';

interface DeploymentsApiViewProps {
  deployments: PublicDeploymentView[];
  eligibleModels: EligibleModelCandidate[];
  apiKeys: ManagedApiKeyView[];
  tenantQuota: TenantQuotaView | null;
  analytics: {
    summary: DeploymentAnalyticsSummary;
    perDeployment: DeploymentAnalyticsBreakdown[];
  } | null;
  logs: InferenceRequestLogView[];
  servingRuntime: ServingRuntimeStatus | null;
  actor: HubActorIdentity | null;
  onRefresh: () => Promise<void>;
}

const API_SCOPES = [
  'inference:invoke',
  'deployments:read',
  'deployments:write',
  'analytics:read',
] as const;

export function DeploymentsApiView({
  deployments,
  eligibleModels,
  apiKeys,
  tenantQuota,
  analytics,
  logs,
  servingRuntime,
  actor,
  onRefresh,
}: DeploymentsApiViewProps) {
  const [subTab, setSubTab] = useState<'deployments' | 'keys-quotas' | 'analytics' | 'docs-tester'>(
    'deployments'
  );
  const [selectedSlug, setSelectedSlug] = useState<string>(deployments[0]?.slug ?? '');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Deploy new model form
  const [showDeployForm, setShowDeployForm] = useState(false);
  const validEligibleModels = useMemo(
    () => eligibleModels.filter((m) => m.eligible),
    [eligibleModels]
  );
  const [depSlug, setDepSlug] = useState('');
  const [depModelId, setDepModelId] = useState(validEligibleModels[0]?.id ?? '');
  const [depVersion, setDepVersion] = useState(validEligibleModels[0]?.modelVersion ?? 'v1.0.0');
  const [depEngine, setDepEngine] = useState<ServingEngine>('ollama');
  const [depVisibility, setDepVisibility] = useState<'public' | 'private'>('public');
  const [depRpm, setDepRpm] = useState(120);
  const [depDailyTokens, setDepDailyTokens] = useState(500000);
  const [depCpu, setDepCpu] = useState(4);
  const [depMemGb, setDepMemGb] = useState(16);
  const [depMaxConc, setDepMaxConc] = useState(8);
  const [depMaxOutTok, setDepMaxOutTok] = useState(2048);

  // New revision form
  const [showRevForm, setShowRevForm] = useState(false);
  const [revTag, setRevTag] = useState('v1.1.0');
  const [revEngine, setRevEngine] = useState<ServingEngine>('ollama');
  const [revNotes, setRevNotes] = useState('');

  // API keys state
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyRpm, setNewKeyRpm] = useState(120);
  const [newKeyScopes, setNewKeyScopes] = useState<string[]>([
    'inference:invoke',
    'deployments:read',
    'analytics:read',
  ]);
  const [newKeyExpiryDays, setNewKeyExpiryDays] = useState<string>('90');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Quotas form
  const [qDailyReqs, setQDailyReqs] = useState(tenantQuota?.quota.dailyRequestLimit ?? 2000);
  const [qDailyTokens, setQDailyTokens] = useState(tenantQuota?.quota.dailyTokenLimit ?? 500000);
  const [qMonthlyTokens, setQMonthlyTokens] = useState(
    tenantQuota?.quota.monthlyTokenLimit ?? 10000000
  );
  const [qMaxConc, setQMaxConc] = useState(tenantQuota?.quota.maxConcurrentRequests ?? 8);

  // Logs filter
  const [logSlugFilter, setLogSlugFilter] = useState<string>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | '2xx' | '4xx' | '5xx'>('all');

  // Docs & Live Tester
  const [sdkLang, setSdkLang] = useState<'python_openai' | 'python_requests' | 'js_fetch' | 'curl'>(
    'python_openai'
  );
  const [testApiKey, setTestApiKey] = useState('');
  const [testPrompt, setTestPrompt] = useState(
    'Write a concise health check endpoint in FastAPI returning service uptime.'
  );
  const [testStream, setTestStream] = useState(true);
  const [testTemp, setTestTemp] = useState(0.2);
  const [testMaxTokens, setTestMaxTokens] = useState(256);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    status: number;
    headers: string;
    body: string;
    elapsedMs: number;
  } | null>(null);

  useEffect(() => {
    if (deployments.length > 0 && !deployments.some((d) => d.slug === selectedSlug)) {
      setSelectedSlug(deployments[0].slug);
    }
  }, [deployments, selectedSlug]);

  useEffect(() => {
    if (validEligibleModels.length > 0 && !depModelId) {
      setDepModelId(validEligibleModels[0].id);
      setDepVersion(validEligibleModels[0].modelVersion);
      setDepEngine(validEligibleModels[0].recommendedEngine);
    }
  }, [validEligibleModels, depModelId]);

  useEffect(() => {
    if (tenantQuota) {
      setQDailyReqs(tenantQuota.quota.dailyRequestLimit);
      setQDailyTokens(tenantQuota.quota.dailyTokenLimit);
      setQMonthlyTokens(tenantQuota.quota.monthlyTokenLimit);
      setQMaxConc(tenantQuota.quota.maxConcurrentRequests);
    }
  }, [tenantQuota]);

  const activeDeployment = useMemo(
    () => deployments.find((d) => d.slug === selectedSlug) ?? deployments[0] ?? null,
    [deployments, selectedSlug]
  );

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://api.openforge.dev';
  const activeEndpointUrl = `${origin}${activeDeployment?.endpointPath ?? '/v1/deployments/prod-coder-7b-ollama/chat/completions'}`;

  const sdkSnippets = useMemo(() => {
    const slug = activeDeployment?.slug ?? 'prod-coder-7b-ollama';
    const keyHint = createdSecret || 'of_live_your_scoped_token';
    return {
      python_openai: `from openai import OpenAI

client = OpenAI(
    base_url="${origin}/v1",
    api_key="${keyHint}",
)

stream = client.chat.completions.create(
    model="${slug}",
    messages=[{"role": "user", "content": "Write a parameterized PostgreSQL query."}],
    temperature=0.2,
    max_tokens=512,
    stream=True,
)
for chunk in stream:
    delta = chunk.choices[0].delta.content or ""
    print(delta, end="", flush=True)`,
      python_requests: `import json, requests

url = "${activeEndpointUrl}"
headers = {
    "Authorization": f"Bearer ${keyHint}",
    "Content-Type": "application/json",
}
payload = {
    "messages": [{"role": "user", "content": "Summarize LoRA adapter config."}],
    "temperature": 0.2,
    "max_tokens": 512,
    "stream": True,
}

with requests.post(url, headers=headers, json=payload, stream=True, timeout=60) as r:
    print("RateLimit-Remaining:", r.headers.get("X-RateLimit-Remaining"))
    r.raise_for_status()
    for line in r.iter_lines(decode_unicode=True):
        if line and line.startswith("data: ") and line != "data: [DONE]":
            chunk = json.loads(line[6:])
            print(chunk["choices"][0]["delta"].get("content", ""), end="")`,
      js_fetch: `const response = await fetch("${activeEndpointUrl}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${keyHint}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    messages: [{ role: "user", content: "Summarize LoRA adapter config." }],
    temperature: 0.2,
    max_tokens: 512,
    stream: true,
  }),
});

if (!response.ok) {
  const err = await response.json();
  throw new Error(\`HTTP \${response.status}: \${err.error?.message}\`);
}

const reader = response.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  console.log(decoder.decode(value, { stream: true }));
}`,
      curl: `curl -N "${activeEndpointUrl}" \\
  -H "Authorization: Bearer ${keyHint}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "messages": [{"role": "user", "content": "Generate a FastAPI health router."}],
    "temperature": 0.2,
    "max_tokens": 256,
    "stream": true
  }'`,
    };
  }, [activeDeployment, activeEndpointUrl, createdSecret, origin]);

  const filteredLogs = useMemo(
    () =>
      logs.filter((l) => {
        if (logSlugFilter !== 'all' && l.deploymentSlug !== logSlugFilter) return false;
        if (logStatusFilter === '2xx' && (l.statusCode < 200 || l.statusCode >= 300)) return false;
        if (logStatusFilter === '4xx' && (l.statusCode < 400 || l.statusCode >= 500)) return false;
        if (logStatusFilter === '5xx' && l.statusCode < 500) return false;
        return true;
      }),
    [logs, logSlugFilter, logStatusFilter]
  );

  const handleCreateDeployment = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSlug = depSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    if (!cleanSlug || !depModelId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createDeployment(
        {
          slug: cleanSlug,
          modelId: depModelId,
          modelVersion: depVersion,
          engine: depEngine,
          visibility: depVisibility,
          rateLimitRpm: depRpm,
          dailyTokenQuota: depDailyTokens,
          resourceLimits: {
            cpuCores: depCpu,
            memoryGb: depMemGb,
            maxConcurrency: depMaxConc,
            maxOutputTokens: depMaxOutTok,
          },
          releaseNotes: `Deployed ${depModelId}@${depVersion} on isolated ${depEngine} container.`,
        },
        actor
      );
      setSelectedSlug(res.deployment.slug);
      setDepSlug('');
      setShowDeployForm(false);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Provisioned isolated endpoint ${res.deployment.endpointPath} (rev-${res.deployment.activeRevision}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to provision deployment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRevision = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDeployment || !revTag.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createDeploymentVersion(
        activeDeployment.slug,
        {
          modelVersion: revTag.trim(),
          engine: revEngine,
          releaseNotes: revNotes.trim() || `Updated model version to ${revTag.trim()}`,
        },
        actor
      );
      setShowRevForm(false);
      setRevNotes('');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Deployed revision ${res.deployment.activeRevision} (${revTag.trim()}) for ${activeDeployment.slug}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to publish deployment revision.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleActivateRevision = async (revision: number) => {
    if (!activeDeployment) return;
    setBusy(true);
    setFeedback(null);
    try {
      await activateDeploymentVersion(activeDeployment.slug, revision, actor);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Switched ${activeDeployment.slug} traffic to revision rev-${revision}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to switch revision.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async (dep: PublicDeploymentView) => {
    setBusy(true);
    setFeedback(null);
    try {
      const nextStatus = dep.status === 'paused' ? 'healthy' : 'paused';
      await updateDeploymentSettings(dep.slug, { status: nextStatus }, actor);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Deployment ${dep.slug} status updated to ${nextStatus}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update deployment status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDeployment = async (slug: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await deleteDeployment(slug, actor);
      await onRefresh();
      setFeedback({ type: 'ok', text: `Removed deployment ${slug}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove deployment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleIssueKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createManagedApiKey(
        {
          name: newKeyName.trim(),
          scopes: newKeyScopes.length > 0 ? newKeyScopes : ['inference:invoke'],
          rateLimitRpm: newKeyRpm,
          expiresInDays: newKeyExpiryDays ? Number(newKeyExpiryDays) : null,
        },
        actor
      );
      setCreatedSecret(res.plaintextKey);
      setTestApiKey(res.plaintextKey);
      setNewKeyName('');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Issued scoped API key "${res.apiKey.name}" (stored as SHA-256 hash).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to issue API key.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await revokeManagedApiKey(id, actor);
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Revoked API key immediately.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to revoke API key.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuotas = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await updateQuotas(
        {
          dailyRequestLimit: qDailyReqs,
          dailyTokenLimit: qDailyTokens,
          monthlyTokenLimit: qMonthlyTokens,
          maxConcurrentRequests: qMaxConc,
        },
        actor
      );
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Updated workspace usage quotas and concurrency caps.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save quotas.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRunLiveTest = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDeployment) return;
    setTesting(true);
    setTestResult(null);
    const started = performance.now();
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (testApiKey.trim()) headers['Authorization'] = `Bearer ${testApiKey.trim()}`;

      const res = await fetch(activeDeployment.endpointPath, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messages: [{ role: 'user', content: testPrompt }],
          temperature: testTemp,
          max_tokens: testMaxTokens,
          stream: testStream,
        }),
      });

      const headerLines = [
        `X-RateLimit-Limit: ${res.headers.get('X-RateLimit-Limit') ?? '-'}`,
        `X-RateLimit-Remaining: ${res.headers.get('X-RateLimit-Remaining') ?? '-'}`,
        `Retry-After: ${res.headers.get('Retry-After') ?? '-'}`,
        `Content-Type: ${res.headers.get('Content-Type') ?? '-'}`,
      ].join('\n');

      let bodyText = '';
      if (testStream && res.ok && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bodyText += decoder.decode(value, { stream: true });
        }
      } else {
        bodyText = await res.text();
      }

      setTestResult({
        status: res.status,
        headers: headerLines,
        body: bodyText,
        elapsedMs: Math.round(performance.now() - started),
      });
      await onRefresh();
    } catch (err) {
      setTestResult({
        status: 0,
        headers: '',
        body: err instanceof Error ? err.message : 'Request failed',
        elapsedMs: Math.round(performance.now() - started),
      });
    } finally {
      setTesting(false);
    }
  };

  const summary = analytics?.summary;

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Active Endpoints',
            value: String(deployments.filter((d) => d.status === 'healthy').length),
            sub: `${deployments.length} total · isolated containers`,
          },
          {
            label: 'Authenticated Requests',
            value: String(summary?.totalRequests ?? 0),
            sub: `${summary?.successRequests ?? 0} ok · ${summary?.rateLimitedRequests ?? 0} rate-limited`,
          },
          {
            label: 'Tracked Tokens',
            value: (summary?.totalTokens ?? 0).toLocaleString(),
            sub: `${(summary?.promptTokens ?? 0).toLocaleString()} prompt · ${(summary?.completionTokens ?? 0).toLocaleString()} completion`,
          },
          {
            label: 'P95 / Avg Latency',
            value: summary && summary.totalRequests > 0 ? `${summary.p95LatencyMs} ms` : '—',
            sub:
              summary && summary.totalRequests > 0
                ? `Avg ${summary.avgLatencyMs} ms · P50 ${summary.p50LatencyMs} ms`
                : 'No inference calls recorded yet',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10]"
          >
            <div className="text-xs text-[#518994] dark:text-[#6698a0]">{kpi.label}</div>
            <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
              {kpi.value}
            </div>
            <div className="mt-1 text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#12232d] dark:bg-[#0d1c22] rounded-[2px]">
          {[
            { id: 'deployments', label: `Endpoints & Versions (${deployments.length})`, icon: Layers },
            { id: 'keys-quotas', label: `API Keys & Quotas (${apiKeys.filter((k) => !k.revokedAt).length})`, icon: KeyRound },
            { id: 'analytics', label: `Analytics & Logs (${logs.length})`, icon: BarChart3 },
            { id: 'docs-tester', label: 'API Docs & Live Tester', icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as typeof subTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  subTab === tab.id
                    ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: DEPLOYMENTS & VERSIONS */}
      {subTab === 'deployments' && (
        <div className="space-y-6">
          {/* Isolated Container Runtime Status */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2.5">
              <Shield className="w-4 h-4 text-[#518994] shrink-0" />
              <div>
                <span className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Isolated Serving Containers:
                </span>{' '}
                <span className="text-[#63a0ab] dark:text-[#6698a0]">
                  Non-root UID 10001 · Read-only rootfs · Capabilities dropped · Internal network bridge · Private model files concealed
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono">
              <span
                className={
                  servingRuntime?.isolatedContainers.ollama.available
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }
              >
                Ollama Container: {servingRuntime?.isolatedContainers.ollama.available ? 'Online' : 'Offline'}
              </span>
              <span
                className={
                  servingRuntime?.isolatedContainers.vllm.available
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-[#518994] dark:text-[#6698a0]'
                }
              >
                vLLM Container:{' '}
                {servingRuntime?.isolatedContainers.vllm.available
                  ? 'Online'
                  : servingRuntime?.isolatedContainers.vllm.configured
                    ? 'Offline'
                    : 'Unconfigured'}
              </span>
            </div>
          </div>

          {/* Deploy Eligible Model Table + Create Form */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Deployed Inference Endpoints
                </h2>
                <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                  Only verified models passing malware &amp; license gates can be provisioned into serving containers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDeployForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showDeployForm ? 'Close Form' : 'Deploy Eligible Model'}</span>
              </button>
            </div>

            {showDeployForm && (
              <form
                onSubmit={(e) => void handleCreateDeployment(e)}
                className="p-5 border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Endpoint Slug</span>
                    <input
                      type="text"
                      required
                      placeholder="prod-qwen-7b-api"
                      value={depSlug}
                      onChange={(e) => setDepSlug(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="md:col-span-2 block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                      Eligible Model ({validEligibleModels.length} ready)
                    </span>
                    <select
                      value={depModelId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDepModelId(val);
                        const found = eligibleModels.find((m) => m.id === val);
                        if (found) {
                          setDepVersion(found.modelVersion);
                          setDepEngine(found.recommendedEngine);
                          setDepVisibility(found.visibility);
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      {eligibleModels.map((m) => (
                        <option key={m.id} value={m.id} disabled={!m.eligible}>
                          {m.id} ({m.fileFormat}) — {m.eligible ? 'Eligible' : `Blocked: ${m.ineligibleReason}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Model Version</span>
                    <input
                      type="text"
                      value={depVersion}
                      onChange={(e) => setDepVersion(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Container Engine</span>
                    <select
                      value={depEngine}
                      onChange={(e) => setDepEngine(e.target.value as ServingEngine)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      <option value="ollama">Ollama Container</option>
                      <option value="vllm">vLLM Container</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Access Scope</span>
                    <select
                      value={depVisibility}
                      onChange={(e) => setDepVisibility(e.target.value as 'public' | 'private')}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      <option value="public">Public (API Key Auth)</option>
                      <option value="private">Private (Owner Only)</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Rate Limit (RPM)</span>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={depRpm}
                      onChange={(e) => setDepRpm(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Daily Token Quota</span>
                    <input
                      type="number"
                      min={1000}
                      step={1000}
                      value={depDailyTokens}
                      onChange={(e) => setDepDailyTokens(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">CPU / RAM (GB)</span>
                    <div className="flex gap-1">
                      <input
                        type="number"
                        min={1}
                        max={64}
                        value={depCpu}
                        onChange={(e) => setDepCpu(Number(e.target.value))}
                        className="w-1/2 px-2 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                      />
                      <input
                        type="number"
                        min={2}
                        max={512}
                        value={depMemGb}
                        onChange={(e) => setDepMemGb(Number(e.target.value))}
                        className="w-1/2 px-2 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                      />
                    </div>
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !depSlug.trim()}
                    className="py-1.5 px-4 text-xs font-medium bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? 'Provisioning…' : 'Provision Endpoint'}
                  </button>
                </div>

                <input type="hidden" value={depMaxConc} onChange={(e) => setDepMaxConc(Number(e.target.value))} />
                <input type="hidden" value={depMaxOutTok} onChange={(e) => setDepMaxOutTok(Number(e.target.value))} />
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                    <th className="py-2.5 px-4 font-medium">Endpoint Slug</th>
                    <th className="py-2.5 px-4 font-medium">Model &amp; Version</th>
                    <th className="py-2.5 px-4 font-medium">Container</th>
                    <th className="py-2.5 px-4 font-medium text-right">RPM / Quota</th>
                    <th className="py-2.5 px-4 font-medium text-right">Requests / Tokens</th>
                    <th className="py-2.5 px-4 font-medium text-right">Latency (Avg/P95)</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] tabular-nums">
                  {deployments.map((dep) => {
                    const isSelected = dep.slug === activeDeployment?.slug;
                    return (
                      <tr
                        key={dep.id}
                        onClick={() => setSelectedSlug(dep.slug)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/25'
                            : 'hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]/40'
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                            {dep.slug}
                          </div>
                          <div className="text-[#518994] dark:text-[#6698a0]">
                            rev-{dep.activeRevision} · {dep.visibility}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#78b8c3] dark:text-[#8cc0c7]">
                          <div>{dep.modelId}</div>
                          <div className="text-[#518994] dark:text-[#6698a0]">{dep.modelVersion}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#63a0ab] dark:text-[#6698a0]">
                          <div>{dep.engine}</div>
                          <div>
                            {dep.containerIsolation.resourceLimits.cpuCores}c /{' '}
                            {dep.containerIsolation.resourceLimits.memoryGb}GB
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-right text-[#78b8c3] dark:text-[#8cc0c7]">
                          <div>{dep.rateLimitRpm} RPM</div>
                          <div className="text-[#518994] dark:text-[#6698a0]">
                            {(dep.dailyTokenQuota / 1000).toFixed(0)}k tok/d
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-right text-[#78b8c3] dark:text-[#8cc0c7]">
                          <div>{dep.metrics.totalRequests} reqs</div>
                          <div className="text-[#518994] dark:text-[#6698a0]">
                            {dep.metrics.totalTokens.toLocaleString()} tok
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-right text-[#78b8c3] dark:text-[#8cc0c7]">
                          {dep.metrics.avgLatencyMs !== null
                            ? `${dep.metrics.avgLatencyMs} / ${dep.metrics.p95LatencyMs} ms`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-medium capitalize ${
                              dep.status === 'healthy'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : dep.status === 'paused'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {dep.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleTogglePause(dep);
                              }}
                              title={dep.status === 'paused' ? 'Resume endpoint' : 'Pause endpoint'}
                              className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded hover:bg-[#12232d] dark:hover:bg-[#0d1c22] text-[#63a0ab] dark:text-[#8cc0c7]"
                            >
                              {dep.status === 'paused' ? (
                                <Play className="w-3 h-3" />
                              ) : (
                                <Pause className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteDeployment(dep.slug);
                              }}
                              title={`Delete ${dep.slug}`}
                              className="p-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Active Deployment Inspector: Endpoints, Container Policy, and Version Lifecycle */}
          {activeDeployment && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#518994]" />
                    <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                      Container Isolation &amp; Endpoints
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('docs-tester')}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Test Endpoint →
                  </button>
                </div>

                <div className="space-y-2 text-xs">
                  <div>
                    <div className="text-[#518994] dark:text-[#6698a0]">Chat Completions Route</div>
                    <code className="block mt-1 p-2 font-mono bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded break-all text-[#a4dce6] dark:text-[#8fe3ee]">
                      POST {activeDeployment.endpointPath}
                    </code>
                  </div>
                  <div>
                    <div className="text-[#518994] dark:text-[#6698a0]">OpenAI SDK Alias Route</div>
                    <code className="block mt-1 p-2 font-mono bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded break-all text-[#a4dce6] dark:text-[#8fe3ee]">
                      POST {activeDeployment.openaiEndpointPath} (model="{activeDeployment.slug}")
                    </code>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-[#1f3b47] dark:border-[#233c44] tabular-nums">
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Image:</span>{' '}
                    <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                      {activeDeployment.containerIsolation.containerImage}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Hardware:</span>{' '}
                    <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                      {activeDeployment.containerIsolation.resourceLimits.gpuProfile}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Max Concurrency:</span>{' '}
                    <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                      {activeDeployment.containerIsolation.resourceLimits.maxConcurrency}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Token Caps:</span>{' '}
                    <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                      {activeDeployment.containerIsolation.resourceLimits.maxInputTokens} in /{' '}
                      {activeDeployment.containerIsolation.resourceLimits.maxOutputTokens} out
                    </span>
                  </div>
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Rootfs / Caps:</span>{' '}
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      read-only · cap-drop ALL
                    </span>
                  </div>
                  <div>
                    <span className="text-[#518994] dark:text-[#6698a0]">Internal Files Exposed:</span>{' '}
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      {activeDeployment.containerIsolation.hostFilesExposed ? 'Yes' : 'Blocked'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Deployment Version History & Rollback */}
              <div className="xl:col-span-7 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                      Deployment Version Management ({activeDeployment.versions.length})
                    </h3>
                    <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                      Promote updated model weights or roll back instantaneously to a previous container revision.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRevForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Revision</span>
                  </button>
                </div>

                {showRevForm && (
                  <form
                    onSubmit={(e) => void handleCreateRevision(e)}
                    className="p-3.5 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d] dark:bg-[#05080b] grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
                  >
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Model Tag</span>
                      <input
                        type="text"
                        required
                        value={revTag}
                        onChange={(e) => setRevTag(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Engine</span>
                      <select
                        value={revEngine}
                        onChange={(e) => setRevEngine(e.target.value as ServingEngine)}
                        className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10]"
                      >
                        <option value="ollama">Ollama</option>
                        <option value="vllm">vLLM</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Release Notes</span>
                      <input
                        type="text"
                        value={revNotes}
                        onChange={(e) => setRevNotes(e.target.value)}
                        placeholder="Quantized weights update"
                        className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10]"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="py-1.5 px-3 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                    >
                      Deploy Revision
                    </button>
                  </form>
                )}

                <div className="divide-y divide-slate-200 dark:divide-[#172a30] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                  {activeDeployment.versions.map((ver) => (
                    <div
                      key={ver.revision}
                      className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                          rev-{ver.revision} · {ver.modelVersion} · {ver.engine} ({ver.containerImage})
                        </div>
                        <div className="text-[#518994] dark:text-[#6698a0]">
                          {ver.releaseNotes} · by @{ver.createdBy}
                        </div>
                      </div>
                      {ver.isActive ? (
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          Active (100% traffic)
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleActivateRevision(ver.revision)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] text-[#78b8c3] dark:text-[#b4dce2]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Activate</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: API KEYS & QUOTAS */}
      {subTab === 'keys-quotas' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Scoped API Key Management */}
          <div className="xl:col-span-7 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#518994]" />
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Inference API Keys (SHA-256 Digests)
                </h2>
              </div>
              <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                Plaintext shown once on issuance
              </span>
            </div>

            <form onSubmit={(e) => void handleIssueKey(e)} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Key Label</span>
                  <input
                    type="text"
                    required
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="prod-gateway-client"
                    className="w-full px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Rate Limit (RPM)</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={newKeyRpm}
                    onChange={(e) => setNewKeyRpm(Number(e.target.value))}
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Expires (Days)</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={newKeyExpiryDays}
                    onChange={(e) => setNewKeyExpiryDays(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {API_SCOPES.map((sc) => {
                    const active = newKeyScopes.includes(sc);
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() =>
                          setNewKeyScopes((prev) =>
                            prev.includes(sc) ? prev.filter((s) => s !== sc) : [...prev, sc]
                          )
                        }
                        className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                            : 'border-[#1f3b47] dark:border-[#2b4850] text-[#518994] dark:text-[#6698a0]'
                        }`}
                      >
                        {sc}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md whitespace-nowrap"
                >
                  Generate API Key
                </button>
              </div>
            </form>

            {createdSecret && (
              <div className="p-3 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    Copy API key now — only its SHA-256 digest is stored on the server:
                  </div>
                  <code className="text-xs font-mono text-emerald-950 dark:text-emerald-200 break-all">
                    {createdSecret}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(createdSecret);
                    setCopiedSecret(true);
                    setTimeout(() => setCopiedSecret(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-emerald-400 dark:border-emerald-700 rounded text-emerald-900 dark:text-emerald-200 shrink-0"
                >
                  {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSecret ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            )}

            <div className="divide-y divide-slate-200 dark:divide-[#172a30] border-t border-[#1f3b47] dark:border-[#233c44]">
              {apiKeys.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#518994] dark:text-[#6698a0]">
                  No API keys issued yet. Generate an API key above to invoke `/v1/deployments/:slug/chat/completions`.
                </div>
              ) : (
                apiKeys.map((k) => (
                  <div key={k.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                        <span>{k.name}</span>
                        {k.revokedAt && (
                          <span className="font-mono text-rose-600 dark:text-rose-400">REVOKED</span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0] tabular-nums">
                        {k.prefix}•••••••• · {k.rateLimitRpm} RPM · {k.scopes.join(', ')} ·{' '}
                        {k.lastUsedAt ? `Used ${k.lastUsedAt.slice(0, 16).replace('T', ' ')}` : 'Never used'}
                      </div>
                    </div>
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeKey(k.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Revoke</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Usage Quotas & Resource Governance */}
          <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-5">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#518994]" />
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Workspace Usage Quotas
              </h2>
            </div>

            {tenantQuota && (
              <div className="space-y-3 text-xs tabular-nums">
                {[
                  {
                    label: '24h Requests',
                    used: tenantQuota.usage.requests24h,
                    limit: tenantQuota.quota.dailyRequestLimit,
                  },
                  {
                    label: '24h Tokens',
                    used: tenantQuota.usage.tokens24h,
                    limit: tenantQuota.quota.dailyTokenLimit,
                  },
                  {
                    label: '30d Monthly Tokens',
                    used: tenantQuota.usage.tokens30d,
                    limit: tenantQuota.quota.monthlyTokenLimit,
                  },
                ].map((q) => {
                  const pct = Math.min(100, Math.round((q.used / Math.max(1, q.limit)) * 100));
                  return (
                    <div key={q.label} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[#63a0ab] dark:text-[#6698a0]">{q.label}</span>
                        <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                          {q.used.toLocaleString()} / {q.limit.toLocaleString()} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[#12232d] dark:bg-[#0d1c22] rounded-full overflow-hidden">
                        <div
                          className={`h-full ${pct >= 90 ? 'bg-rose-600' : 'bg-slate-900 dark:bg-[#12232d]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSaveQuotas(e)}
              className="space-y-3 pt-3 border-t border-[#1f3b47] dark:border-[#233c44]"
            >
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Daily Requests</span>
                  <input
                    type="number"
                    min={5}
                    value={qDailyReqs}
                    onChange={(e) => setQDailyReqs(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Daily Tokens</span>
                  <input
                    type="number"
                    min={100}
                    step={1000}
                    value={qDailyTokens}
                    onChange={(e) => setQDailyTokens(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Monthly Tokens</span>
                  <input
                    type="number"
                    min={1000}
                    step={10000}
                    value={qMonthlyTokens}
                    onChange={(e) => setQMonthlyTokens(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Max Concurrency</span>
                  <input
                    type="number"
                    min={1}
                    max={128}
                    value={qMaxConc}
                    onChange={(e) => setQMaxConc(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                Update Quota Policy
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: USAGE ANALYTICS & REQUEST LOGS */}
      {subTab === 'analytics' && (
        <div className="space-y-6">
          {/* Latency & Token Analytics */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              { label: 'P50 Latency', value: summary && summary.totalRequests > 0 ? `${summary.p50LatencyMs} ms` : '—' },
              { label: 'P95 Latency', value: summary && summary.totalRequests > 0 ? `${summary.p95LatencyMs} ms` : '—' },
              { label: 'Avg TTFT', value: summary?.avgTtftMs !== null && summary?.avgTtftMs !== undefined ? `${summary.avgTtftMs} ms` : '—' },
              { label: 'Avg Speed', value: summary?.avgTokensPerSec ? `${summary.avgTokensPerSec} tok/s` : '—' },
              { label: 'Errors / 429', value: `${summary?.errorRequests ?? 0} / ${summary?.rateLimitedRequests ?? 0}` },
            ].map((m) => (
              <div
                key={m.label}
                className="p-3.5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10]"
              >
                <div className="text-xs text-[#518994] dark:text-[#6698a0]">{m.label}</div>
                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {m.value}
                </div>
              </div>
            ))}
          </div>

          {analytics && analytics.perDeployment.length > 0 && (
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center gap-2 text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                <Activity className="w-4 h-4 text-[#518994]" />
                <span>Per-Deployment Token &amp; Latency Breakdown</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                      <th className="py-2 px-4 font-medium">Deployment</th>
                      <th className="py-2 px-4 font-medium text-right">Requests (OK/Err)</th>
                      <th className="py-2 px-4 font-medium text-right">Prompt Tokens</th>
                      <th className="py-2 px-4 font-medium text-right">Completion Tokens</th>
                      <th className="py-2 px-4 font-medium text-right">Total Tokens</th>
                      <th className="py-2 px-4 font-medium text-right">Avg Latency</th>
                      <th className="py-2 px-4 font-medium text-right">P95 Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] font-mono tabular-nums">
                    {analytics.perDeployment.map((row) => (
                      <tr key={row.slug}>
                        <td className="py-2 px-4 font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                          {row.slug}
                        </td>
                        <td className="py-2 px-4 text-right">
                          {row.requests} ({row.successRequests}/{row.errorRequests})
                        </td>
                        <td className="py-2 px-4 text-right">{row.promptTokens.toLocaleString()}</td>
                        <td className="py-2 px-4 text-right">{row.completionTokens.toLocaleString()}</td>
                        <td className="py-2 px-4 text-right">{row.totalTokens.toLocaleString()}</td>
                        <td className="py-2 px-4 text-right">{row.avgLatencyMs} ms</td>
                        <td className="py-2 px-4 text-right">{row.p95LatencyMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Request Logs Table */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                <Terminal className="w-4 h-4 text-[#518994]" />
                <span>Authenticated Request Logs (Sanitized)</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <select
                  value={logSlugFilter}
                  onChange={(e) => setLogSlugFilter(e.target.value)}
                  className="px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b] font-mono"
                >
                  <option value="all">All Endpoints</option>
                  {deployments.map((d) => (
                    <option key={d.slug} value={d.slug}>
                      {d.slug}
                    </option>
                  ))}
                </select>
                <select
                  value={logStatusFilter}
                  onChange={(e) => setLogStatusFilter(e.target.value as typeof logStatusFilter)}
                  className="px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  <option value="all">All Status</option>
                  <option value="2xx">2xx Success</option>
                  <option value="4xx">4xx Auth/Rate/Quota</option>
                  <option value="5xx">5xx Upstream</option>
                </select>
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#518994] dark:text-[#6698a0]">
                No inference request logs match the current filter. Invoke an endpoint in "API Docs &amp; Live Tester" or via Python/JavaScript to populate real telemetry.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                      <th className="py-2 px-3 font-medium">Timestamp</th>
                      <th className="py-2 px-3 font-medium">Deployment</th>
                      <th className="py-2 px-3 font-medium">Key Prefix</th>
                      <th className="py-2 px-3 font-medium">Mode</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium text-right">Tokens (In/Out)</th>
                      <th className="py-2 px-3 font-medium text-right">Latency</th>
                      <th className="py-2 px-3 font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] font-mono tabular-nums">
                    {filteredLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 px-3 text-[#518994] dark:text-[#6698a0]">
                          {l.createdAt.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                          {l.deploymentSlug}
                        </td>
                        <td className="py-2 px-3 text-[#63a0ab] dark:text-[#6698a0]">
                          {l.apiKeyPrefix}
                        </td>
                        <td className="py-2 px-3 font-sans text-[#63a0ab] dark:text-[#6698a0]">
                          {l.stream ? 'SSE' : 'REST'}
                        </td>
                        <td
                          className={`py-2 px-3 font-semibold ${
                            l.statusCode < 300
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : l.statusCode === 429
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {l.statusCode}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {l.promptTokens} / {l.completionTokens}
                        </td>
                        <td className="py-2 px-3 text-right">{l.latencyMs} ms</td>
                        <td className="py-2 px-3 text-[#518994] dark:text-[#6698a0]">
                          {l.errorCode || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: API DOCS & LIVE TESTER */}
      {subTab === 'docs-tester' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Interactive Endpoint Tester */}
          <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Live Authenticated Endpoint Tester
              </h2>
              <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                Sends a real HTTP request through Bearer auth, rate-limit, quota, and container routing checks.
              </p>
            </div>

            <form onSubmit={(e) => void handleRunLiveTest(e)} className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Target Deployment</span>
                <select
                  value={activeDeployment?.slug ?? ''}
                  onChange={(e) => setSelectedSlug(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {deployments.map((d) => (
                    <option key={d.slug} value={d.slug}>
                      {d.slug} ({d.engine})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                  API Key (leave blank to verify 401 enforcement)
                </span>
                <input
                  type="password"
                  value={testApiKey}
                  onChange={(e) => setTestApiKey(e.target.value)}
                  placeholder="of_live_..."
                  className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Prompt Message</span>
                <textarea
                  rows={3}
                  value={testPrompt}
                  onChange={(e) => setTestPrompt(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <div className="grid grid-cols-3 gap-2 items-center">
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Temperature</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={2}
                    value={testTemp}
                    onChange={(e) => setTestTemp(Number(e.target.value))}
                    className="w-full px-2 py-1 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Max Tokens</span>
                  <input
                    type="number"
                    min={1}
                    max={4096}
                    value={testMaxTokens}
                    onChange={(e) => setTestMaxTokens(Number(e.target.value))}
                    className="w-full px-2 py-1 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-[#78b8c3] dark:text-[#8cc0c7] pt-4">
                  <input
                    type="checkbox"
                    checked={testStream}
                    onChange={(e) => setTestStream(e.target.checked)}
                  />
                  <span>Stream SSE</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={testing || !activeDeployment}
                className="w-full py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                {testing ? 'Sending Request…' : 'Send Inference Request'}
              </button>
            </form>

            {testResult && (
              <div className="space-y-2 pt-2 border-t border-[#1f3b47] dark:border-[#233c44] text-xs">
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span
                    className={`font-semibold ${
                      testResult.status >= 200 && testResult.status < 300
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    HTTP {testResult.status}
                  </span>
                  <span className="text-[#518994] dark:text-[#6698a0]">{testResult.elapsedMs} ms</span>
                </div>
                {testResult.headers && (
                  <pre className="p-2 bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded font-mono text-[11px] overflow-x-auto text-[#63a0ab] dark:text-[#6698a0]">
                    {testResult.headers}
                  </pre>
                )}
                <pre className="p-2.5 bg-slate-950 text-slate-200 rounded font-mono text-[11px] overflow-x-auto max-h-56">
                  {testResult.body}
                </pre>
              </div>
            )}
          </div>

          {/* Python & JavaScript Developer Documentation */}
          <div className="xl:col-span-7 space-y-4">
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Developer API Examples ({activeDeployment?.slug ?? 'default'})
                  </h2>
                  <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                    REST JSON &amp; Server-Sent Events (SSE) streaming with Python and JavaScript.
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#0d1c22] rounded-md">
                  {[
                    { id: 'python_openai', label: 'Python (OpenAI)' },
                    { id: 'python_requests', label: 'Python (Requests)' },
                    { id: 'js_fetch', label: 'JavaScript' },
                    { id: 'curl', label: 'cURL' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSdkLang(item.id as typeof sdkLang)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        sdkLang === item.id
                          ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                          : 'text-[#63a0ab] dark:text-[#6698a0]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <CodeBlock
                title={`POST ${activeDeployment?.endpointPath ?? '/v1/deployments/prod-coder-7b-ollama/chat/completions'}`}
                language={sdkLang.startsWith('python') ? 'PYTHON' : sdkLang === 'js_fetch' ? 'JAVASCRIPT' : 'BASH'}
                code={sdkSnippets[sdkLang]}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2">
                <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md space-y-1">
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Authentication &amp; Rate Headers
                  </div>
                  <p className="text-[#63a0ab] dark:text-[#6698a0]">
                    Send <code className="font-mono">Authorization: Bearer of_live_...</code> or{' '}
                    <code className="font-mono">X-API-Key</code>. Responses include{' '}
                    <code className="font-mono">X-RateLimit-Limit</code> and{' '}
                    <code className="font-mono">X-RateLimit-Remaining</code>.
                  </p>
                </div>
                <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md space-y-1">
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Status &amp; Quota Error Contract
                  </div>
                  <p className="text-[#63a0ab] dark:text-[#6698a0]">
                    <code className="font-mono">401</code> invalid key · <code className="font-mono">403</code> scope/private ·{' '}
                    <code className="font-mono">429</code> RPM/quota exceeded ·{' '}
                    <code className="font-mono">503</code> isolated container offline.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
