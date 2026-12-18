import { AlertCircle, FolderOpen } from 'lucide-react';

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30] animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="p-4 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="h-4 w-48 bg-[#162b36] dark:bg-[#0d1c22] rounded" />
            <div className="h-3 w-72 bg-[#12232d] dark:bg-[#0d1c22]/60 rounded" />
          </div>
          <div className="h-7 w-20 bg-[#162b36] dark:bg-[#0d1c22] rounded" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-10 text-center space-y-3">
      <FolderOpen className="w-6 h-6 text-[#477983] mx-auto" />
      <div className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">{title}</div>
      <p className="text-xs text-[#518994] dark:text-[#6698a0] max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <div className="pt-2">
          <button
            type="button"
            onClick={onAction}
            className="px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] transition-colors"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 rounded-[2px] p-4 flex items-center justify-between gap-4">
      <div className="flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="leading-relaxed">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium border border-red-300 dark:border-red-800 rounded text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40 shrink-0"
        >
          Retry
        </button>
      )}
    </div>
  );
}
