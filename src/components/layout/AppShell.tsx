import { ReactNode, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Compass,
  Cpu,
  Database,
  FileCode2,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Rocket,
  Search,
  Settings,
  Sun,
  TerminalSquare,
  Upload,
  User,
  X,
} from 'lucide-react';
import { NavLink, useRouter } from '../../lib/router';
import { usePlatform } from '../../lib/store';

interface AppShellProps {
  breadcrumb: string;
  primaryAction?: {
    label: string;
    onClick: () => void;
  };
  children: ReactNode;
}

const PRIMARY_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/models', label: 'Model Hub', icon: Boxes },
  { to: '/playground', label: 'AI Playground', icon: TerminalSquare },
  { to: '/prompts', label: 'Prompt Studio', icon: FileCode2 },
  { to: '/datasets', label: 'Datasets & LoRA', icon: Database },
  { to: '/ollama', label: 'Ollama Runtime', icon: Cpu },
  { to: '/deployments', label: 'Deployments', icon: Rocket },
  { to: '/docs', label: 'API Docs', icon: BookOpen },
  { to: '/community', label: 'Community', icon: MessageSquare },
];

const ACCOUNT_NAV = [
  { to: '/settings/api-keys', label: 'API Keys', icon: KeyRound },
  { to: '/upload', label: 'Upload Model', icon: Upload },
  { to: '/profile', label: 'Profile', icon: Settings },
  { to: '/overview', label: 'Overview', icon: Compass },
];

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function AppShell({ breadcrumb, primaryAction, children }: AppShellProps) {
  const { pathname, navigate } = useRouter();
  const {
    darkMode,
    toggleTheme,
    user,
    signOut,
    tenantQuota,
    models,
    datasets,
    prompts,
    managedDeployments,
  } = usePlatform();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isActive = (to: string) => {
    if (to === '/dashboard') {
      return pathname === '/' || pathname === '/dashboard';
    }
    if (to === '/models') {
      return pathname === '/models' || pathname.startsWith('/models/');
    }
    return pathname === to;
  };

  const tokensUsed = tenantQuota?.usage.tokens30d ?? 0;
  const monthlyLimit = tenantQuota?.quota.monthlyTokenLimit ?? 1_000_000;
  const usagePct =
    monthlyLimit > 0 ? Math.min(100, Math.round((tokensUsed / monthlyLimit) * 100)) : 0;

  const commandResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const items: Array<{ id: string; title: string; subtitle: string; to: string; kind: string }> = [];

    for (const m of models) {
      const label = `${m.namespace}/${m.slug}`;
      if (!q || `${label} ${m.name ?? ''} ${m.architecture} ${m.task}`.toLowerCase().includes(q)) {
        items.push({
          id: `model-${m.id}`,
          title: m.name || label,
          subtitle: `${label} · ${m.parametersB}B · ${m.task}`,
          to: `/models/${m.namespace}/${m.slug}`,
          kind: 'MODEL',
        });
      }
    }

    for (const d of datasets) {
      const label = `${d.namespace}/${d.slug}`;
      if (!q || `${label} ${d.format}`.toLowerCase().includes(q)) {
        items.push({
          id: `ds-${d.id}`,
          title: label,
          subtitle: `${d.format} · ${d.rows.toLocaleString()} rows`,
          to: '/datasets',
          kind: 'DATASET',
        });
      }
    }

    for (const p of prompts) {
      if (!q || `${p.slug} ${p.description}`.toLowerCase().includes(q)) {
        items.push({
          id: `prompt-${p.id}`,
          title: p.slug,
          subtitle: p.description,
          to: '/prompts',
          kind: 'PROMPT',
        });
      }
    }

    for (const dep of managedDeployments) {
      if (!q || `${dep.slug} ${dep.modelId} ${dep.engine}`.toLowerCase().includes(q)) {
        items.push({
          id: `dep-${dep.id}`,
          title: dep.slug,
          subtitle: `${dep.engine.toUpperCase()} · ${dep.modelId}`,
          to: '/deployments',
          kind: 'ENDPOINT',
        });
      }
    }

    for (const nav of [...PRIMARY_NAV, ...ACCOUNT_NAV]) {
      if (!q || nav.label.toLowerCase().includes(q)) {
        items.push({
          id: `nav-${nav.to}`,
          title: nav.label,
          subtitle: nav.to,
          to: nav.to,
          kind: 'ROUTE',
        });
      }
    }

    return items.slice(0, 10);
  }, [searchQuery, models, datasets, prompts, managedDeployments]);

  const renderNavButton = (
    item: { to: string; label: string; icon: typeof LayoutDashboard },
    onItemClick?: () => void
  ) => {
    const Icon = item.icon;
    const active = isActive(item.to);
    return (
      <NavLink
        key={item.to}
        to={item.to}
        onClick={onItemClick}
        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-mono rounded-[2px] border transition-colors whitespace-nowrap ${
          active
            ? 'bg-[#0e444f] text-white border-[#0e444f] dark:bg-[#0891b2] dark:text-[#ecfeff] dark:border-[#aadce3] font-semibold'
            : 'border-transparent text-[#78b8c3] dark:text-[#7eb1b8] hover:text-[#b8e8f0] dark:hover:text-[#cce9ed] hover:border-[#254654] dark:hover:border-[#233c44] hover:bg-[#0f1d26]/60 dark:hover:bg-[#091217]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{item.label}</span>
        </span>
        {active && <span className="text-[10px]">[x]</span>}
      </NavLink>
    );
  };

  const renderSidebarContent = (onItemClick?: () => void) => (
    <>
      <div className="px-3 py-1.5 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between text-[10px] font-mono tracking-widest text-cyan-800 dark:text-[#5c8d95]">
        <span>PANEL</span>
        <span>SYSTEM</span>
      </div>

      {/* Brand Header */}
      <div className="px-3.5 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between gap-2">
        <NavLink
          to="/"
          onClick={onItemClick}
          className="flex items-center gap-2.5 min-w-0"
        >
          <span className="w-6 h-6 rounded-[2px] border border-[#0e444f] dark:border-[#aadce3] bg-[#0e444f]/10 dark:bg-[#0891b2]/10 text-[#0e444f] dark:text-[#aadce3] flex items-center justify-center shrink-0 font-mono text-xs font-bold">
            OF
          </span>
          <div className="min-w-0 leading-tight">
            <div className="font-display text-sm font-bold tracking-wider text-[#a4dce6] dark:text-[#8fe3ee] truncate">
              OPENFORGE
            </div>
            <div className="text-[10px] font-mono text-[#518994] dark:text-[#5c8d95] truncate">
              INFRA TERMINAL
            </div>
          </div>
        </NavLink>
        {onItemClick && (
          <button
            type="button"
            onClick={onItemClick}
            aria-label="Close menu"
            className="p-1 text-[#63a0ab] dark:text-[#7eb1b8]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
        <div className="px-1.5 pb-1 text-[10px] font-mono tracking-widest text-[#518994] dark:text-[#4e7a82]">
          WORKSPACES
        </div>
        <div className="space-y-0.5">
          {PRIMARY_NAV.map((item) => renderNavButton(item, onItemClick))}
        </div>

        <div className="pt-3 mt-3 border-t border-[#1f3b47] dark:border-[#1c3239] space-y-0.5">
          <div className="px-1.5 pb-1 text-[10px] font-mono tracking-widest text-[#518994] dark:text-[#4e7a82]">
            CONTROL
          </div>
          {ACCOUNT_NAV.map((item) => renderNavButton(item, onItemClick))}
        </div>
      </nav>

      {/* Bottom Quota Matrix */}
      <div className="p-2.5 border-t border-[#1f3b47] dark:border-[#233c44] space-y-2.5">
        <div className="hud-panel p-2.5 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/70 dark:bg-[#081015] space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono tracking-wider text-[#63a0ab] dark:text-[#7eb1b8]">
            <span>TOKEN QUOTA</span>
            <span className="tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">{usagePct}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#162b36] dark:bg-[#102026] overflow-hidden">
            <div
              className="h-full bg-[#0e444f] dark:bg-[#0891b2] transition-all"
              style={{ width: `${Math.max(usagePct, tokensUsed > 0 ? 4 : 0)}%` }}
            />
          </div>
          <div className="text-[10px] font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
            {formatCompactCount(tokensUsed)} / {formatCompactCount(monthlyLimit)} USED
          </div>
          <button
            type="button"
            onClick={() => {
              onItemClick?.();
              navigate('/settings/api-keys');
            }}
            className="w-full inline-flex items-center justify-between px-2.5 py-1.5 text-[11px] font-mono font-medium rounded-[2px] border border-[#0e444f] dark:border-[#aadce3] text-[#0e444f] dark:text-[#aadce3] hover:bg-[#0e444f] hover:text-white dark:hover:bg-[#0891b2] dark:hover:text-[#ecfeff] transition-colors whitespace-nowrap"
          >
            <span>KEYS &amp; QUOTAS</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        {user && (
          <div className="flex items-center justify-between px-1 text-[10px] font-mono text-[#63a0ab] dark:text-[#6698a0]">
            <span className="truncate">@{user.handle}</span>
            <button
              type="button"
              onClick={() => {
                signOut();
                navigate('/auth');
              }}
              className="inline-flex items-center gap-1 hover:text-[#b8e8f0] dark:hover:text-[#cce9ed]"
            >
              <LogOut className="w-3 h-3" />
              <span>EXIT</span>
            </button>
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-midnight-canvas text-[#a4dce6] dark:text-[#8fe3ee] flex relative overflow-x-clip">
      {/* Subtle Technical Grid Layer */}
      <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <svg className="w-full h-full opacity-[0.04] dark:opacity-[0.06]" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="edex-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#aadce3" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#edex-grid)" />
        </svg>
      </div>

      <aside className="hidden lg:flex lg:w-[228px] lg:shrink-0 lg:flex-col border-r border-[#1f3b47] dark:border-[#233c44] bg-[#0e1b23]/90 dark:bg-[#060a0e]/95 sticky top-0 h-screen z-20">
        {renderSidebarContent()}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/80" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-full bg-[#0e1b23] dark:bg-[#060a0e] border-r border-[#1f3b47] dark:border-[#233c44] flex flex-col z-10">
            {renderSidebarContent(() => setMobileOpen(false))}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        {/* Sharp HUD Top Shell Bar */}
        <header className="h-12 px-3 sm:px-5 border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0e1b23]/95 dark:bg-[#060a0e]/95 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-1 text-[#78b8c3] dark:text-[#aadce3]"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-[#518994] dark:text-[#6698a0] truncate">
              <span>SHELL</span>
              <span>/</span>
              <span className="text-[#a4dce6] dark:text-[#8fe3ee] font-semibold uppercase truncate">
                {breadcrumb}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="w-full max-w-sm h-8 px-2.5 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#081015] hover:border-[#0e444f] dark:hover:border-[#aadce3] flex items-center justify-between gap-2 text-[11px] font-mono text-[#518994] dark:text-[#6698a0] transition-colors"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Search registry &amp; routes...</span>
              </span>
              <kbd className="hidden sm:inline-block px-1 py-0.5 text-[10px] rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] text-[#63a0ab] dark:text-[#aadce3] shrink-0">
                ^K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="h-8 px-2.5 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#081015] text-[#78b8c3] dark:text-[#aadce3] hover:border-[#0e444f] dark:hover:border-[#aadce3] flex items-center transition-colors"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => navigate('/profile')}
                className="hidden md:flex items-center gap-2 h-8 px-2.5 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#081015] text-[11px] font-mono text-[#8ecdd7] dark:text-[#8fe3ee] hover:border-[#0e444f] dark:hover:border-[#aadce3] whitespace-nowrap"
              >
                <User className="w-3 h-3 text-[#0e444f] dark:text-[#aadce3]" />
                <span>@{user.handle}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/auth')}
                className="h-8 px-2.5 rounded-[2px] border border-[#1f3b47] dark:border-[#233c44] text-[11px] font-mono text-[#78b8c3] dark:text-[#8fe3ee] whitespace-nowrap"
              >
                SIGN IN
              </button>
            )}

            {primaryAction && (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="h-8 px-3 text-[11px] font-mono font-semibold bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                {primaryAction.label}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Global Command Palette */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-start justify-center pt-20 px-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="hud-panel w-full max-w-xl rounded-[2px] border border-[#1f3b47] dark:border-[#aadce3]/60 bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 py-2.5 border-b border-[#1f3b47] dark:border-[#233c44]">
              <Search className="w-4 h-4 text-[#0e444f] dark:text-[#aadce3] shrink-0" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="TYPE MODEL, DATASET, ENDPOINT, OR ROUTE..."
                className="flex-1 bg-transparent text-xs font-mono text-[#a4dce6] dark:text-[#8fe3ee] placeholder:text-[#477983] dark:placeholder:text-[#4e7a82] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="text-[10px] font-mono text-[#518994] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-[#cce9ed]"
              >
                [ESC]
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-[#172a30]">
              {commandResults.length === 0 ? (
                <div className="p-6 text-center text-xs font-mono text-[#518994] dark:text-[#6698a0]">
                  NO MATCHING OBJECTS IN REGISTRY
                </div>
              ) : (
                commandResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      setSearchQuery('');
                      navigate(item.to);
                    }}
                    className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-4 hover:bg-[#12232d] dark:hover:bg-[#0c181f] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] font-mono text-[#518994] dark:text-[#6698a0] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-[#0e444f] dark:text-[#aadce3] shrink-0">
                      [{item.kind}]
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
