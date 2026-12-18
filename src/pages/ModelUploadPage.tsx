import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { HubModel } from '../data/platformData';
import {
  createHubRepo,
  formatBytes,
  HubArtifactRecord,
  HubTask,
  RepoVisibility,
  uploadRepoArtifact,
} from '../lib/hubClient';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

const SUPPORTED_TASK_OPTIONS: HubTask[] = [
  'chat',
  'code',
  'reasoning',
  'vision',
  'embedding',
  'tool-calling',
  'summarization',
];

const ARCHITECTURES = ['Llama', 'Qwen2', 'Mistral', 'DeepSeek', 'Gemma2', 'Phi-3', 'NomicBERT', 'Other'];
const FRAMEWORKS = ['llama.cpp', 'Transformers', 'vLLM', 'PyTorch', 'ONNX Runtime', 'Ollama', 'MLX'];
const FILE_FORMATS: Array<'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA'> = [
  'GGUF',
  'Safetensors',
  'ONNX',
  'PyTorch',
  'LoRA',
];
const SPDX_PRESETS = [
  'Apache-2.0',
  'MIT',
  'BSD-3-Clause',
  'GPL-3.0',
  'CC-BY-4.0',
  'CC-BY-NC-4.0',
  'Llama-3.3',
  'Gemma',
  'Qwen',
  'Custom / Proprietary',
];

export function ModelUploadPage() {
  const { navigate } = useRouter();
  const { upsertModel, refreshHub, storageQuota, user } = usePlatform();

  const [namespace, setNamespace] = useState(user?.handle ?? 'openforge');
  const [slug, setSlug] = useState('');
  const [modelName, setModelName] = useState('');
  const [creator, setCreator] = useState(user?.name ?? user?.handle ?? 'openforge');
  const [versionTag, setVersionTag] = useState('v1.0.0');
  const [visibility, setVisibility] = useState<RepoVisibility>('public');

  const [architecture, setArchitecture] = useState('Llama');
  const [customArch, setCustomArch] = useState('');
  const [framework, setFramework] = useState('llama.cpp');
  const [supportedTasks, setSupportedTasks] = useState<HubTask[]>(['chat']);
  const [parametersB, setParametersB] = useState('8.0');
  const [contextLength, setContextLength] = useState('65536');
  const [fileFormat, setFileFormat] = useState<'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA'>('GGUF');
  const [quantTag, setQuantTag] = useState('q4_K_M');

  const [licensePreset, setLicensePreset] = useState('Apache-2.0');
  const [customLicense, setCustomLicense] = useState('');
  const [summary, setSummary] = useState('');
  const [readmeMarkdown, setReadmeMarkdown] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [clientSha256, setClientSha256] = useState<string>('');
  const [hashing, setHashing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<{
    repoPath: string;
    artifact: HubArtifactRecord;
    quarantined: boolean;
  } | null>(null);

  const effectiveLicense =
    licensePreset === 'Custom / Proprietary' ? customLicense.trim() : licensePreset;
  const effectiveArch = architecture === 'Other' ? customArch.trim() || 'CustomTransformer' : architecture;

  const isSpdxVerified =
    licensePreset !== 'Custom / Proprietary' && Boolean(effectiveLicense);

  const toggleTaskOption = (t: HubTask) => {
    setSupportedTasks((prev) => {
      if (prev.includes(t)) {
        return prev.length === 1 ? prev : prev.filter((item) => item !== t);
      }
      return [...prev, t];
    });
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setScanResult(null);
    setSelectedFile(file);
    setHashing(true);
    try {
      const buffer = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      setClientSha256(hex);

      const lower = file.name.toLowerCase();
      if (lower.endsWith('.safetensors')) setFileFormat('Safetensors');
      else if (lower.endsWith('.gguf')) setFileFormat('GGUF');
      else if (lower.endsWith('.onnx')) setFileFormat('ONNX');
      else if (lower.endsWith('.bin') || lower.endsWith('.pt') || lower.endsWith('.ckpt') || lower.endsWith('.pkl')) {
        setFileFormat('PyTorch');
      }
    } catch {
      setError('Could not compute SHA-256 checksum for the selected file.');
    } finally {
      setHashing(false);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setScanResult(null);

    const cleanSlug = slug.trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleanSlug) {
      setError('Repository slug is required.');
      return;
    }
    if (!effectiveLicense) {
      setError('Declare an SPDX or custom license before publishing.');
      return;
    }
    if (storageQuota && selectedFile && selectedFile.size > storageQuota.remainingBytes) {
      setError(
        `Selected artifact (${formatBytes(selectedFile.size)}) exceeds remaining storage quota (${formatBytes(storageQuota.remainingBytes)}).`
      );
      return;
    }

    const actor = user ? { handle: user.handle, role: user.role } : { handle: 'achen_infra', role: 'user' };
    setSubmitting(true);

    try {
      const created = await createHubRepo(
        {
          namespace: namespace.trim() || actor.handle,
          slug: cleanSlug,
          name: modelName.trim() || cleanSlug,
          creator: creator.trim() || actor.handle,
          task: supportedTasks[0],
          supportedTasks,
          architecture: effectiveArch,
          framework,
          parametersB: Math.max(0.05, Number(parametersB) || 8),
          contextLength: Math.max(512, Number(contextLength) || 65536),
          fileFormat,
          license: effectiveLicense,
          visibility,
          summary: summary.trim(),
          readmeMarkdown: readmeMarkdown.trim(),
          versionTag: versionTag.trim() || 'v1.0.0',
          quantizationTag: quantTag.trim() || 'q4_K_M',
        },
        actor
      );

      let latestRepo = created.repository as HubModel;

      if (selectedFile) {
        const uploaded = await uploadRepoArtifact(
          latestRepo.namespace,
          latestRepo.slug,
          versionTag.trim() || 'v1.0.0',
          selectedFile,
          quantTag.trim() || undefined,
          actor
        );
        latestRepo = uploaded.repository as HubModel;
        upsertModel(latestRepo);
        await refreshHub();

        if (uploaded.quarantined || uploaded.artifact.scanStatus === 'flagged') {
          setScanResult({
            repoPath: `/models/${latestRepo.namespace}/${latestRepo.slug}`,
            artifact: uploaded.artifact,
            quarantined: uploaded.quarantined,
          });
          setSubmitting(false);
          return;
        }
      } else {
        upsertModel(latestRepo);
        await refreshHub();
      }

      navigate(`/models/${latestRepo.namespace}/${latestRepo.slug}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create model repository.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      breadcrumb="Create & Upload Model"
      primaryAction={{ label: 'Explore Models', onClick: () => navigate('/models') }}
    >
      <div className="max-w-4xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
              Create Model Repository &amp; Upload Weights
            </h1>
            <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
              Provisions a Hugging Face-compatible repository (`README.md`, `config.json`, `tokenizer_config.json`), enforces quota limits, and scans weights for unsafe serialization before publishing.
            </p>
          </div>
        </div>

        {/* Storage Quota Meter */}
        {storageQuota && (
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                Account Storage Quota ({storageQuota.user})
              </span>
              <span className="font-mono text-[#63a0ab] dark:text-[#8cc0c7]">
                {formatBytes(storageQuota.usedBytes)} used / {formatBytes(storageQuota.quotaBytes)} total ({storageQuota.usagePercent}%)
              </span>
            </div>
            <div className="h-2 w-full bg-[#12232d] dark:bg-[#0d1c22] rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${
                  storageQuota.usagePercent > 85 ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.min(100, storageQuota.usagePercent)}%` }}
              />
            </div>
          </div>
        )}

        <form onSubmit={(e) => void handlePublish(e)} className="space-y-6">
          {/* 1. Identity & Access */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              1. Repository Identity, Creator &amp; Visibility
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Namespace</span>
                <input
                  type="text"
                  required
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Repository Slug</span>
                <input
                  type="text"
                  required
                  placeholder="qwen2.5-sql-8b"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Model Display Name</span>
                <input
                  type="text"
                  placeholder="Qwen 2.5 SQL 8B Instruct"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Creator / Organization</span>
                <input
                  type="text"
                  required
                  value={creator}
                  onChange={(e) => setCreator(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Initial Version Tag</span>
                <input
                  type="text"
                  required
                  value={versionTag}
                  onChange={(e) => setVersionTag(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
              <div className="space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0] block">Access Visibility</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['public', 'private'] as const).map((vis) => (
                    <button
                      key={vis}
                      type="button"
                      onClick={() => setVisibility(vis)}
                      className={`px-3 py-2 text-xs font-medium rounded-md border inline-flex items-center justify-center gap-1.5 capitalize ${
                        visibility === vis
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-[#12232d] dark:text-[#a4dce6]'
                          : 'border-[#1f3b47] dark:border-[#2b4850] text-[#63a0ab] dark:text-[#8cc0c7]'
                      }`}
                    >
                      {vis === 'private' && <Lock className="w-3.5 h-3.5" />}
                      <span>{vis}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 2. Technical Metadata & Tasks */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              2. Architecture, Framework, Tasks &amp; Format
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Model Architecture</span>
                <select
                  value={architecture}
                  onChange={(e) => setArchitecture(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {ARCHITECTURES.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>

              {architecture === 'Other' && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Custom Architecture</span>
                  <input
                    type="text"
                    required
                    placeholder="Mamba2"
                    value={customArch}
                    onChange={(e) => setCustomArch(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Framework</span>
                <select
                  value={framework}
                  onChange={(e) => setFramework(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {FRAMEWORKS.map((fw) => (
                    <option key={fw} value={fw}>
                      {fw}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Primary File Format</span>
                <select
                  value={fileFormat}
                  onChange={(e) => setFileFormat(e.target.value as typeof fileFormat)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {FILE_FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Parameters (Billions)</span>
                <input
                  type="number"
                  step="0.01"
                  value={parametersB}
                  onChange={(e) => setParametersB(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Context Window</span>
                <input
                  type="number"
                  value={contextLength}
                  onChange={(e) => setContextLength(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Quantization / Tag</span>
                <input
                  type="text"
                  value={quantTag}
                  onChange={(e) => setQuantTag(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-[#63a0ab] dark:text-[#6698a0] block">
                Supported Tasks (first selected becomes primary pipeline tag)
              </span>
              <div className="flex flex-wrap gap-2">
                {SUPPORTED_TASK_OPTIONS.map((t) => {
                  const active = supportedTasks.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTaskOption(t)}
                      className={`px-3 py-1.5 text-xs rounded-md border capitalize transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 font-medium'
                          : 'border-[#1f3b47] dark:border-[#2b4850] text-[#63a0ab] dark:text-[#6698a0]'
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 3. License & Model Card */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                3. License Verification &amp; Model Card (`README.md`)
              </h2>
              <span
                className={`inline-flex items-center gap-1 text-xs ${
                  isSpdxVerified
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {isSpdxVerified
                    ? 'Recognized SPDX / Open-Weights License'
                    : 'Custom License (Requires Review / Attestation)'}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">License Identifier</span>
                <select
                  value={licensePreset}
                  onChange={(e) => setLicensePreset(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                >
                  {SPDX_PRESETS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>

              {licensePreset === 'Custom / Proprietary' && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Custom License Name</span>
                  <input
                    type="text"
                    required
                    placeholder="Acme-Commercial-v1"
                    value={customLicense}
                    onChange={(e) => setCustomLicense(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
                  />
                </label>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Short Repository Summary</span>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="One-line overview shown in model discovery cards..."
                className="w-full px-3 py-2 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                Model Card Documentation (Markdown — auto-generates Hugging Face YAML frontmatter if left blank)
              </span>
              <textarea
                rows={5}
                value={readmeMarkdown}
                onChange={(e) => setReadmeMarkdown(e.target.value)}
                placeholder="# Model Architecture & Benchmarks&#10;&#10;Describe training corpora, quantization deltas, evaluation benchmarks, and intended usage..."
                className="w-full px-3 py-2 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b]"
              />
            </label>
          </div>

          {/* 4. Artifact Upload & Malware Scan */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                4. Upload Weight / Config Artifact (Max 64 MB per upload in preview)
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Magic-Header &amp; Pickle Opcode Scanner Enabled</span>
              </span>
            </div>

            <label className="block border border-dashed border-[#254654] dark:border-[#2b4850] rounded-[2px] p-6 text-center cursor-pointer hover:border-slate-400 dark:hover:border-slate-600 transition-colors">
              <FileUp className="w-6 h-6 text-[#477983] mx-auto mb-2" />
              <div className="text-xs font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                {hashing
                  ? 'Computing SHA-256 digest...'
                  : selectedFile
                    ? `Selected: ${selectedFile.name} (${formatBytes(selectedFile.size)})`
                    : 'Choose .gguf, .safetensors, .onnx, .json, .md, or checkpoint file to upload'}
              </div>
              <div className="text-xs text-[#518994] dark:text-[#6698a0] mt-1">
                Uploaded bytes are stored in the repository tree and statically scanned. Unsafe pickle payloads and executables are automatically quarantined.
              </div>
              <input
                type="file"
                accept=".gguf,.safetensors,.onnx,.bin,.pt,.pth,.ckpt,.pkl,.json,.md,.txt"
                onChange={(e) => void handleFileChange(e.target.files?.[0])}
                className="hidden"
              />
            </label>

            {selectedFile && clientSha256 && (
              <div className="p-3.5 rounded-md border border-[#1f3b47] dark:border-[#2b4850] bg-[#0b161d] dark:bg-[#05080b] text-xs space-y-1 tabular-nums">
                <div className="flex items-center justify-between font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    {selectedFile.name}
                  </span>
                  <span className="font-mono">{formatBytes(selectedFile.size)}</span>
                </div>
                <div className="font-mono text-[#63a0ab] dark:text-[#6698a0] break-all">
                  client sha256: {clientSha256}
                </div>
              </div>
            )}

            {scanResult && (
              <div
                className={`p-4 rounded-md border text-xs space-y-2 ${
                  scanResult.quarantined
                    ? 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                    : 'border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    {scanResult.quarantined ? (
                      <ShieldAlert className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                    {scanResult.quarantined
                      ? 'Upload Quarantined by Malware Scanner (Downloads Blocked)'
                      : 'Upload Flagged for Caution (Untrusted Pickle Serialization)'}
                  </span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {scanResult.artifact.scanFindings.map((f, idx) => (
                    <li key={idx}>{f}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => navigate(scanResult.repoPath)}
                  className="px-3 py-1.5 bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded font-medium"
                >
                  Inspect Repository &amp; Scan Report
                </button>
              </div>
            )}

            {error && (
              <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-md">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/models')}
                className="px-4 py-2 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#8cc0c7]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || hashing}
                className="px-5 py-2 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] disabled:opacity-50"
              >
                {submitting ? 'Publishing & Scanning...' : 'Create Repository & Publish'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
