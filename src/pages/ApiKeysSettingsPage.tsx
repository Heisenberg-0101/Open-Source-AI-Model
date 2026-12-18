import { FormEvent, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Gauge, KeyRound, Trash2 } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { CodeBlock } from '../components/CodeBlock';
import { createManagedApiKey, revokeManagedApiKey, updateQuotas } from '../lib/deploymentsClient';
import { usePlatform } from '../lib/store';

const AVAILABLE_SCOPES = [
  'inference:invoke',
  'deployments:read',
  'deployments:write',
  'analytics:read',
] as const;

export function ApiKeysSettingsPage() {
  const {
    managedApiKeys,
    tenantQuota,
    refreshDeployments,
    darkMode,
    toggleTheme,
    user,
    updateProfile,
  } = usePlatform();

  const actor = user ? { handle: user.handle, role: user.role } : null;

  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'inference:invoke',
    'deployments:read',
    'analytics:read',
  ]);
  const [rateLimitRpm, setRateLimitRpm] = useState(120);
  const [expiresInDays, setExpiresInDays] = useState('90');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [dailyRequestLimit, setDailyRequestLimit] = useState(
    tenantQuota?.quota.dailyRequestLimit ?? 2000
  );
  const [dailyTokenLimit, setDailyTokenLimit] = useState(
    tenantQuota?.quota.dailyTokenLimit ?? 500000
  );

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (!keyName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createManagedApiKey(
        {
          name: keyName.trim(),
          scopes: selectedScopes.length > 0 ? selectedScopes : ['inference:invoke'],
          rateLimitRpm,
          expiresInDays: expiresInDays ? Number(expiresInDays) : null,
        },
        actor
      );
      setIssuedToken(res.plaintextKey);
      setKeyName('');
      await refreshDeployments();
      setFeedback({ type: 'ok', text: `Issued key "${res.apiKey.name}".` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to issue API key.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await revokeManagedApiKey(id, actor);
      await refreshDeployments();
      setFeedback({ type: 'ok', text: 'API key revoked.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to revoke API key.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateQuotas = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await updateQuotas(
        {
          dailyRequestLimit,
          dailyTokenLimit,
          monthlyTokenLimit: tenantQuota?.quota.monthlyTokenLimit ?? 10000000,
          maxConcurrentRequests: tenantQuota?.quota.maxConcurrentRequests ?? 8,
        },
        actor
      );
      await refreshDeployments();
      setFeedback({ type: 'ok', text: 'Saved usage quota limits.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save quota limits.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell breadcrumb="API Keys & Settings">
      <div className="space-y-8">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
            API Keys &amp; Developer Settings
          </h1>
          <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
            Issue scoped inference tokens (stored exclusively as SHA-256 digests), manage tenant quotas, and configure runtime preferences.
          </p>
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

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Token Generator & Key List */}
          <div className="xl:col-span-7 space-y-6">
            <form
              onSubmit={(e) => void handleIssue(e)}
              className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                <KeyRound className="w-4 h-4 text-[#518994]" />
                <span>Create Scoped API Token</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Token Name</span>
                  <input
                    type="text"
                    required
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="ci-runner-production"
                    className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Rate Limit (RPM)</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={rateLimitRpm}
                    onChange={(e) => setRateLimitRpm(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Expiry (Days)</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Permission Scopes</div>
                <div className="flex flex-wrap gap-2">
                  {AVAILABLE_SCOPES.map((sc) => {
                    const checked = selectedScopes.includes(sc);
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => toggleScope(sc)}
                        className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                          checked
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
                            : 'border-[#1f3b47] dark:border-[#2b4850] text-[#63a0ab] dark:text-[#6698a0]'
                        }`}
                      >
                        {sc}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-50"
              >
                Issue API Key
              </button>

              {issuedToken && (
                <div className="p-3 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                      Save this token now — it cannot be retrieved again:
                    </div>
                    <code className="text-xs font-mono text-emerald-900 dark:text-emerald-200 break-all">
                      {issuedToken}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(issuedToken);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-emerald-400 dark:border-emerald-700 rounded text-emerald-900 dark:text-emerald-200 shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}
            </form>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30]">
              <div className="px-4 py-3 text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                Managed Tokens ({managedApiKeys.length})
              </div>
              {managedApiKeys.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#518994] dark:text-[#6698a0]">
                  No server-verified API tokens issued yet.
                </div>
              ) : (
                managedApiKeys.map((k) => (
                  <div key={k.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-sm font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                        <span>{k.name}</span>
                        {k.revokedAt && (
                          <span className="text-xs font-mono text-rose-600 dark:text-rose-400">
                            REVOKED
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0] tabular-nums">
                        {k.prefix}•••••••• · {k.rateLimitRpm} RPM · {k.scopes.join(', ')}
                      </div>
                    </div>
                    {!k.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(k.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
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

          {/* Quotas & Developer Preferences */}
          <div className="xl:col-span-5 space-y-5">
            <form
              onSubmit={(e) => void handleUpdateQuotas(e)}
              className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                <Gauge className="w-4 h-4 text-[#518994]" />
                <span>Usage Quota Limits</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Daily Request Cap</span>
                  <input
                    type="number"
                    min={5}
                    value={dailyRequestLimit}
                    onChange={(e) => setDailyRequestLimit(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Daily Token Cap</span>
                  <input
                    type="number"
                    min={100}
                    step={1000}
                    value={dailyTokenLimit}
                    onChange={(e) => setDailyTokenLimit(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                Save Quotas
              </button>
            </form>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Developer Preferences
              </h2>
              <div className="flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-[#a4dce6] dark:text-[#8fe3ee]">Color Theme</div>
                  <div className="text-[#518994] dark:text-[#6698a0]">
                    Modern dark mode default with optional light interface
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="px-3 py-1.5 font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
                >
                  {darkMode ? 'Switch to Light' : 'Switch to Dark'}
                </button>
              </div>

              {user && (
                <div className="flex items-center justify-between text-xs pt-3 border-t border-[#1f3b47] dark:border-[#233c44]">
                  <div>
                    <div className="font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                      Default Playground Runtime
                    </div>
                    <div className="text-[#518994] dark:text-[#6698a0]">
                      Choose between Server SSE Proxy or Local Ollama
                    </div>
                  </div>
                  <select
                    value={user.defaultRuntime}
                    onChange={(e) =>
                      updateProfile({ defaultRuntime: e.target.value as 'server' | 'ollama' })
                    }
                    className="px-2.5 py-1.5 border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  >
                    <option value="server">Server Proxy</option>
                    <option value="ollama">Local Ollama</option>
                  </select>
                </div>
              )}
            </div>

            <CodeBlock
              title="OpenForge CLI Configuration (~/.openforge/config.toml)"
              language="TOML"
              code={`endpoint = "${typeof window !== 'undefined' ? window.location.origin : 'https://api.openforge.dev'}"
api_key = "${issuedToken || 'of_live_your_scoped_token'}"
default_org = "openforge-core"`}
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
