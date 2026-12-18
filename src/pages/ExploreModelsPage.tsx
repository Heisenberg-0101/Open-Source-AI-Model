import { useMemo, useState } from 'react';
import { Bookmark, RefreshCw, RotateCcw, Search, Star } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { formatContextShort, getProviderAccent, ModelCard } from '../components/ui/ModelCard';
import { EmptyState, LoadingSkeleton } from '../components/ui/States';
import { formatBytes } from '../lib/hubClient';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

const MODALITIES = [
  { id: 'chat', label: 'Chat / Text' },
  { id: 'code', label: 'Code' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'vision', label: 'Multimodal' },
  { id: 'embedding', label: 'Embedding' },
] as const;

const CAPABILITY_FILTERS = [
  'GGUF',
  'Safetensors',
  'ONNX',
  'PyTorch',
  'LoRA',
  'tool-calling',
  'summarization',
] as const;

export function ExploreModelsPage() {
  const { navigate } = useRouter();
  const {
    models,
    hubLoading,
    storageQuota,
    refreshHub,
    starredIds,
    toggleStar,
    bookmarkedIds,
    toggleBookmark,
  } = usePlatform();

  const [query, setQuery] = useState('');
  const [selectedNamespaces, setSelectedNamespaces] = useState<string[]>([]);
  const [selectedTasks, setSelectedTasks] = useState<string[]>([]);
  const [selectedCapability, setSelectedCapability] = useState<string>('all');
  const [maxParamsB, setMaxParamsB] = useState<number>(100);
  const [minContext, setMinContext] = useState<number>(0);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'featured' | 'downloads' | 'stars' | 'params' | 'recent'>(
    'featured'
  );

  const namespaceCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of models) {
      map.set(m.namespace, (map.get(m.namespace) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [models]);

  const featuredModels = useMemo(() => {
    return [...models]
      .sort((a, b) => b.stars + b.downloads / 1000 - (a.stars + a.downloads / 1000))
      .slice(0, 4);
  }, [models]);

  const toggleNamespace = (ns: string) => {
    setSelectedNamespaces((prev) =>
      prev.includes(ns) ? prev.filter((item) => item !== ns) : [...prev, ns]
    );
  };

  const toggleTask = (taskId: string) => {
    setSelectedTasks((prev) =>
      prev.includes(taskId) ? prev.filter((item) => item !== taskId) : [...prev, taskId]
    );
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models
      .filter((m) => {
        if (bookmarkedOnly && !bookmarkedIds.includes(m.id)) return false;
        if (selectedNamespaces.length > 0 && !selectedNamespaces.includes(m.namespace)) {
          return false;
        }
        if (selectedTasks.length > 0) {
          const modelTasks = [m.task, ...(m.supportedTasks ?? [])];
          if (!selectedTasks.some((t) => modelTasks.includes(t as typeof m.task))) {
            return false;
          }
        }
        if (selectedCapability !== 'all') {
          const matchesFormat =
            m.fileFormat === selectedCapability ||
            m.quantizations.some((quant) => quant.format === selectedCapability);
          const matchesTask =
            m.task === selectedCapability ||
            (m.supportedTasks ?? []).includes(selectedCapability as typeof m.task);
          if (!matchesFormat && !matchesTask) return false;
        }
        if (maxParamsB < 100 && m.parametersB > maxParamsB) return false;
        if (minContext > 0 && m.contextLength < minContext) return false;

        if (!q) return true;
        return (
          `${m.namespace}/${m.slug}`.toLowerCase().includes(q) ||
          (m.name ?? '').toLowerCase().includes(q) ||
          (m.creator ?? '').toLowerCase().includes(q) ||
          m.architecture.toLowerCase().includes(q) ||
          (m.framework ?? '').toLowerCase().includes(q) ||
          m.license.toLowerCase().includes(q) ||
          m.task.toLowerCase().includes(q) ||
          m.summary.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'featured') {
          return b.stars + b.downloads / 1000 - (a.stars + a.downloads / 1000);
        }
        if (sortBy === 'downloads') return b.downloads - a.downloads;
        if (sortBy === 'stars') return b.stars - a.stars;
        if (sortBy === 'params') return b.parametersB - a.parametersB;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
  }, [
    models,
    query,
    selectedNamespaces,
    selectedTasks,
    selectedCapability,
    maxParamsB,
    minContext,
    bookmarkedOnly,
    bookmarkedIds,
    sortBy,
  ]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    selectedNamespaces.length > 0 ||
    selectedTasks.length > 0 ||
    selectedCapability !== 'all' ||
    maxParamsB < 100 ||
    minContext > 0 ||
    bookmarkedOnly;

  const resetFilters = () => {
    setQuery('');
    setSelectedNamespaces([]);
    setSelectedTasks([]);
    setSelectedCapability('all');
    setMaxParamsB(100);
    setMinContext(0);
    setBookmarkedOnly(false);
  };

  return (
    <AppShell
      breadcrumb="Models"
      primaryAction={{ label: 'Upload Model', onClick: () => navigate('/upload') }}
    >
      <div className="space-y-6">
        {/* Page Heading */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
                Models
              </h1>
              <span className="text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                {models.length} repositories
              </span>
            </div>
            <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
              Browse and compare open-weights models, local Ollama checkpoints, and verified inference artifacts.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {storageQuota && (
              <div className="hidden sm:block text-right text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                Storage:{' '}
                <span className="font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                  {formatBytes(storageQuota.usedBytes)}
                </span>{' '}
                / {formatBytes(storageQuota.quotaBytes)}
              </div>
            )}
            <button
              type="button"
              onClick={() => void refreshHub()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22] transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${hubLoading ? 'animate-spin' : ''}`} />
              <span>Sync Hub</span>
            </button>
          </div>
        </div>

        {/* Full-Width Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#477983] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models by name, creator, architecture, framework, or capability..."
            className="w-full h-11 pl-10 pr-4 text-sm bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] text-[#a4dce6] dark:text-[#8fe3ee] placeholder:text-[#477983] dark:placeholder:text-[#518994] focus:outline-none focus:border-slate-400 dark:focus:border-slate-600 transition-colors"
          />
        </div>

        {/* Left Filter Rail + Right Catalog Grid */}
        <div className="flex flex-col lg:flex-row gap-7 items-start">
          {/* Faceted Filter Sidebar */}
          <aside className="w-full lg:w-[228px] shrink-0 space-y-5 lg:border-r lg:border-[#1f3b47] lg:dark:border-[#1c3239] lg:pr-5">
            <div className="space-y-2">
              <label
                htmlFor="model-sort-select"
                className="block text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]"
              >
                Sort By
              </label>
              <select
                id="model-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="w-full px-3 py-2 text-xs bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] text-[#8ecdd7] dark:text-[#b4dce2] focus:outline-none focus:border-slate-400 dark:focus:border-slate-600"
              >
                <option value="featured">Featured First</option>
                <option value="downloads">Most Pulled</option>
                <option value="stars">Most Starred</option>
                <option value="params">Parameter Count</option>
                <option value="recent">Recently Updated</option>
              </select>
            </div>

            {/* Provider / Namespace Checkboxes */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]">
                Provider / Namespace
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {namespaceCounts.map(([ns, count]) => {
                  const checked = selectedNamespaces.includes(ns);
                  const accent = getProviderAccent(ns);
                  return (
                    <button
                      key={ns}
                      type="button"
                      onClick={() => toggleNamespace(ns)}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
                        checked
                          ? 'bg-[#12232d] dark:bg-[#0d1c22]/80 text-[#a4dce6] dark:text-[#a5f3fc] font-medium'
                          : 'text-[#63a0ab] dark:text-[#6698a0] hover:bg-[#12232d]/70 dark:hover:bg-[#0a1318]/70 hover:text-[#a4dce6] dark:hover:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-slate-900 border-slate-900 dark:bg-[#12232d] dark:border-slate-100'
                              : 'border-[#254654] dark:border-[#2b4850]'
                          }`}
                        >
                          {checked && (
                            <span className="w-1.5 h-1.5 rounded-[1px] bg-[#0f1d26] dark:bg-[#05080b]" />
                          )}
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full text-[9px] font-semibold flex items-center justify-center shrink-0 ${accent.bg}`}
                        >
                          {accent.letter}
                        </span>
                        <span className="truncate">{ns}</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#477983] dark:text-[#a5f3fc]0">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Modality / Task Checkboxes */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]">
                Modality
              </div>
              <div className="space-y-1.5">
                {MODALITIES.map((mod) => {
                  const checked = selectedTasks.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleTask(mod.id)}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
                        checked
                          ? 'bg-[#12232d] dark:bg-[#0d1c22]/80 text-[#a4dce6] dark:text-[#a5f3fc] font-medium'
                          : 'text-[#63a0ab] dark:text-[#6698a0] hover:bg-[#12232d]/70 dark:hover:bg-[#0a1318]/70 hover:text-[#a4dce6] dark:hover:text-slate-200'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-slate-900 border-slate-900 dark:bg-[#12232d] dark:border-slate-100'
                            : 'border-[#254654] dark:border-[#2b4850]'
                        }`}
                      >
                        {checked && (
                          <span className="w-1.5 h-1.5 rounded-[1px] bg-[#0f1d26] dark:bg-[#05080b]" />
                        )}
                      </span>
                      <span>{mod.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Format & Capabilities Filter Buttons */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]">
                Capabilities &amp; Format
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAPABILITY_FILTERS.map((cap) => {
                  const active = selectedCapability === cap;
                  return (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => setSelectedCapability(active ? 'all' : cap)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-[#12232d] dark:text-[#b8e8f0] dark:border-slate-100'
                          : 'bg-[#0f1d26] dark:bg-[#070c10] border-[#1f3b47] dark:border-[#233c44] text-[#63a0ab] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100 hover:border-[#254654] dark:hover:border-slate-700'
                      }`}
                    >
                      {cap}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Max Parameters Slider */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]">
                <span>Max Parameters</span>
                <span className="font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {maxParamsB >= 100 ? 'Any' : `${maxParamsB}B`}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={100}
                value={maxParamsB}
                onChange={(e) => setMaxParamsB(Number(e.target.value))}
                aria-label="Maximum parameter count in billions"
                className="w-full accent-slate-900 dark:accent-slate-100 cursor-pointer"
              />
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#477983] dark:text-[#a5f3fc]0">
                <span>1B</span>
                <span>{maxParamsB >= 100 ? '100B+' : `${maxParamsB}B`}</span>
                <span>100B+</span>
              </div>
            </div>

            {/* Min Context Window */}
            <div className="space-y-2">
              <label
                htmlFor="min-ctx-select"
                className="block text-[11px] font-medium tracking-wider uppercase text-[#518994] dark:text-[#6698a0]"
              >
                Min Context Window
              </label>
              <select
                id="min-ctx-select"
                value={minContext}
                onChange={(e) => setMinContext(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] text-[#8ecdd7] dark:text-[#b4dce2] focus:outline-none focus:border-slate-400 dark:focus:border-slate-600"
              >
                <option value={0}>Any</option>
                <option value={8192}>8K+ tokens</option>
                <option value={32768}>32K+ tokens</option>
                <option value={65536}>64K+ tokens</option>
                <option value={131072}>128K+ tokens</option>
              </select>
            </div>

            <div className="pt-1 space-y-2">
              <button
                type="button"
                onClick={() => setBookmarkedOnly((b) => !b)}
                className={`w-full inline-flex items-center justify-between px-3 py-2 text-xs font-medium rounded-[2px] border transition-colors ${
                  bookmarkedOnly
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-[#12232d] dark:text-[#b8e8f0]'
                    : 'border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0a1318]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Bookmark className={`w-3.5 h-3.5 ${bookmarkedOnly ? 'fill-current' : ''}`} />
                  <span>Bookmarked Only</span>
                </span>
                <span className="font-mono tabular-nums">{bookmarkedIds.length}</span>
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs text-[#518994] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset all filters</span>
                </button>
              )}
            </div>
          </aside>

          {/* Main Catalog Viewport */}
          <div className="flex-1 min-w-0 space-y-6">
            {/* Featured Models Row */}
            {featuredModels.length > 0 && !hasActiveFilters && (
              <section className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#8ecdd7] dark:text-[#b4dce2]">
                  <Star className="w-3.5 h-3.5 fill-current text-[#a4dce6] dark:text-[#8fe3ee]" />
                  <span>Featured Models</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  {featuredModels.map((m) => {
                    const accent = getProviderAccent(m.namespace);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => navigate(`/models/${m.namespace}/${m.slug}`)}
                        className="flex items-center gap-3 p-3 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#070c10] hover:border-[#254654] dark:hover:border-slate-700 text-left transition-colors min-w-0"
                      >
                        <span
                          className={`w-8 h-8 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${accent.bg}`}
                        >
                          {accent.letter}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                            {m.name || m.slug}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0] truncate">
                            {m.parametersB}B · {formatContextShort(m.contextLength)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Grid Header + Cards */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-xs font-medium text-[#518994] dark:text-[#6698a0] tabular-nums">
                  {hasActiveFilters
                    ? `Showing ${filtered.length} of ${models.length} models`
                    : `All ${filtered.length} models`}
                </h2>
              </div>

              {hubLoading && models.length === 0 ? (
                <LoadingSkeleton rows={5} />
              ) : filtered.length === 0 ? (
                <EmptyState
                  title="No models match your filters"
                  description="Clear the search input or reset provider, modality, parameter ceiling, and context window filters."
                  actionLabel="Reset Filters"
                  onAction={resetFilters}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {filtered.map((model) => (
                    <ModelCard
                      key={model.id}
                      model={model}
                      starred={starredIds.includes(model.id)}
                      onToggleStar={toggleStar}
                      bookmarked={bookmarkedIds.includes(model.id)}
                      onToggleBookmark={toggleBookmark}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
