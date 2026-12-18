import { useState } from 'react';
import { ArrowRight, Check, Copy, Cpu, Moon, Sun } from 'lucide-react';
import { NavLink, useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';
import { ModelCard } from '../components/ui/ModelCard';

export function LandingPage() {
  const { navigate } = useRouter();
  const { darkMode, toggleTheme, user, models, starredIds, toggleStar } = usePlatform();
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);

  const cliCommand = 'curl -fsSL https://openforge.dev/install.sh | sh && forge run qwen2.5-coder:32b';

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopiedCli(true);
      setTimeout(() => setCopiedCli(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-midnight-canvas text-[#a4dce6] dark:text-[#8fe3ee]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0f1d26]/95 dark:bg-[#05080b]/95 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-[1200px] mx-auto h-16 px-6 flex items-center justify-between gap-8">
          <NavLink
            to="/"
            className="font-display text-lg font-bold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc] whitespace-nowrap shrink-0"
          >
            OpenForge
          </NavLink>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#63a0ab] dark:text-[#6698a0]">
            <NavLink
              to="/models"
              className="hover:text-[#a4dce6] dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Models
            </NavLink>
            <NavLink
              to="/playground"
              className="hover:text-[#a4dce6] dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Playground
            </NavLink>
            <NavLink
              to="/datasets"
              className="hover:text-[#a4dce6] dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Datasets
            </NavLink>
            <NavLink
              to="/docs"
              className="hover:text-[#a4dce6] dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Documentation
            </NavLink>
            <NavLink
              to="/community"
              className="hover:text-[#a4dce6] dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Community
            </NavLink>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/auth')}
              className="px-4 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] transition-colors whitespace-nowrap shrink-0"
            >
              {user ? 'Open Console' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Split */}
      <section className="max-w-[1200px] mx-auto px-6 pt-16 pb-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
              Model Registry · Local Ollama Runner · Managed vLLM Inference
            </div>
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc] leading-[1.1] text-balance">
              Open infrastructure for weights, prompts, and local inference.
            </h1>
            <p className="text-base text-[#63a0ab] dark:text-[#6698a0] leading-relaxed max-w-xl">
              Discover verified GGUF and Safetensors checkpoints, run models locally on your workstation via Ollama, fine-tune with QLoRA, and deploy OpenAI-compatible APIs on Docker and S3.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => navigate('/models')}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] transition-colors whitespace-nowrap"
              >
                <span>Explore Models</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/docs')}
                className="px-5 py-2.5 text-sm font-medium border border-[#1f3b47] dark:border-[#233c44] text-[#78b8c3] dark:text-[#8cc0c7] rounded-md hover:bg-[#0b161d] dark:hover:bg-[#0a1318] transition-colors whitespace-nowrap"
              >
                Read Architecture Docs
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] rounded-[2px] overflow-hidden border border-[#1f3b47] dark:border-[#233c44] bg-slate-900 relative">
              {!heroImgFailed ? (
                <img
                  src={`${import.meta.env.BASE_URL}src/assets/images/hero_ai_compute_1797577669809.jpg`}
                  alt="GPU compute blades and optical interconnects inside OpenForge cluster"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-slate-900 to-slate-950">
                  <Cpu className="w-10 h-10 text-[#518994] mb-3" />
                  <div className="text-sm font-medium text-slate-200">
                    OpenForge Compute Fabric
                  </div>
                  <div className="text-xs text-[#518994] mt-1">
                    Ollama Local Nodes · vLLM Serving Cluster · S3 CAS Storage
                  </div>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
                <div className="flex items-center justify-between gap-3 bg-slate-950/85 border border-slate-800 rounded-md px-3 py-2">
                  <code className="text-xs font-mono text-slate-200 truncate">
                    {cliCommand}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCli}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white shrink-0"
                  >
                    {copiedCli ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCli ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Quantitative Proof Strip */}
        <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-[#172a30] bg-[#0b161d]/50 dark:bg-[#070c10]/50">
          {[
            { metric: 'SHA-256 CAS', label: 'Zero-duplicate S3 weight storage' },
            { metric: '< 120 ms', label: 'Target P95 TTFT on vLLM tier' },
            { metric: '0-Egress', label: 'Direct localhost:11434 Ollama mode' },
            { metric: 'OpenAI /v1', label: 'Drop-in SDK compatibility' },
          ].map((item) => (
            <div key={item.metric} className="p-5">
              <div className="text-lg font-semibold font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                {item.metric}
              </div>
              <div className="mt-1 text-xs text-[#63a0ab] dark:text-[#6698a0]">{item.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Asymmetric Capabilities Grid */}
      <section className="border-t border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d]/60 dark:bg-[#070c10]/30 py-16">
        <div className="max-w-[1200px] mx-auto px-6 space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
                Unified lifecycle from local weights to production endpoints
              </h2>
              <p className="text-sm text-[#63a0ab] dark:text-[#6698a0] max-w-2xl">
                Every stage shares one PostgreSQL metadata registry and S3 artifact store—eliminating glue scripts between experimentation and deployment.
              </p>
            </div>
            <NavLink
              to="/dashboard"
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open Workspace Console →
            </NavLink>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="md:col-span-2 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  01. Model Hub &amp; Local Ollama Runtime
                </div>
                <h3 className="text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Discover GGUF quantizations, verify hardware VRAM fit, and stream locally
                </h3>
                <p className="text-sm text-[#63a0ab] dark:text-[#6698a0] leading-relaxed max-w-xl">
                  Inspect Q4_K_M, Q5_K_M, Q8_0, and FP16 Safetensors artifacts with mandatory pickle-scan verification. Run immediately in your browser against your local Ollama daemon or our server SSE proxy.
                </p>
              </div>
              <div className="flex items-center gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => navigate('/models')}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md"
                >
                  Browse Registry
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/playground')}
                  className="text-xs font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:underline"
                >
                  Open Chat Playground
                </button>
              </div>
            </div>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  02. Prompt &amp; Dataset Studio
                </div>
                <h3 className="text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Versioned prompts &amp; Parquet datasets
                </h3>
                <p className="text-sm text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                  Interpolate variables, test outputs live, and inspect JSONL/Parquet training splits before launching QLoRA runs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/prompts')}
                className="w-fit text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Launch Prompt Studio →
              </button>
            </div>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  03. Fine-Tuning &amp; Upload
                </div>
                <h3 className="text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  SHA-256 weight publishing &amp; QLoRA pipelines
                </h3>
                <p className="text-sm text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                  Compute client-side SHA-256 digests, upload GGUF artifacts, and dispatch Redis-queued LoRA training jobs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/upload')}
                className="w-fit text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Upload a Model →
              </button>
            </div>

            <div className="md:col-span-2 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  04. Dedicated Deployments &amp; Scoped API Keys
                </div>
                <h3 className="text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Autoscaling Ollama and vLLM endpoints behind OpenAI-compatible SDKs
                </h3>
                <p className="text-sm text-[#63a0ab] dark:text-[#6698a0] leading-relaxed max-w-xl">
                  Provision GPU replicas, issue SHA-256 hashed scoped tokens with Redis rate limits, and swap seamlessly from Ollama to vLLM PagedAttention as concurrency grows.
                </p>
              </div>
              <div className="flex items-center gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => navigate('/deployments')}
                  className="px-3.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
                >
                  Inspect Deployments
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/settings/api-keys')}
                  className="text-xs font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:underline"
                >
                  Manage API Keys
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Models Preview */}
      <section className="max-w-[1200px] mx-auto px-6 py-16 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
            Featured Open-Weights Repositories
          </h2>
          <NavLink
            to="/models"
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            View all {models.length} models →
          </NavLink>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {models.slice(0, 3).map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              starred={starredIds.includes(m.id)}
              onToggleStar={toggleStar}
            />
          ))}
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#1f3b47] dark:border-[#233c44] py-10 bg-[#0b161d]/50 dark:bg-[#05080b]">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#518994] dark:text-[#6698a0]">
          <div className="flex items-center gap-4">
            <span className="font-display font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              OpenForge
            </span>
            <span>AI Infrastructure Platform</span>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <NavLink to="/models" className="hover:text-[#a4dce6] dark:hover:text-slate-100">
              Models
            </NavLink>
            <NavLink to="/docs" className="hover:text-[#a4dce6] dark:hover:text-slate-100">
              Architecture &amp; Docs
            </NavLink>
            <NavLink to="/community" className="hover:text-[#a4dce6] dark:hover:text-slate-100">
              Community
            </NavLink>
            <NavLink to="/auth" className="hover:text-[#a4dce6] dark:hover:text-slate-100">
              Account
            </NavLink>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[#1f3b47] dark:border-[#233c44] rounded text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0a1318]"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
