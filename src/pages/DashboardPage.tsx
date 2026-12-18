import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Cpu,
  Database,
  FileCode2,
  Folder,
  FolderOpen,
  HardDrive,
  KeyRound,
  Play,
  Rocket,
  TerminalSquare,
  Upload,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { formatBytes } from '../lib/hubClient';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

// Deterministic dotted globe coordinates for the monochrome HUD globe
const GLOBE_DOTS = (() => {
  const dots: Array<{ x: number; y: number; r: number; o: number }> = [];
  const cx = 100;
  const cy = 100;
  const radius = 78;
  for (let lat = -75; lat <= 75; lat += 12) {
    const phi = (lat * Math.PI) / 180;
    const ringRadius = Math.cos(phi) * radius;
    const y = cy + Math.sin(phi) * radius;
    const step = Math.max(14, Math.round(18 / Math.max(0.3, Math.cos(phi))));
    for (let lon = -80; lon <= 80; lon += step) {
      const theta = ((lon + 15) * Math.PI) / 180;
      const x = cx + Math.sin(theta) * ringRadius;
      const depth = Math.cos(theta) * Math.cos(phi);
      if (depth > -0.1) {
        dots.push({
          x: Number(x.toFixed(1)),
          y: Number(y.toFixed(1)),
          r: depth > 0.55 ? 1.4 : 1.0,
          o: Number(Math.max(0.25, Math.min(0.95, 0.35 + depth * 0.6)).toFixed(2)),
        });
      }
    }
  }
  return dots;
})();

export function DashboardPage() {
  const { navigate } = useRouter();
  const {
    models,
    datasets,
    prompts,
    deployments,
    managedDeployments,
    managedApiKeys,
    localRuntime,
    deploymentAnalytics,
    deploymentLogs,
    servingRuntime,
    storageQuota,
    tenantQuota,
    workerStatus,
    setActivePlaygroundModel,
    toggleTheme,
    darkMode,
  } = usePlatform();

  const [now, setNow] = useState(() => new Date());
  const [uptimeSec, setUptimeSec] = useState(0);
  const [consoleTab, setConsoleTab] = useState<'main' | 'models' | 'datasets' | 'logs'>('main');
  const [selectedNode, setSelectedNode] = useState<'hub' | 'ollama' | 'vllm' | 'worker'>('hub');
  const [activityWindow, setActivityWindow] = useState<'24H' | '7D' | '30D'>('7D');
  const [cmdInput, setCmdInput] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([
    'OPENFORGE INFRA CONSOLE READY — TYPE HELP OR SELECT A MODEL BELOW',
  ]);
  const [selectedDir, setSelectedDir] = useState<string>('models');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
      setUptimeSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clockStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dateStr = `${now.getFullYear()} ${monthNames[now.getMonth()]} ${pad2(now.getDate())}`;

  const vramLoaded = localRuntime.reduce(
    (sum, m) => sum + (m.status === 'loaded' ? m.vramUsedGb : 0),
    0
  );
  const loadedCount = localRuntime.filter((m) => m.status === 'loaded').length;
  const totalLocalGb = Math.max(
    1,
    localRuntime.reduce((sum, m) => sum + m.sizeGb, 0)
  );
  const vramPct = Math.min(100, Math.round((vramLoaded / (totalLocalGb * 1.3)) * 100));

  const storageUsed = storageQuota?.usedBytes ?? 0;
  const storageCap = storageQuota?.quotaBytes ?? 1;
  const storagePct = Math.min(100, Math.round((storageUsed / storageCap) * 100));
  const filledMatrixCells = Math.round((storagePct / 100) * 64);

  const tokensUsed = tenantQuota?.usage.tokens30d ?? 0;
  const monthlyTokenCap = Math.max(1, tenantQuota?.quota.monthlyTokenLimit ?? 1_000_000);
  const tokenPct = Math.min(100, Math.round((tokensUsed / monthlyTokenCap) * 100));

  const chartBuckets = useMemo(() => {
    const tNow = Date.now();
    const bucketCount = 12;
    const spanMs =
      activityWindow === '24H'
        ? 24 * 3600 * 1000
        : activityWindow === '7D'
          ? 7 * 24 * 3600 * 1000
          : 30 * 24 * 3600 * 1000;
    const stepMs = spanMs / bucketCount;
    const counts = new Array<number>(bucketCount).fill(0);

    for (const log of deploymentLogs) {
      const ts = new Date(log.createdAt).getTime();
      if (!Number.isFinite(ts) || ts < tNow - spanMs) continue;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - (tNow - spanMs)) / stepMs)));
      counts[idx] += 1;
    }

    const width = 260;
    const height = 84;
    const maxV = Math.max(1, ...counts);
    const points = counts
      .map((c, i) => {
        const x = 6 + (i / (bucketCount - 1)) * (width - 12);
        const y = height - 10 - (c / maxV) * (height - 22);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { points, width, height, counts };
  }, [deploymentLogs, activityWindow]);

  const handleConsoleCommand = (e: FormEvent) => {
    e.preventDefault();
    const raw = cmdInput.trim();
    if (!raw) return;
    const lower = raw.toLowerCase();
    setCmdInput('');

    if (lower === 'help') {
      setCmdHistory((prev) => [
        ...prev.slice(-10),
        `$ ${raw}`,
        'COMMANDS: models | playground | datasets | ollama | deploy | keys | docs | clear',
      ]);
      return;
    }
    if (lower === 'clear') {
      setCmdHistory([]);
      return;
    }
    if (lower === 'models' || lower === 'ls') {
      navigate('/models');
      return;
    }
    if (lower === 'playground' || lower === 'chat') {
      navigate('/playground');
      return;
    }
    if (lower === 'datasets' || lower === 'train') {
      navigate('/datasets');
      return;
    }
    if (lower === 'ollama') {
      navigate('/ollama');
      return;
    }
    if (lower === 'deploy' || lower === 'deployments') {
      navigate('/deployments');
      return;
    }
    if (lower === 'keys') {
      navigate('/settings/api-keys');
      return;
    }
    if (lower === 'docs') {
      navigate('/docs');
      return;
    }

    const matchedModel = models.find((m) =>
      `${m.namespace}/${m.slug} ${m.name ?? ''}`.toLowerCase().includes(lower)
    );
    if (matchedModel) {
      setActivePlaygroundModel(matchedModel);
      setCmdHistory((prev) => [
        ...prev.slice(-10),
        `$ ${raw}`,
        `MATCHED ${matchedModel.namespace}/${matchedModel.slug} (${matchedModel.parametersB}B ${matchedModel.fileFormat ?? 'GGUF'})`,
      ]);
      return;
    }

    setCmdHistory((prev) => [
      ...prev.slice(-10),
      `$ ${raw}`,
      `QUERY NOT MATCHED. TRY "help", "models", "playground", OR A MODEL SLUG.`,
    ]);
  };

  const fsItems = [
    { id: 'models', label: 'models/', type: 'dir', to: '/models', icon: Folder },
    { id: 'playground', label: 'playground/', type: 'dir', to: '/playground', icon: TerminalSquare },
    { id: 'prompts', label: 'prompts/', type: 'dir', to: '/prompts', icon: FileCode2 },
    { id: 'datasets', label: 'datasets/', type: 'dir', to: '/datasets', icon: Database },
    { id: 'ollama', label: 'ollama/', type: 'dir', to: '/ollama', icon: Cpu },
    { id: 'deploy', label: 'deployments/', type: 'dir', to: '/deployments', icon: Rocket },
    { id: 'keys', label: 'api-keys.json', type: 'file', to: '/settings/api-keys', icon: KeyRound },
    { id: 'upload', label: 'upload-gguf', type: 'file', to: '/upload', icon: Upload },
  ];

  const keyDeckRows = [
    [
      { label: 'M', sub: 'MODELS', action: () => navigate('/models'), flex: 'flex-1' },
      { label: 'P', sub: 'PLAY', action: () => navigate('/playground'), flex: 'flex-1' },
      { label: 'S', sub: 'PROMPTS', action: () => navigate('/prompts'), flex: 'flex-1' },
      { label: 'D', sub: 'DATA', action: () => navigate('/datasets'), flex: 'flex-1' },
      { label: 'O', sub: 'OLLAMA', action: () => navigate('/ollama'), flex: 'flex-1' },
      { label: 'E', sub: 'DEPLOY', action: () => navigate('/deployments'), flex: 'flex-1' },
    ],
    [
      { label: 'K', sub: 'API KEYS', action: () => navigate('/settings/api-keys'), flex: 'flex-1' },
      { label: 'U', sub: 'UPLOAD', action: () => navigate('/upload'), flex: 'flex-1' },
      { label: 'C', sub: 'FORUM', action: () => navigate('/community'), flex: 'flex-1' },
      { label: 'H', sub: 'DOCS', action: () => navigate('/docs'), flex: 'flex-1' },
      { label: 'T', sub: darkMode ? 'LIGHT' : 'DARK', action: toggleTheme, flex: 'flex-1' },
      { label: 'ENTER', sub: 'LAUNCH PLAYGROUND', action: () => navigate('/playground'), flex: 'flex-[1.5]' },
    ],
  ];

  const nodeSummary = {
    hub: {
      title: 'MODEL HUB REGISTRY',
      metric: `${models.length} REPOSITORIES`,
      detail: `${models.filter((m) => m.scanStatus !== 'quarantined').length} VERIFIED SAFE WEIGHTS`,
    },
    ollama: {
      title: 'OLLAMA RUNTIME',
      metric: servingRuntime?.isolatedContainers.ollama.available ? 'REACHABLE' : 'STANDBY',
      detail: `${localRuntime.length} WEIGHTS · ${vramLoaded.toFixed(1)} GB WARM`,
    },
    vllm: {
      title: 'VLLM SERVING TIER',
      metric: servingRuntime?.isolatedContainers.vllm.available ? 'CONNECTED' : 'UNCONFIGURED',
      detail: `${managedDeployments.length} MANAGED ENDPOINTS`,
    },
    worker: {
      title: 'LORA TRAIN WORKER',
      metric: workerStatus?.ready ? 'READY' : 'STANDBY',
      detail: workerStatus?.accelerator ?? 'CONFIGURE IN DATASETS',
    },
  }[selectedNode];

  return (
    <AppShell
      breadcrumb="Tactical Dashboard"
      primaryAction={{ label: 'OPEN PLAYGROUND', onClick: () => navigate('/playground') }}
    >
      <div className="space-y-3 font-mono">
        {/* TOP 3-COLUMN HUD */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          {/* LEFT RAIL: CLOCK, COMPUTE, QUOTA MATRIX, PROCESSES */}
          <div className="lg:col-span-3 space-y-3 flex flex-col">
            {/* Clock & Session Block */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95] border-b border-[#1f3b47] dark:border-[#172a30] pb-1">
                <span>CLOCK</span>
                <span>RUNTIME</span>
              </div>
              <div className="text-3xl font-bold tracking-[0.14em] tabular-nums text-[#a4dce6] dark:text-[#8fe3ee] text-center py-1">
                {clockStr}
              </div>
              <div className="grid grid-cols-4 gap-2 text-[10px] tabular-nums border-t border-[#1f3b47] dark:border-[#172a30] pt-2">
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">DATE</div>
                  <div className="font-semibold text-[#8ecdd7] dark:text-[#aadce3]">{dateStr.slice(5)}</div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">SESSION</div>
                  <div className="font-semibold text-[#8ecdd7] dark:text-[#aadce3]">{formatDuration(uptimeSec)}</div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">MODELS</div>
                  <div className="font-semibold text-[#8ecdd7] dark:text-[#aadce3]">{models.length}</div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">APIS</div>
                  <div className="font-semibold text-[#8ecdd7] dark:text-[#aadce3]">{managedDeployments.length}</div>
                </div>
              </div>
            </section>

            {/* VRAM & Worker Utilization */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
                <span>VRAM &amp; COMPUTE</span>
                <span className="tabular-nums text-[#8ecdd7] dark:text-[#aadce3]">
                  {vramLoaded.toFixed(1)} GB WARM
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] tabular-nums">
                  <span className="text-[#518994] dark:text-[#6698a0]">LOCAL WEIGHTS ({loadedCount}/{localRuntime.length})</span>
                  <span className="text-[#a4dce6] dark:text-[#8fe3ee]">{vramPct}%</span>
                </div>
                <div className="w-full h-1.5 bg-[#162b36] dark:bg-[#102026]">
                  <div
                    className="h-full bg-[#0e444f] dark:bg-[#0891b2]"
                    style={{ width: `${Math.max(vramPct, loadedCount > 0 ? 8 : 0)}%` }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[10px] tabular-nums pt-1 border-t border-[#1f3b47] dark:border-[#172a30]">
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">MAX LORA</div>
                  <div className="font-semibold">{workerStatus?.resourceLimits.maxLoraRank ?? 64}</div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">MAX STEPS</div>
                  <div className="font-semibold">{workerStatus?.resourceLimits.maxSteps ?? 200}</div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">PROMPTS</div>
                  <div className="font-semibold">{prompts.length}</div>
                </div>
              </div>
            </section>

            {/* Storage Dot-Matrix (eDEX MEMORY Style) */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
                <span>STORAGE</span>
                <span className="tabular-nums text-[#8ecdd7] dark:text-[#aadce3]">
                  {formatBytes(storageUsed)} / {formatBytes(storageCap)}
                </span>
              </div>
              <div className="grid grid-cols-16 gap-1 py-1" aria-label={`Storage usage ${storagePct}%`}>
                {Array.from({ length: 64 }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 rounded-[1px] ${
                      i < filledMatrixCells
                        ? 'bg-[#0e444f] dark:bg-[#0891b2]'
                        : 'bg-[#162b36] dark:bg-[#13262d]'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between text-[10px] text-[#518994] dark:text-[#6698a0] tabular-nums">
                <span>QUOTA TOKENS</span>
                <span>{tokenPct}% MONTHLY</span>
              </div>
              <div className="w-full h-1 bg-[#162b36] dark:bg-[#102026]">
                <div
                  className="h-full bg-[#0e444f] dark:bg-[#0891b2]"
                  style={{ width: `${Math.max(tokenPct, tokensUsed > 0 ? 4 : 0)}%` }}
                />
              </div>
            </section>

            {/* Active Endpoints Table (TOP PROCESSES Style) */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2 flex-1">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
                <span>ENDPOINTS</span>
                <button
                  type="button"
                  onClick={() => navigate('/deployments')}
                  className="hover:text-[#a4dce6] dark:hover:text-[#aadce3]"
                >
                  MANAGE →
                </button>
              </div>
              <div className="text-[10px] text-[#477983] dark:text-[#4e7a82] grid grid-cols-12 pb-1 border-b border-[#1f3b47] dark:border-[#172a30]">
                <span className="col-span-6">SLUG</span>
                <span className="col-span-3">ENGINE</span>
                <span className="col-span-3 text-right">STATE</span>
              </div>
              <div className="space-y-1 text-[11px] tabular-nums">
                {deployments.slice(0, 5).map((dep) => (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() => navigate('/deployments')}
                    className="w-full grid grid-cols-12 items-center text-left py-0.5 hover:bg-[#12232d] dark:hover:bg-[#0c181f] transition-colors"
                  >
                    <span className="col-span-6 truncate text-[#a4dce6] dark:text-[#8fe3ee]">
                      {dep.slug}
                    </span>
                    <span className="col-span-3 text-[#518994] dark:text-[#7eb1b8]">
                      {dep.engine}
                    </span>
                    <span className="col-span-3 text-right uppercase text-[#0e444f] dark:text-[#aadce3]">
                      {dep.status}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* CENTER COLUMN: NETWORK STATUS, DOTTED GLOBE, TRAFFIC CHART */}
          <div className="lg:col-span-3 space-y-3 flex flex-col">
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95] border-b border-[#1f3b47] dark:border-[#172a30] pb-1">
                <span>GATEWAY</span>
                <span>RUNTIME</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[10px] tabular-nums">
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">KEYS</div>
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {managedApiKeys.length} ACTIVE
                  </div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">REQUESTS</div>
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {deploymentAnalytics?.summary.totalRequests ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[#477983] dark:text-[#527d84]">OLLAMA</div>
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {servingRuntime?.isolatedContainers.ollama.available ? 'READY' : 'STANDBY'}
                  </div>
                </div>
              </div>
            </section>

            {/* Dotted Topology Globe */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2.5 flex-1 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
                <span>CLUSTER VIEW</span>
                <span>{nodeSummary.metric}</span>
              </div>

              <div className="flex items-center justify-center py-1">
                <svg viewBox="0 0 200 200" className="w-40 h-40">
                  <circle
                    cx="100"
                    cy="100"
                    r="80"
                    fill="none"
                    stroke="currentColor"
                    className="text-slate-300 dark:text-[#1b343b]"
                    strokeWidth="0.8"
                    strokeDasharray="2 3"
                  />
                  <ellipse
                    cx="100"
                    cy="100"
                    rx="80"
                    ry="26"
                    fill="none"
                    stroke="currentColor"
                    className="text-slate-300 dark:text-[#23444e]"
                    strokeWidth="0.7"
                  />
                  {GLOBE_DOTS.map((d, idx) => (
                    <circle
                      key={idx}
                      cx={d.x}
                      cy={d.y}
                      r={d.r}
                      fill="currentColor"
                      opacity={d.o}
                      className="text-[#0e444f] dark:text-[#aadce3]"
                    />
                  ))}
                </svg>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] border border-[#1f3b47] dark:border-[#172a30] p-2 bg-[#0b161d] dark:bg-[#05080b]">
                  <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {nodeSummary.title}
                  </div>
                  <div className="text-[#518994] dark:text-[#6698a0]">{nodeSummary.detail}</div>
                </div>
                <div className="grid grid-cols-4 gap-1 text-[10px]">
                  {(['hub', 'ollama', 'vllm', 'worker'] as const).map((node) => (
                    <button
                      key={node}
                      type="button"
                      onClick={() => setSelectedNode(node)}
                      className={`py-1 uppercase border rounded-[2px] transition-colors ${
                        selectedNode === node
                          ? 'bg-[#0e444f] text-white border-[#0e444f] dark:bg-[#0891b2] dark:text-[#ecfeff] dark:border-[#aadce3] font-semibold'
                          : 'border-[#1f3b47] dark:border-[#233c44] text-[#63a0ab] dark:text-[#7eb1b8] hover:border-[#aadce3]'
                      }`}
                    >
                      {node}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Request Traffic Graph */}
            <section className="hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
                <span>TRAFFIC</span>
                <div className="flex items-center gap-1">
                  {(['24H', '7D', '30D'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setActivityWindow(w)}
                      className={`px-1.5 py-0.5 text-[9px] rounded-[2px] ${
                        activityWindow === w
                          ? 'bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] font-semibold'
                          : 'text-[#518994] dark:text-[#6698a0]'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              <svg
                viewBox={`0 0 ${chartBuckets.width} ${chartBuckets.height}`}
                className="w-full h-20 border-l border-b border-[#254654] dark:border-[#233c44]"
              >
                <line
                  x1="0"
                  y1={chartBuckets.height / 2}
                  x2={chartBuckets.width}
                  y2={chartBuckets.height / 2}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-[#15282e]"
                  strokeDasharray="3 3"
                />
                <polyline
                  fill="none"
                  stroke="currentColor"
                  className="text-[#0e444f] dark:text-[#aadce3]"
                  strokeWidth="1.5"
                  points={chartBuckets.points}
                />
              </svg>
              <div className="flex justify-between text-[10px] tabular-nums text-[#518994] dark:text-[#6698a0]">
                <span>TOKENS: {deploymentAnalytics?.summary.totalTokens ?? 0}</span>
                <span>ERRORS: {deploymentAnalytics?.summary.errorRequests ?? 0}</span>
              </div>
            </section>
          </div>

          {/* RIGHT MAIN PANE: TABBED TERMINAL / REGISTRY SHELL */}
          <section className="lg:col-span-6 hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] flex flex-col">
            {/* Tab Bar (MAIN - SHELL | MODELS | DATASETS | LOGS) */}
            <div className="grid grid-cols-4 border-b border-[#1f3b47] dark:border-[#233c44] text-[11px]">
              {[
                { id: 'main', label: 'MAIN - SHELL' },
                { id: 'models', label: `MODELS (${models.length})` },
                { id: 'datasets', label: `DATASETS (${datasets.length})` },
                { id: 'logs', label: `LOGS (${deploymentLogs.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setConsoleTab(t.id as typeof consoleTab)}
                  className={`py-2 px-3 text-left truncate border-r last:border-r-0 border-[#1f3b47] dark:border-[#233c44] transition-colors ${
                    consoleTab === t.id
                      ? 'bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] font-semibold'
                      : 'text-[#63a0ab] dark:text-[#7eb1b8] hover:bg-[#12232d] dark:hover:bg-[#0c161b]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {consoleTab === 'main' && (
              <div className="flex-1 p-3.5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1f3b47] dark:border-[#172a30]">
                    <div>
                      <h1 className="font-display text-lg font-bold tracking-wider text-[#a4dce6] dark:text-[#8fe3ee]">
                        OPENFORGE AI WORKSTATION
                      </h1>
                      <p className="text-[11px] text-[#518994] dark:text-[#6698a0]">
                        Model hub, local Ollama runner, prompt studio, LoRA trainer, and /v1 API gateway.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate('/models')}
                        className="px-2.5 py-1 text-[11px] border border-[#1f3b47] dark:border-[#aadce3] text-[#a4dce6] dark:text-[#aadce3] rounded-[2px] hover:bg-[#0e444f] hover:text-white dark:hover:bg-[#0891b2] dark:hover:text-[#ecfeff] transition-colors"
                      >
                        BROWSE MODELS
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/playground')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] font-semibold rounded-[2px]"
                      >
                        <Play className="w-3 h-3" />
                        <span>PLAYGROUND</span>
                      </button>
                    </div>
                  </div>

                  {/* Dense Registry Matrix Readout */}
                  <div className="border border-[#1f3b47] dark:border-[#172a30] bg-[#0b161d] dark:bg-[#05080b] p-2.5 space-y-1.5 text-[11px] tabular-nums">
                    <div className="text-[10px] text-[#477983] dark:text-[#527d84] flex justify-between">
                      <span>REGISTERED WEIGHTS SNAPSHOT</span>
                      <span>CLICK TO INSPECT</span>
                    </div>
                    {models.slice(0, 5).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => navigate(`/models/${m.namespace}/${m.slug}`)}
                        className="w-full flex items-center justify-between gap-2 py-1 px-1.5 hover:bg-[#162b36]/70 dark:hover:bg-[#0c181f] text-left transition-colors"
                      >
                        <span className="truncate text-[#a4dce6] dark:text-[#8fe3ee]">
                          {m.namespace}/{m.slug}
                        </span>
                        <span className="text-[#518994] dark:text-[#7eb1b8] shrink-0">
                          {m.architecture} · {m.parametersB}B · {m.fileFormat ?? 'GGUF'}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Terminal Output Log */}
                  <div className="border border-[#1f3b47] dark:border-[#172a30] bg-[#0b161d] dark:bg-[#05080b] p-2.5 min-h-[96px] space-y-1 text-[11px] text-[#78b8c3] dark:text-[#aadce3]">
                    {cmdHistory.map((line, i) => (
                      <div key={i} className="break-all">
                        {line}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Interactive Command Input */}
                <form
                  onSubmit={handleConsoleCommand}
                  className="flex items-center gap-2 border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26] dark:bg-[#05080b] px-2.5 py-1.5 rounded-[2px]"
                >
                  <span className="text-xs font-bold text-[#0e444f] dark:text-[#aadce3]">$</span>
                  <input
                    type="text"
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    placeholder="Type command (models, playground, ollama, deploy, keys, help) or model slug..."
                    className="flex-1 bg-transparent text-xs text-[#a4dce6] dark:text-[#8fe3ee] placeholder:text-[#477983] dark:placeholder:text-[#4e7a82] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-2 py-0.5 text-[10px] border border-[#1f3b47] dark:border-[#233c44] text-[#78b8c3] dark:text-[#aadce3] hover:border-[#aadce3]"
                  >
                    RUN
                  </button>
                </form>
              </div>
            )}

            {consoleTab === 'models' && (
              <div className="p-3 overflow-auto flex-1 space-y-2 text-xs tabular-nums">
                {models.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => navigate(`/models/${m.namespace}/${m.slug}`)}
                    className="w-full flex items-center justify-between gap-3 p-2 border border-[#1f3b47] dark:border-[#172a30] hover:border-[#0e444f] dark:hover:border-[#aadce3] text-left"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                        {m.namespace}/{m.slug}
                      </div>
                      <div className="text-[11px] text-[#518994] dark:text-[#6698a0] truncate">
                        {m.task} · {m.architecture} · {m.license}
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-[11px] text-[#0e444f] dark:text-[#aadce3]">
                      {m.parametersB}B · {m.fileFormat ?? 'GGUF'}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {consoleTab === 'datasets' && (
              <div className="p-3 overflow-auto flex-1 space-y-2 text-xs tabular-nums">
                {datasets.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => navigate('/datasets')}
                    className="w-full flex items-center justify-between gap-3 p-2 border border-[#1f3b47] dark:border-[#172a30] hover:border-[#0e444f] dark:hover:border-[#aadce3] text-left"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                        {d.namespace}/{d.slug}
                      </div>
                      <div className="text-[11px] text-[#518994] dark:text-[#6698a0]">
                        {d.format} · {d.rows.toLocaleString()} rows
                      </div>
                    </div>
                    <span className="text-[11px] text-[#0e444f] dark:text-[#aadce3]">
                      {d.sizeMb} MB
                    </span>
                  </button>
                ))}
              </div>
            )}

            {consoleTab === 'logs' && (
              <div className="p-3 overflow-auto flex-1 space-y-1.5 text-[11px] tabular-nums">
                {deploymentLogs.length === 0 ? (
                  <div className="p-6 text-center text-[#518994] dark:text-[#6698a0] space-y-2">
                    <div>NO LIVE INFERENCE LOGS RECORDED IN THIS SESSION</div>
                    <button
                      type="button"
                      onClick={() => navigate('/deployments')}
                      className="inline-flex items-center gap-1 px-3 py-1 border border-[#aadce3] text-[#aadce3]"
                    >
                      <span>TEST DEPLOYMENT ENDPOINT</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  deploymentLogs.slice(0, 12).map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between gap-2 p-2 border border-[#1f3b47] dark:border-[#172a30]"
                    >
                      <span className="truncate text-[#a4dce6] dark:text-[#8fe3ee]">
                        [{log.statusCode}] {log.deploymentSlug}
                      </span>
                      <span className="text-[#518994] dark:text-[#6698a0] shrink-0">
                        {log.totalTokens} tok · {log.latencyMs}ms
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>

        {/* BOTTOM ROW: FILESYSTEM / REPO DIRECTORY + TACTILE SHORTCUT DECK */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          {/* Directory Grid */}
          <section className="lg:col-span-6 hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
              <span>FILESYSTEM / WORKSPACE</span>
              <span>/openforge/{selectedDir}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {fsItems.map((item) => {
                const Icon = selectedDir === item.id && item.type === 'dir' ? FolderOpen : item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedDir(item.id);
                      navigate(item.to);
                    }}
                    className={`p-2.5 border rounded-[2px] flex flex-col items-center gap-1.5 text-center transition-colors ${
                      selectedDir === item.id
                        ? 'border-[#0e444f] dark:border-[#aadce3] bg-[#12232d] dark:bg-[#0d1c22]'
                        : 'border-[#1f3b47] dark:border-[#1a3038] hover:border-[#0e444f] dark:hover:border-[#aadce3]'
                    }`}
                  >
                    <Icon className="w-5 h-5 text-[#0e444f] dark:text-[#aadce3]" />
                    <span className="text-[11px] truncate w-full text-[#8ecdd7] dark:text-[#8fe3ee]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-[10px] tabular-nums text-[#518994] dark:text-[#6698a0] pt-1 border-t border-[#1f3b47] dark:border-[#172a30]">
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              <span className="shrink-0">Quota used {storagePct}%</span>
              <div className="flex-1 h-1.5 bg-[#162b36] dark:bg-[#102026]">
                <div
                  className="h-full bg-[#0e444f] dark:bg-[#0891b2]"
                  style={{ width: `${Math.max(storagePct, 3)}%` }}
                />
              </div>
            </div>
          </section>

          {/* Interactive Tactical Shortcut Deck */}
          <section className="lg:col-span-6 hud-panel border border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/90 dark:bg-[#070c10] rounded-[2px] p-3 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between text-[10px] tracking-widest text-[#518994] dark:text-[#5c8d95]">
              <span>COMMAND DECK</span>
              <span>CLICK TO LAUNCH</span>
            </div>

            <div className="space-y-1.5 flex-1 flex flex-col justify-center">
              {keyDeckRows.map((row, rIdx) => (
                <div key={rIdx} className="flex gap-1.5">
                  {row.map((key) => (
                    <button
                      key={key.sub}
                      type="button"
                      onClick={key.action}
                      className={`${key.flex} py-2.5 px-2 border border-[#254654] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05090d] hover:border-[#0e444f] dark:hover:border-[#aadce3] hover:bg-[#12232d] dark:hover:bg-[#0d1c22] rounded-[2px] text-left transition-colors min-w-0`}
                    >
                      <div className="text-xs font-bold text-[#a4dce6] dark:text-[#8fe3ee]">
                        {key.label}
                      </div>
                      <div className="text-[9px] text-[#518994] dark:text-[#6698a0] truncate">
                        {key.sub}
                      </div>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
