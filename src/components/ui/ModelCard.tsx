import {
  AlertTriangle,
  Bookmark,
  ChevronRight,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { HubModel } from '../../data/platformData';
import { formatBytes } from '../../lib/hubClient';
import { useRouter } from '../../lib/router';

interface ModelCardProps {
  model: HubModel;
  starred: boolean;
  onToggleStar: (id: string) => void;
  bookmarked?: boolean;
  onToggleBookmark?: (id: string) => void;
}

export function getProviderAccent(namespace: string): {
  bg: string;
  letter: string;
} {
  const ns = namespace.toLowerCase();
  const letter = (namespace.trim()[0] || 'M').toUpperCase();
  if (ns.includes('openforge') || ns.includes('nvidia') || ns.includes('qwen')) {
    return { bg: 'bg-emerald-700 text-[#e0f9fc]', letter };
  }
  if (ns.includes('meta') || ns.includes('google') || ns.includes('nomic') || ns.includes('snowflake')) {
    return { bg: 'bg-sky-700 text-[#e0f9fc]', letter };
  }
  if (ns.includes('mistral') || ns.includes('huggingface') || ns.includes('databricks')) {
    return { bg: 'bg-amber-700 text-[#fef3c7]', letter };
  }
  if (ns.includes('deepseek') || ns.includes('nous') || ns.includes('cohere')) {
    return { bg: 'bg-violet-700 text-[#ede9fe]', letter };
  }
  if (ns.includes('microsoft') || ns.includes('ibm') || ns.includes('allenai')) {
    return { bg: 'bg-cyan-700 text-[#e0f9fc]', letter };
  }
  return { bg: 'bg-teal-800 text-[#ccfbf1]', letter };
}

export function formatContextShort(ctx: number): string {
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(1).replace(/\.0$/, '')}M ctx`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K ctx`;
  return `${ctx} ctx`;
}

export function formatPullsCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function ModelCard({
  model,
  starred,
  onToggleStar,
  bookmarked = false,
  onToggleBookmark,
}: ModelCardProps) {
  const { navigate } = useRouter();
  const detailPath = `/models/${model.namespace}/${model.slug}`;

  const primaryQuant = model.quantizations?.[0];
  const sizeLabel =
    model.totalSizeBytes && model.totalSizeBytes > 0
      ? formatBytes(model.totalSizeBytes)
      : primaryQuant
        ? `${primaryQuant.sizeGb.toFixed(1)} GB`
        : '—';

  const scanState = model.scanStatus ?? (model.verifiedScan ? 'clean' : 'flagged');
  const accent = getProviderAccent(model.namespace);
  const capabilities = Array.from(
    new Set([
      ...(model.supportedTasks && model.supportedTasks.length > 0
        ? model.supportedTasks
        : [model.task]),
      model.fileFormat ?? primaryQuant?.format ?? 'GGUF',
    ])
  ).slice(0, 3);

  const capabilityColors = [
    'text-sky-600 dark:text-sky-400',
    'text-emerald-600 dark:text-emerald-400',
    'text-amber-600 dark:text-amber-400',
  ];

  return (
    <article
      onClick={() => navigate(detailPath)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') navigate(detailPath);
      }}
      className="group border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 flex flex-col justify-between gap-3.5 hover:border-[#254654] dark:hover:border-slate-700 transition-colors cursor-pointer"
    >
      <div className="space-y-2.5">
        {/* Provider & Actions Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${accent.bg}`}
            >
              {accent.letter}
            </span>
            <span className="text-xs font-medium text-[#63a0ab] dark:text-[#6698a0] truncate">
              {model.creator || model.namespace}
            </span>
            {model.visibility === 'private' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                <Lock className="w-3 h-3" />
                Private
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStar(model.id);
              }}
              aria-label={`Star ${model.namespace}/${model.slug}`}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors ${
                starred
                  ? 'text-amber-600 dark:text-amber-300'
                  : 'text-[#518994] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100'
              }`}
            >
              <Star className={`w-3 h-3 ${starred ? 'fill-current' : ''}`} />
              <span>{formatPullsCompact(model.stars)}</span>
            </button>
            {onToggleBookmark && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBookmark(model.id);
                }}
                aria-label={`Bookmark ${model.namespace}/${model.slug}`}
                title={bookmarked ? 'Remove bookmark' : 'Bookmark model'}
                className={`p-1 rounded transition-colors ${
                  bookmarked
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-[#477983] hover:text-[#a4dce6] dark:hover:text-slate-100'
                }`}
              >
                <Bookmark className={`w-3.5 h-3.5 ${bookmarked ? 'fill-current' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Title & Summary */}
        <div>
          <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#a5f3fc] truncate group-hover:text-sky-600 dark:group-hover:text-white transition-colors">
            {model.name || model.slug}
          </h3>
          <p className="mt-1 text-xs text-[#518994] dark:text-[#6698a0] leading-relaxed line-clamp-2">
            {model.summary}
          </p>
        </div>

        {/* Context & Modality Specs */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
          <span>{formatContextShort(model.contextLength)}</span>
          <span aria-hidden="true">·</span>
          <span className="capitalize">{model.task}</span>
          <span aria-hidden="true">·</span>
          <span>{model.parametersB}B</span>
        </div>

        {/* Format, Size & Pulls */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[#78b8c3] dark:text-[#8cc0c7]">
          <span>{model.fileFormat ?? primaryQuant?.format ?? 'GGUF'}</span>
          <span className="text-[#477983] dark:text-[#63a0ab]">{sizeLabel}</span>
          <span aria-hidden="true" className="text-[#477983] dark:text-[#63a0ab]">
            ·
          </span>
          <span>{formatPullsCompact(model.downloads)} pulls</span>
        </div>

        {/* Scan & Architecture Status */}
        <div className="flex items-center gap-2 text-xs tabular-nums">
          {scanState === 'clean' ? (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified
            </span>
          ) : scanState === 'quarantined' ? (
            <span className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400">
              <ShieldAlert className="w-3.5 h-3.5" />
              Quarantined
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5" />
              Caution
            </span>
          )}
          <span aria-hidden="true" className="text-[#477983] dark:text-[#63a0ab]">
            ·
          </span>
          <span className="font-mono text-[#518994] dark:text-[#6698a0] truncate">
            {model.architecture} · {model.license}
          </span>
        </div>

        {/* Unboxed Capabilities Row */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono">
          {capabilities.map((cap, i) => (
            <span key={cap} className={capabilityColors[i % capabilityColors.length]}>
              {cap}
            </span>
          ))}
        </div>
      </div>

      {/* Card Footer */}
      <div className="pt-2.5 border-t border-[#1f3b47] dark:border-[#1c3239] flex items-center justify-between text-xs text-[#518994] dark:text-[#6698a0] group-hover:text-[#a4dce6] dark:group-hover:text-[#a5f3fc] transition-colors">
        <span className="font-medium">View Details</span>
        <ChevronRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
      </div>
    </article>
  );
}
