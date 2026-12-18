import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  Download,
  Edit3,
  FileCode2,
  Flag,
  FolderGit2,
  Lock,
  Play,
  Plus,
  Rocket,
  Save,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { CodeBlock } from '../components/CodeBlock';
import { MarkdownMessage } from '../components/MarkdownMessage';
import { AppShell } from '../components/layout/AppShell';
import { EmptyState } from '../components/ui/States';
import { HubModel } from '../data/platformData';
import {
  createRepoVersion,
  downloadRepoArtifact,
  fetchHubRepoDetail,
  formatBytes,
  HubArtifactRecord,
  HubSafetyReport,
  RepoPermissionLevel,
  RepoVisibility,
  revokeRepoPermission,
  submitSafetyReport,
  updateHubRepo,
  updateRepoPermission,
  uploadRepoArtifact,
  verifyRepoLicense,
} from '../lib/hubClient';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

const GPU_PROFILES = [
  { label: '16 GB VRAM (T4 / 4060 Ti)', gb: 16 },
  { label: '24 GB VRAM (RTX 4090 / L4)', gb: 24 },
  { label: '48 GB VRAM (L40S / A6000)', gb: 48 },
  { label: '80 GB VRAM (A100 / H100)', gb: 80 },
];

const SPDX_OPTIONS = [
  'Apache-2.0',
  'MIT',
  'BSD-3-Clause',
  'GPL-3.0',
  'CC-BY-4.0',
  'CC-BY-NC-4.0',
  'Llama-3.3',
  'Gemma',
  'Qwen',
];

export function ModelDetailsPage({ repoId }: { repoId: string }) {
  const { navigate } = useRouter();
  const {
    models,
    upsertModel,
    refreshHub,
    starredIds,
    toggleStar,
    bookmarkedIds,
    toggleBookmark,
    setActivePlaygroundModel,
    discussions,
    addDiscussion,
    addDeployment,
    user,
  } = usePlatform();

  const [namespace, slug] = repoId.split('/');
  const actor = useMemo(
    () => (user ? { handle: user.handle, role: user.role } : null),
    [user]
  );

  const fallbackModel = models.find((m) => `${m.namespace}/${m.slug}` === repoId) ?? null;
  const [liveModel, setLiveModel] = useState<HubModel | null>(fallbackModel);
  const [reports, setReports] = useState<HubSafetyReport[]>([]);
  const [accessError, setAccessError] = useState<string | null>(null);

  const loadRepoDetail = useCallback(async () => {
    if (!namespace || !slug) return;
    setAccessError(null);
    try {
      const res = await fetchHubRepoDetail(namespace, slug, actor);
      const repo = res.repository as HubModel;
      setLiveModel(repo);
      setReports(res.reports || []);
      upsertModel(repo);
    } catch (err) {
      if (!fallbackModel) {
        setAccessError(err instanceof Error ? err.message : 'Unable to load model repository.');
      }
    }
  }, [namespace, slug, actor]);

  useEffect(() => {
    void loadRepoDetail();
  }, [loadRepoDetail]);

  const model = liveModel ?? fallbackModel;

  const [tab, setTab] = useState<'card' | 'files' | 'governance' | 'safety' | 'deploy'>('card');
  const [gpuBudget, setGpuBudget] = useState(24);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [deployMessage, setDeployMessage] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Model card editing
  const [editingCard, setEditingCard] = useState(false);
  const [draftReadme, setDraftReadme] = useState('');
  const [savingCard, setSavingCard] = useState(false);

  // Version & file management
  const [selectedVersionTag, setSelectedVersionTag] = useState<string>('');
  const [showNewVersion, setShowNewVersion] = useState(false);
  const [newVersionTag, setNewVersionTag] = useState('');
  const [newVersionFormat, setNewVersionFormat] = useState<'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA'>('GGUF');
  const [newVersionQuant, setNewVersionQuant] = useState('q4_K_M');
  const [newVersionNotes, setNewVersionNotes] = useState('');
  const [uploadingArtifact, setUploadingArtifact] = useState(false);
  const [expandedScanId, setExpandedScanId] = useState<string | null>(null);

  // Permissions & License governance
  const [collabUser, setCollabUser] = useState('');
  const [collabPerm, setCollabPerm] = useState<RepoPermissionLevel>('read');
  const [licenseInput, setLicenseInput] = useState('');
  const [attestCustomLicense, setAttestCustomLicense] = useState(false);

  // Report modal/form
  const [reportCategory, setReportCategory] = useState<HubSafetyReport['category']>('unsafe_weights');
  const [reportSeverity, setReportSeverity] = useState<HubSafetyReport['severity']>('high');
  const [reportArtifact, setReportArtifact] = useState('');
  const [reportReason, setReportReason] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  useEffect(() => {
    if (model) {
      setDraftReadme(model.readmeMarkdown || model.summary);
      setLicenseInput(model.license || 'Apache-2.0');
      if (!selectedVersionTag || !model.versions?.some((v) => v.tag === selectedVersionTag)) {
        setSelectedVersionTag(model.currentVersion || model.versions?.[0]?.tag || 'v1.0.0');
      }
    }
  }, [model, selectedVersionTag]);

  if (!model) {
    return (
      <AppShell breadcrumb="Model Repository">
        <EmptyState
          title={accessError ? 'Repository Access Restricted' : `Repository "${repoId}" not found`}
          description={
            accessError ||
            'This model may have been removed, marked private, or the repository path is incorrect.'
          }
          actionLabel="Back to Model Hub"
          onAction={() => navigate('/models')}
        />
      </AppShell>
    );
  }

  const isStarred = starredIds.includes(model.id);
  const isBookmarked = bookmarkedIds.includes(model.id);
  const versions = model.versions ?? [];
  const activeVersion = versions.find((v) => v.tag === selectedVersionTag) ?? versions[0];
  const artifacts: HubArtifactRecord[] = activeVersion?.artifacts ?? [];
  const repoDiscussions = discussions.filter((d) => d.repo === `${model.namespace}/${model.slug}`);
  const scanState = model.scanStatus ?? (model.verifiedScan ? 'clean' : 'flagged');

  const canWrite =
    !model.owner ||
    user?.handle === model.owner ||
    user?.handle === model.namespace ||
    user?.role?.toLowerCase().includes('admin') ||
    (model.permissions ?? []).some(
      (p) => p.user === user?.handle && (p.permission === 'write' || p.permission === 'admin')
    );

  const primaryWeightArtifact = artifacts.find(
    (a) =>
      a.scanStatus !== 'quarantined' &&
      (a.format === 'GGUF' || a.format === 'Safetensors' || a.format === 'ONNX' || a.format === 'PyTorch')
  );

  const readmeBodyForPreview = (model.readmeMarkdown || model.summary).replace(/^---[\s\S]*?---\s*/, '');

  const showStatus = (kind: 'ok' | 'err', text: string) => {
    setActionBanner({ kind, text });
    setTimeout(() => setActionBanner(null), 5000);
  };

  const handleCopyOllama = async () => {
    try {
      await navigator.clipboard.writeText(model.ollamaCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownloadFile = async (versionTag: string, filename: string) => {
    try {
      await downloadRepoArtifact(model.namespace, model.slug, versionTag, filename, actor);
      await loadRepoDetail();
      await refreshHub();
      showStatus('ok', `Downloaded "${filename}" from ${model.id}@${versionTag}.`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Download blocked or failed.');
    }
  };

  const handleSaveModelCard = async () => {
    if (!actor) return;
    setSavingCard(true);
    try {
      const res = await updateHubRepo(
        model.namespace,
        model.slug,
        { readmeMarkdown: draftReadme },
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      setEditingCard(false);
      showStatus('ok', 'Saved README.md model card and updated repository version tree.');
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Failed to save model card.');
    } finally {
      setSavingCard(false);
    }
  };

  const handleCreateVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !newVersionTag.trim()) return;
    try {
      const res = await createRepoVersion(
        model.namespace,
        model.slug,
        {
          tag: newVersionTag.trim(),
          format: newVersionFormat,
          quantization: newVersionQuant.trim() || undefined,
          releaseNotes: newVersionNotes.trim() || `Release ${newVersionTag.trim()}`,
        },
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      setSelectedVersionTag(res.version.tag);
      setShowNewVersion(false);
      setNewVersionTag('');
      setNewVersionNotes('');
      showStatus('ok', `Created version "${res.version.tag}" with Hugging Face config structure.`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Failed to create version.');
    }
  };

  const handleUploadArtifact = async (file: File | undefined) => {
    if (!file || !activeVersion || !actor) return;
    setUploadingArtifact(true);
    try {
      const res = await uploadRepoArtifact(
        model.namespace,
        model.slug,
        activeVersion.tag,
        file,
        activeVersion.quantization,
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      await refreshHub();
      await loadRepoDetail();
      if (res.quarantined) {
        showStatus('err', `Artifact "${file.name}" was QUARANTINED: ${res.artifact.scanFindings.join(' ')}`);
      } else {
        showStatus('ok', `Uploaded & scanned "${file.name}" (${res.artifact.scanStatus}).`);
      }
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingArtifact(false);
    }
  };

  const handleVisibilityChange = async (vis: RepoVisibility) => {
    if (!actor) return;
    try {
      const res = await updateHubRepo(model.namespace, model.slug, { visibility: vis }, actor);
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      showStatus('ok', `Repository visibility updated to ${vis}.`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Failed to update visibility.');
    }
  };

  const handleGrantPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !collabUser.trim()) return;
    try {
      const res = await updateRepoPermission(
        model.namespace,
        model.slug,
        collabUser.trim(),
        collabPerm,
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      setCollabUser('');
      showStatus('ok', `Granted ${collabPerm} access to @${collabUser.trim()}.`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Permission update failed.');
    }
  };

  const handleRevokePermission = async (targetUser: string) => {
    if (!actor) return;
    try {
      const res = await revokeRepoPermission(model.namespace, model.slug, targetUser, actor);
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      showStatus('ok', `Revoked access for @${targetUser}.`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Failed to revoke permission.');
    }
  };

  const handleVerifyLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !licenseInput.trim()) return;
    try {
      const res = await verifyRepoLicense(
        model.namespace,
        model.slug,
        licenseInput.trim(),
        attestCustomLicense,
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      showStatus('ok', `License updated (${updated.licenseStatus}).`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'License verification failed.');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) {
      showStatus('err', 'Sign in to submit a safety or moderation report.');
      return;
    }
    setSubmittingReport(true);
    try {
      const res = await submitSafetyReport(
        model.namespace,
        model.slug,
        {
          category: reportCategory,
          severity: reportSeverity,
          reason: reportReason.trim(),
          artifactFilename: reportArtifact.trim() || undefined,
        },
        actor
      );
      const updated = res.repository as HubModel;
      setLiveModel(updated);
      upsertModel(updated);
      setReports((prev) => [res.report, ...prev]);
      setReportReason('');
      setReportArtifact('');
      showStatus('ok', 'Safety report submitted to trust & moderation queue.');
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleQuickDeploy = () => {
    const depSlug = `${model.slug.slice(0, 18)}-${Math.random().toString(36).slice(2, 6)}`;
    addDeployment({
      id: `dep-${Date.now()}`,
      slug: depSlug,
      modelTag: `${model.namespace}/${model.slug}:${model.quantizations[0]?.tag ?? 'q4_K_M'}`,
      engine: model.framework === 'vLLM' ? 'vLLM' : 'Ollama',
      gpuProfile: '1x L40S (48GB)',
      replicas: '1 / 4',
      p95TtftMs: 132,
      tokensPerSec: 71.4,
      status: 'scaling',
    });
    setDeployMessage(`Provisioning endpoint "${depSlug}". Open Deployments to inspect metrics.`);
  };

  const handlePostDiscussion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    addDiscussion({
      id: `disc-${Date.now()}`,
      repo: `${model.namespace}/${model.slug}`,
      title: commentText.trim(),
      author: user?.handle ?? 'guest_dev',
      type: 'Discussion',
      replies: 0,
      updatedAt: 'just now',
      status: 'open',
    });
    setCommentText('');
  };

  const totalSizeLabel =
    model.totalSizeBytes && model.totalSizeBytes > 0
      ? formatBytes(model.totalSizeBytes)
      : model.quantizations[0]
        ? `${model.quantizations[0].sizeGb.toFixed(1)} GB`
        : '—';

  return (
    <AppShell
      breadcrumb={`${model.namespace} / ${model.slug}`}
      primaryAction={{
        label: 'Run in Playground',
        onClick: () => {
          setActivePlaygroundModel(model);
          navigate('/playground');
        },
      }}
    >
      <div className="space-y-6">
        <div>
          <button
            type="button"
            onClick={() => navigate('/models')}
            className="inline-flex items-center gap-1.5 text-xs text-[#518994] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100 mb-3"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Models</span>
          </button>

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                <span className="capitalize">{model.task}</span>
                <span aria-hidden="true">·</span>
                <span>{model.architecture}</span>
                {model.framework && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{model.framework}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{model.parametersB}B params</span>
                <span aria-hidden="true">·</span>
                <span>{model.fileFormat ?? 'GGUF'}</span>
                <span aria-hidden="true">·</span>
                <span>{model.license}</span>
                {model.visibility === 'private' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                      <Lock className="w-3 h-3" />
                      Private
                    </span>
                  </>
                )}
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-semibold font-mono text-[#a4dce6] dark:text-[#a5f3fc]">
                {model.namespace}/{model.slug}
              </h1>
              <div className="text-xs text-[#518994] dark:text-[#6698a0] font-mono">
                {model.name ? `${model.name} · ` : ''}
                Creator: {model.creator || model.namespace} · Active Version: {activeVersion?.tag ?? model.currentVersion ?? 'v1.0.0'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => toggleBookmark(model.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border ${
                  isBookmarked
                    ? 'border-blue-500/60 text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/30'
                    : 'border-[#1f3b47] dark:border-[#2b4850] text-[#78b8c3] dark:text-[#8cc0c7]'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                <span>{isBookmarked ? 'Bookmarked' : 'Bookmark'}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleStar(model.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border tabular-nums ${
                  isStarred
                    ? 'border-amber-400/50 text-amber-600 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-[#1f3b47] dark:border-[#2b4850] text-[#78b8c3] dark:text-[#8cc0c7]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-current' : ''}`} />
                <span>{model.stars.toLocaleString()}</span>
              </button>

              {primaryWeightArtifact && activeVersion && (
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(activeVersion.tag, primaryWeightArtifact.filename)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#8ecdd7] dark:text-[#b4dce2] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Model</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setTab('safety')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#63a0ab] dark:text-[#8cc0c7] hover:text-red-600 dark:hover:text-red-400"
              >
                <Flag className="w-3.5 h-3.5" />
                <span>Report</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActivePlaygroundModel(model);
                  navigate('/playground');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Playground</span>
              </button>
            </div>
          </div>
        </div>

        {actionBanner && (
          <div
            className={`p-3 rounded-md border text-xs ${
              actionBanner.kind === 'ok'
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
            }`}
          >
            {actionBanner.text}
          </div>
        )}

        {/* Repository Sub-Navigation */}
        <div className="flex flex-wrap gap-1 border-b border-[#1f3b47] dark:border-[#233c44] pb-3">
          {[
            { id: 'card', label: 'Model Card' },
            { id: 'files', label: `Files & Versions (${versions.length})` },
            { id: 'governance', label: 'Permissions & License' },
            { id: 'safety', label: `Safety & Reports (${reports.length})` },
            { id: 'deploy', label: `Deploy & Community (${repoDiscussions.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === t.id
                  ? 'bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff]'
                  : 'text-[#63a0ab] dark:text-[#6698a0] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: MODEL CARD */}
        {tab === 'card' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-8 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1f3b47] dark:border-[#233c44]">
                <div className="flex items-center gap-2 text-xs font-medium">
                  {scanState === 'clean' ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Header &amp; Binary Scan Clean — Never execute unverified pickle weights</span>
                    </span>
                  ) : scanState === 'quarantined' ? (
                    <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                      <ShieldAlert className="w-4 h-4" />
                      <span>Quarantined Artifact Detected — Unsafe downloads blocked</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-4 h-4" />
                      <span>Caution: Verify artifact SHA-256 and inspect scan report before loading</span>
                    </span>
                  )}
                </div>

                {canWrite && (
                  <button
                    type="button"
                    onClick={() => setEditingCard((e) => !e)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{editingCard ? 'Cancel Edit' : 'Edit README.md'}</span>
                  </button>
                )}
              </div>

              {editingCard ? (
                <div className="space-y-3">
                  <textarea
                    rows={14}
                    value={draftReadme}
                    onChange={(e) => setDraftReadme(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={savingCard}
                      onClick={() => void handleSaveModelCard()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingCard ? 'Saving...' : 'Commit README.md'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="prose-sm max-w-none">
                  <MarkdownMessage content={readmeBodyForPreview} />
                </div>
              )}

              <div className="space-y-2 pt-3 border-t border-[#1f3b47] dark:border-[#233c44]">
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Run Locally with Ollama
                </h2>
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0b161d] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                  <code className="text-xs font-mono text-[#8ecdd7] dark:text-[#b4dce2] truncate">
                    {model.ollamaCommand}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyOllama}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:text-[#a4dce6] dark:hover:text-white shrink-0"
                  >
                    {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {activeVersion?.modelfile && (
                <CodeBlock title="Ollama Modelfile" language="Modelfile" code={activeVersion.modelfile} />
              )}
            </div>

            <div className="xl:col-span-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4 text-xs">
              <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee] text-sm">
                Repository Metadata
              </div>
              <dl className="space-y-2.5 divide-y divide-slate-100 dark:divide-[#172a30] tabular-nums">
                <div className="flex justify-between pt-2 first:pt-0">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Model Name</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee] text-right">{model.name || model.slug}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Creator</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.creator || model.namespace}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Version</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.currentVersion || 'v1.0.0'}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Architecture</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.architecture}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Framework</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.framework || 'llama.cpp'}</dd>
                </div>
                <div className="flex justify-between pt-2 gap-3">
                  <dt className="text-[#518994] dark:text-[#6698a0] shrink-0">Supported Tasks</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee] text-right">
                    {(model.supportedTasks && model.supportedTasks.length > 0 ? model.supportedTasks : [model.task]).join(', ')}
                  </dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Parameters</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.parametersB}B</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">File Format</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.fileFormat || 'GGUF'}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Repository Size</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{totalSizeLabel}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Context Window</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.contextLength.toLocaleString()}</dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">License</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                    {model.license}{' '}
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      ({model.licenseStatus || 'verified'})
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between pt-2">
                  <dt className="text-[#518994] dark:text-[#6698a0]">Downloads</dt>
                  <dd className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">{model.downloads.toLocaleString()}</dd>
                </div>
              </dl>
            </div>
          </div>
        )}

        {/* TAB 2: FILES & VERSIONS (HF-COMPATIBLE TREE) */}
        {tab === 'files' && (
          <div className="space-y-6">
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <FolderGit2 className="w-4 h-4 text-[#518994]" />
                  <div className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Hugging Face-Compatible Repository Files
                  </div>
                  <select
                    aria-label="Select model version"
                    value={activeVersion?.tag ?? ''}
                    onChange={(e) => setSelectedVersionTag(e.target.value)}
                    className="px-2.5 py-1 text-xs font-mono bg-[#0f1d26] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
                  >
                    {versions.map((v) => (
                      <option key={v.tag} value={v.tag}>
                        ref: {v.tag} ({v.format})
                      </option>
                    ))}
                  </select>
                </div>

                {canWrite && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewVersion((s) => !s)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Version</span>
                    </button>

                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingArtifact ? 'Scanning & Uploading...' : 'Upload File'}</span>
                      <input
                        type="file"
                        accept=".gguf,.safetensors,.onnx,.bin,.pt,.pth,.ckpt,.pkl,.json,.md,.txt"
                        onChange={(e) => void handleUploadArtifact(e.target.files?.[0])}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </div>

              {showNewVersion && (
                <form
                  onSubmit={(e) => void handleCreateVersion(e)}
                  className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d] dark:bg-[#05080b] grid grid-cols-1 sm:grid-cols-4 gap-3"
                >
                  <input
                    type="text"
                    required
                    placeholder="v1.1.0-q4"
                    value={newVersionTag}
                    onChange={(e) => setNewVersionTag(e.target.value)}
                    className="px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#070c10]"
                  />
                  <select
                    value={newVersionFormat}
                    onChange={(e) => setNewVersionFormat(e.target.value as typeof newVersionFormat)}
                    className="px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#070c10]"
                  >
                    <option value="GGUF">GGUF</option>
                    <option value="Safetensors">Safetensors</option>
                    <option value="ONNX">ONNX</option>
                    <option value="PyTorch">PyTorch</option>
                    <option value="LoRA">LoRA</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Quantization (e.g. q4_K_M)"
                    value={newVersionQuant}
                    onChange={(e) => setNewVersionQuant(e.target.value)}
                    className="px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#070c10]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded"
                  >
                    Create Version Tag
                  </button>
                  <input
                    type="text"
                    placeholder="Release notes..."
                    value={newVersionNotes}
                    onChange={(e) => setNewVersionNotes(e.target.value)}
                    className="sm:col-span-4 px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#070c10]"
                  />
                </form>
              )}

              {activeVersion?.releaseNotes && (
                <div className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                  Release notes ({activeVersion.tag}): {activeVersion.releaseNotes}
                </div>
              )}

              <div className="overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                      <th className="py-2.5 px-3 font-medium">File</th>
                      <th className="py-2.5 px-3 font-medium">Type</th>
                      <th className="py-2.5 px-3 font-medium">SHA-256</th>
                      <th className="py-2.5 px-3 font-medium text-right">Size</th>
                      <th className="py-2.5 px-3 font-medium">Security Scan</th>
                      <th className="py-2.5 px-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] tabular-nums">
                    {artifacts.map((art) => (
                      <Fragment key={art.id}>
                        <tr>
                          <td className="py-2.5 px-3 font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                            <div className="flex items-center gap-1.5">
                              <FileCode2 className="w-3.5 h-3.5 text-[#477983]" />
                              <span>{art.filename}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[#63a0ab] dark:text-[#8cc0c7]">{art.format}</td>
                          <td className="py-2.5 px-3 font-mono text-[#518994] dark:text-[#6698a0]">
                            {art.sha256.slice(0, 12)}...
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right">{formatBytes(art.sizeBytes)}</td>
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedScanId((cur) => (cur === art.id ? null : art.id))
                              }
                              className={`inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline ${
                                art.scanStatus === 'clean'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : art.scanStatus === 'quarantined'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {art.scanStatus === 'clean' ? (
                                <ShieldCheck className="w-3.5 h-3.5" />
                              ) : (
                                <ShieldAlert className="w-3.5 h-3.5" />
                              )}
                              <span className="capitalize">{art.scanStatus}</span>
                            </button>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {art.scanStatus === 'quarantined' ? (
                              <span className="text-red-600 dark:text-red-400 font-medium">Blocked</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDownloadFile(activeVersion.tag, art.filename)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#12232d] dark:hover:bg-[#0d1c22]"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </button>
                            )}
                          </td>
                        </tr>
                        {expandedScanId === art.id && (
                          <tr key={`${art.id}-scan`} className="bg-[#0b161d] dark:bg-[#05080b]/60">
                            <td colSpan={6} className="px-4 py-2.5 text-xs text-[#63a0ab] dark:text-[#8cc0c7]">
                              <div className="font-mono text-[11px] mb-1">
                                Path: {art.relativePath} · Full SHA-256: {art.sha256}
                              </div>
                              <ul className="list-disc pl-4 space-y-0.5">
                                {art.scanFindings.map((f, i) => (
                                  <li key={i}>{f}</li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Quantization Variants &amp; VRAM Compatibility
                </div>
                <select
                  value={gpuBudget}
                  onChange={(e) => setGpuBudget(Number(e.target.value))}
                  aria-label="Target VRAM"
                  className="px-3 py-1.5 text-xs bg-[#0f1d26] dark:bg-[#05080b] border border-[#1f3b47] dark:border-[#2b4850] rounded-md"
                >
                  {GPU_PROFILES.map((g) => (
                    <option key={g.gb} value={g.gb}>
                      Target: {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                      <th className="py-2.5 px-3 font-medium">Tag</th>
                      <th className="py-2.5 px-3 font-medium">Format</th>
                      <th className="py-2.5 px-3 font-medium text-right">Size</th>
                      <th className="py-2.5 px-3 font-medium text-right">Est. VRAM</th>
                      <th className="py-2.5 px-3 font-medium">Fit Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] tabular-nums">
                    {model.quantizations.map((q) => {
                      const fits = q.vramRequiredGb <= gpuBudget;
                      return (
                        <tr key={q.tag}>
                          <td className="py-2.5 px-3 font-mono font-medium">{q.tag}</td>
                          <td className="py-2.5 px-3">{q.format} ({q.bits})</td>
                          <td className="py-2.5 px-3 font-mono text-right">{q.sizeGb.toFixed(2)} GB</td>
                          <td className="py-2.5 px-3 font-mono text-right">{q.vramRequiredGb.toFixed(2)} GB</td>
                          <td className="py-2.5 px-3">
                            <span className={fits ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400'}>
                              {fits ? 'Fits on GPU' : 'Needs CPU offload'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PERMISSIONS & LICENSE */}
        {tab === 'governance' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Access Permissions &amp; Visibility
                </h2>
                <span className="text-xs font-mono text-[#518994] capitalize">
                  {model.visibility ?? 'public'}
                </span>
              </div>

              {canWrite && (
                <div className="grid grid-cols-2 gap-2">
                  {(['public', 'private'] as const).map((vis) => (
                    <button
                      key={vis}
                      type="button"
                      onClick={() => void handleVisibilityChange(vis)}
                      className={`px-3 py-2 text-xs font-medium rounded-md border capitalize ${
                        (model.visibility ?? 'public') === vis
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-[#12232d] dark:text-[#a4dce6]'
                          : 'border-[#1f3b47] dark:border-[#2b4850] text-[#63a0ab] dark:text-[#8cc0c7]'
                      }`}
                    >
                      {vis} Repository
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={(e) => void handleGrantPermission(e)} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Collaborator handle (e.g. m_chen_infra)"
                  value={collabUser}
                  onChange={(e) => setCollabUser(e.target.value)}
                  className="flex-1 px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                />
                <select
                  value={collabPerm}
                  onChange={(e) => setCollabPerm(e.target.value as RepoPermissionLevel)}
                  className="px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  <option value="read">read</option>
                  <option value="write">write</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded"
                >
                  Grant
                </button>
              </form>

              <div className="divide-y divide-slate-200 dark:divide-[#172a30] border border-[#1f3b47] dark:border-[#233c44] rounded-md text-xs">
                <div className="p-3 flex justify-between">
                  <span className="font-mono font-medium">@{model.owner || model.namespace}</span>
                  <span className="text-[#518994]">owner / admin</span>
                </div>
                {(model.permissions ?? []).map((p) => (
                  <div key={p.user} className="p-3 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-medium">@{p.user}</span>
                      <span className="ml-2 text-[#518994]">({p.permission})</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokePermission(p.user)}
                      className="text-[#477983] hover:text-red-500"
                      aria-label={`Revoke access for ${p.user}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Publish &amp; Verify Model License
                </h2>
                <span
                  className={`text-xs font-medium ${
                    model.licenseStatus === 'verified'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {model.licenseStatus || 'verified'}
                </span>
              </div>

              {model.licenseNotes && (
                <div className="p-3 text-xs rounded-md border border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#63a0ab] dark:text-[#8cc0c7]">
                  {model.licenseNotes}
                </div>
              )}

              <form onSubmit={(e) => void handleVerifyLicense(e)} className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">SPDX or Custom License Identifier</span>
                  <input
                    type="text"
                    list="spdx-license-list"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                  <datalist id="spdx-license-list">
                    {SPDX_OPTIONS.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </label>

                <label className="flex items-center gap-2 text-xs text-[#63a0ab] dark:text-[#8cc0c7]">
                  <input
                    type="checkbox"
                    checked={attestCustomLicense}
                    onChange={(e) => setAttestCustomLicense(e.target.checked)}
                  />
                  <span>I attest legal distribution rights if using a non-SPDX custom license</span>
                </label>

                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                >
                  Verify &amp; Publish License
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB 4: SAFETY & ABUSE REPORTS */}
        {tab === 'safety' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={(e) => void handleSubmitReport(e)}
              className="lg:col-span-6 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
            >
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Report Inappropriate or Unsafe Upload
              </h2>
              <p className="text-xs text-[#518994] dark:text-[#6698a0]">
                Flag suspected malicious pickle payloads, trojaned adapters, license infringement, or harmful content for moderation review.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Issue Category</span>
                  <select
                    value={reportCategory}
                    onChange={(e) => setReportCategory(e.target.value as HubSafetyReport['category'])}
                    className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  >
                    <option value="malware">Malware / Arbitrary Code Payload</option>
                    <option value="unsafe_weights">Unsafe Weights / Unverified Pickle</option>
                    <option value="license_violation">License / Copyright Violation</option>
                    <option value="misleading_card">Misleading Model Card</option>
                    <option value="inappropriate_content">Inappropriate Content</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Severity</span>
                  <select
                    value={reportSeverity}
                    onChange={(e) => setReportSeverity(e.target.value as HubSafetyReport['severity'])}
                    className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical (Auto-Flag Repo)</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Affected Filename (optional)</span>
                <input
                  type="text"
                  placeholder="weights.pt"
                  value={reportArtifact}
                  onChange={(e) => setReportArtifact(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Evidence / Reason</span>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe suspicious pickle opcodes, mismatched SHA-256, or policy concerns..."
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <button
                type="submit"
                disabled={submittingReport}
                className="px-4 py-2 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                {submittingReport ? 'Submitting Report...' : 'Submit Safety Report'}
              </button>
            </form>

            <div className="lg:col-span-6 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Security &amp; Moderation Log
              </h2>
              {reports.length === 0 ? (
                <div className="text-xs text-[#518994] dark:text-[#6698a0] py-4">
                  No safety or abuse reports filed against this repository.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#172a30] text-xs">
                  {reports.map((rep) => (
                    <div key={rep.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-red-600 dark:text-red-400 uppercase font-semibold">
                          {rep.severity} · {rep.category}
                        </span>
                        <span className="text-[#518994] capitalize">{rep.status}</span>
                      </div>
                      <div className="text-[#8ecdd7] dark:text-[#b4dce2]">{rep.reason}</div>
                      <div className="text-[#518994] text-[11px]">
                        Reported by @{rep.reporter}
                        {rep.artifactFilename ? ` · File: ${rep.artifactFilename}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: DEPLOY & COMMUNITY */}
        {tab === 'deploy' && (
          <div className="space-y-6">
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    Provision Dedicated Inference Endpoint
                  </h2>
                  <p className="text-xs text-[#518994] dark:text-[#6698a0] mt-1">
                    Deploys `{model.namespace}/{model.slug}` to the managed Ollama or vLLM pool with OpenAI `/v1` routing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleQuickDeploy}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>Provision Endpoint</span>
                </button>
              </div>
              {deployMessage && (
                <div className="p-3 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                  <span>{deployMessage}</span>
                  <button
                    type="button"
                    onClick={() => navigate('/deployments')}
                    className="font-medium underline"
                  >
                    Open Deployments
                  </button>
                </div>
              )}
              <CodeBlock
                title="OpenAI-Compatible Inference Request"
                language="Python"
                code={`from openai import OpenAI

client = OpenAI(base_url="https://api.openforge.dev/v1", api_key="of_live_...")
res = client.chat.completions.create(
    model="${model.namespace}/${model.slug}:${model.quantizations[0]?.tag ?? 'q4_K_M'}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(res.choices[0].message.content)`}
              />
            </div>

            <div className="space-y-4">
              <form
                onSubmit={handlePostDiscussion}
                className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 flex gap-3"
              >
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={`Start a discussion or PR on ${model.slug}...`}
                  className="flex-1 px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md whitespace-nowrap"
                >
                  Post Thread
                </button>
              </form>

              {repoDiscussions.length > 0 && (
                <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30]">
                  {repoDiscussions.map((d) => (
                    <div key={d.id} className="p-4 space-y-1">
                      <div className="text-xs text-[#518994] dark:text-[#6698a0]">
                        {d.type} · @{d.author} · {d.updatedAt}
                      </div>
                      <div className="text-sm font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                        {d.title}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
