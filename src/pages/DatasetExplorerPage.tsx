import { FormEvent, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Search, Upload } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { DatasetsFineTuningView } from '../components/DatasetsFineTuningView';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';
import { createStudioDataset, DatasetFormat, uploadDatasetFile } from '../lib/studioClient';

export function DatasetExplorerPage() {
  const { navigate } = useRouter();
  const {
    user,
    models,
    studioDatasets,
    studioJobs,
    workerStatus,
    refreshStudio,
    refreshHub,
  } = usePlatform();

  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<'all' | DatasetFormat>('all');
  const [showAddForm, setShowAddForm] = useState(false);

  const [namespace, setNamespace] = useState(user?.handle || 'openforge');
  const [slug, setSlug] = useState('');
  const [format, setFormat] = useState<DatasetFormat>('JSONL');
  const [license, setLicense] = useState('Apache-2.0');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [description, setDescription] = useState('');
  const [versionTag, setVersionTag] = useState('v1.0.0');
  const [initialFile, setInitialFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const actor = useMemo(
    () => (user ? { handle: user.handle, role: user.role } : null),
    [user]
  );

  const filteredDatasets = useMemo(
    () =>
      studioDatasets.filter((d) => {
        const matchesFormat = formatFilter === 'all' || d.format === formatFilter;
        const q = search.trim().toLowerCase();
        const matchesQuery =
          !q ||
          `${d.namespace}/${d.slug} ${d.description} ${d.license}`.toLowerCase().includes(q);
        return matchesFormat && matchesQuery;
      }),
    [studioDatasets, formatFilter, search]
  );

  const handleCreateDataset = async (e: FormEvent) => {
    e.preventDefault();
    const cleanNs = (namespace.trim() || user?.handle || 'openforge').replace(/\s+/g, '-');
    const cleanSlug = slug.trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleanSlug) return;

    setCreating(true);
    setFormFeedback(null);
    try {
      const created = await createStudioDataset(
        {
          namespace: cleanNs,
          slug: cleanSlug,
          format,
          license,
          visibility,
          description: description.trim(),
          versionTag: versionTag.trim() || 'v1.0.0',
        },
        actor
      );

      if (initialFile) {
        await uploadDatasetFile(
          created.dataset.namespace,
          created.dataset.slug,
          created.dataset.currentVersion,
          initialFile,
          actor
        );
      }

      await refreshStudio();
      setSlug('');
      setDescription('');
      setInitialFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowAddForm(false);
      setFormFeedback({
        type: 'ok',
        text: `Created dataset repository ${created.dataset.id}@${created.dataset.currentVersion}.`,
      });
    } catch (err) {
      setFormFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create dataset repository.',
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell
      breadcrumb="Datasets & Fine-Tuning Studio"
      primaryAction={{
        label: showAddForm ? 'Close Form' : 'New Dataset Repo',
        onClick: () => setShowAddForm((v) => !v),
      }}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
              Dataset &amp; Model Fine-Tuning Studio
            </h1>
            <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
              Manage versioned CSV, JSONL, and Parquet datasets, run schema validation, and execute controlled PyTorch LoRA jobs on real compute workers.
            </p>
          </div>
        </div>

        {formFeedback && (
          <div
            className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
              formFeedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
            }`}
          >
            {formFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{formFeedback.text}</span>
          </div>
        )}

        {showAddForm && (
          <form
            onSubmit={(e) => void handleCreateDataset(e)}
            className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Create Dataset Repository
              </h2>
              <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                CSV · JSONL · Parquet
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Namespace</span>
                <input
                  type="text"
                  required
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Dataset Slug</span>
                <input
                  type="text"
                  required
                  placeholder="code-review-instruct"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Format</span>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as DatasetFormat)}
                  className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                >
                  <option value="JSONL">JSONL</option>
                  <option value="CSV">CSV</option>
                  <option value="Parquet">Parquet</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Version Tag</span>
                <input
                  type="text"
                  value={versionTag}
                  onChange={(e) => setVersionTag(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">License</span>
                <input
                  type="text"
                  value={license}
                  onChange={(e) => setLicense(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Visibility</span>
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
                  className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                >
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <label className="md:col-span-6 block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Description</span>
                <input
                  type="text"
                  placeholder="Instruction-response split for domain fine-tuning"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                />
              </label>

              <label className="md:col-span-4 block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                  Initial Dataset File (Optional .csv, .jsonl, .parquet)
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.jsonl,.ndjson,.parquet"
                  onChange={(e) => setInitialFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-[#63a0ab] dark:text-[#8cc0c7] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-[#1f3b47] dark:file:border-slate-700 file:text-xs file:bg-[#0b161d] dark:file:bg-slate-800 file:text-[#78b8c3] dark:file:text-slate-200"
                />
              </label>

              <div className="md:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={creating || !slug.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-50"
                >
                  {initialFile ? <Upload className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{creating ? 'Creating…' : 'Create Repo'}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#477983] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter dataset repositories..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md text-[#a4dce6] dark:text-[#8fe3ee]"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
            {(['all', 'Parquet', 'JSONL', 'CSV'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`px-2.5 py-1 text-xs font-medium rounded ${
                  formatFilter === fmt
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#518994] dark:text-[#6698a0]'
                }`}
              >
                {fmt === 'all' ? 'All Formats' : fmt}
              </button>
            ))}
          </div>
        </div>

        <DatasetsFineTuningView
          datasets={filteredDatasets}
          jobs={studioJobs}
          models={models}
          workerStatus={workerStatus}
          actor={actor}
          onRefreshStudio={refreshStudio}
          onRefreshHub={refreshHub}
          onOpenModelRepo={(ns, s) => navigate(`/models/${ns}/${s}`)}
        />
      </div>
    </AppShell>
  );
}
