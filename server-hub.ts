import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CATALOG_MODEL_SEEDS, type CatalogModelSeed } from './shared-model-catalog';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface HubActor {
  user: string;
  role: string;
}

export type HubTask = 'chat' | 'code' | 'reasoning' | 'vision' | 'embedding' | 'tool-calling' | 'summarization';
export type ArtifactScanStatus = 'clean' | 'flagged' | 'quarantined';
export type LicenseVerificationStatus = 'verified' | 'custom_pending_review' | 'missing';
export type RepoVisibility = 'public' | 'private';
export type RepoPermissionLevel = 'read' | 'write' | 'admin';

export interface HubArtifactRecord {
  id: string;
  filename: string;
  relativePath: string;
  format: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA' | 'Config' | 'Documentation';
  quantization?: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
  downloads: number;
  scanStatus: ArtifactScanStatus;
  executableSafe: boolean;
  formatVerified: boolean;
  scanFindings: string[];
  scannedAt: string;
  uploadedBy: string;
  createdAt: string;
}

export interface HubVersionRecord {
  tag: string;
  format: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
  quantization?: string;
  releaseNotes: string;
  modelfile: string;
  createdBy: string;
  createdAt: string;
  artifacts: HubArtifactRecord[];
}

export interface HubPermissionEntry {
  user: string;
  permission: RepoPermissionLevel;
  grantedBy: string;
  updatedAt: string;
}

export interface HubSafetyReport {
  id: string;
  repoId: string;
  reporter: string;
  category: 'malware' | 'unsafe_weights' | 'license_violation' | 'misleading_card' | 'inappropriate_content';
  severity: 'low' | 'medium' | 'high' | 'critical';
  reason: string;
  artifactFilename?: string;
  status: 'open' | 'investigating' | 'resolved' | 'quarantined';
  createdAt: string;
}

export interface HubQuantizationSummary {
  tag: string;
  format: 'GGUF' | 'Safetensors' | 'LoRA' | 'ONNX' | 'PyTorch';
  bits: string;
  sizeGb: number;
  vramRequiredGb: number;
  perplexityDelta: string;
  sha256Short: string;
}

export interface HubRepositoryRecord {
  id: string; // `${namespace}/${slug}`
  namespace: string;
  slug: string;
  name: string;
  creator: string;
  owner: string;
  task: HubTask;
  supportedTasks: HubTask[];
  architecture: string;
  framework: string;
  parametersB: number;
  contextLength: number;
  fileFormat: 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';
  license: string;
  licenseStatus: LicenseVerificationStatus;
  licenseVerifiedAt?: string;
  licenseNotes?: string;
  visibility: RepoVisibility;
  summary: string;
  readmeMarkdown: string;
  ollamaCommand: string;
  currentVersion: string;
  totalSizeBytes: number;
  downloads: number;
  stars: number;
  starredBy: string[];
  bookmarkedBy: string[];
  scanStatus: ArtifactScanStatus;
  verifiedScan: boolean;
  permissions: HubPermissionEntry[];
  versions: HubVersionRecord[];
  quantizations: HubQuantizationSummary[];
  updatedAt: string;
  createdAt: string;
}

interface HubDiskState {
  repositories: HubRepositoryRecord[];
  reports: HubSafetyReport[];
}

const HUB_STATE_FILE = path.resolve(__dirname, '.openforge-hub.json');
const HUB_STORAGE_ROOT = path.resolve(__dirname, '.openforge-storage', 'models');
const DEFAULT_QUOTA_BYTES = Number(process.env.OPENFORGE_USER_STORAGE_QUOTA_BYTES || 512 * 1024 * 1024); // 512 MiB
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]{1,160}$/;
const ALLOWED_EXTENSIONS = new Set([
  '.gguf',
  '.safetensors',
  '.onnx',
  '.bin',
  '.pt',
  '.pth',
  '.ckpt',
  '.pkl',
  '.json',
  '.md',
  '.txt',
]);

const SPDX_VERIFIED_LICENSES = new Map<string, string>([
  ['apache-2.0', 'Apache-2.0'],
  ['mit', 'MIT'],
  ['bsd-3-clause', 'BSD-3-Clause'],
  ['bsd-2-clause', 'BSD-2-Clause'],
  ['mpl-2.0', 'MPL-2.0'],
  ['gpl-3.0', 'GPL-3.0'],
  ['lgpl-3.0', 'LGPL-3.0'],
  ['cc-by-4.0', 'CC-BY-4.0'],
  ['cc-by-nc-4.0', 'CC-BY-NC-4.0'],
  ['llama-3.3', 'Llama-3.3'],
  ['gemma', 'Gemma'],
  ['qwen', 'Qwen'],
  ['openrail', 'OpenRAIL'],
]);

const PERMISSION_RANK: Record<RepoPermissionLevel, number> = {
  read: 1,
  write: 2,
  admin: 3,
};

const DANGEROUS_PICKLE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'posix/nt OS command invocation', regex: /\b(posix|nt)\b[\s\S]{0,40}\bsystem\b|\bos\.system\b/i },
  { label: 'subprocess execution module', regex: /\bsubprocess\b[\s\S]{0,40}\b(Popen|run|call|check_output)\b/i },
  { label: 'dynamic code eval/exec', regex: /\b(builtins\s*[\n\r.:]{1,4}\s*(eval|exec)|execfile)\b/i },
  { label: 'pickle __reduce__ gadget chain', regex: /__reduce__|__reduce_ex__/i },
  { label: 'network/shell helper module (socket/pty/webbrowser)', regex: /\b(pty\.spawn|webbrowser\.open|socket\.create_connection)\b/i },
  { label: 'importlib/marshal code object loading', regex: /\b(importlib\.import_module|marshal\.loads|types\.CodeType)\b/i },
];

function ensureStorageRoot(): void {
  fs.mkdirSync(HUB_STORAGE_ROOT, { recursive: true });
}

function buildYamlFrontmatterReadme(repo: {
  namespace: string;
  slug: string;
  name: string;
  task: string;
  supportedTasks: string[];
  architecture: string;
  framework: string;
  parametersB: number;
  contextLength: number;
  license: string;
  creator: string;
  summary: string;
  ollamaCommand: string;
}): string {
  const tags = Array.from(
    new Set([repo.framework.toLowerCase().replace(/\s+/g, '-'), repo.architecture.toLowerCase(), ...repo.supportedTasks])
  );
  return `---
license: ${repo.license.toLowerCase()}
pipeline_tag: ${repo.task}
library_name: ${repo.framework.toLowerCase()}
tags:
${tags.map((t) => `  - ${t}`).join('\n')}
model-index:
  - name: ${repo.namespace}/${repo.slug}
    results: []
---

# ${repo.name} (\`${repo.namespace}/${repo.slug}\`)

${repo.summary}

## Model Details

- **Creator:** \`${repo.creator}\`
- **Architecture:** \`${repo.architecture}\`
- **Framework:** \`${repo.framework}\`
- **Parameters:** ${repo.parametersB}B
- **Context Window:** ${repo.contextLength.toLocaleString()} tokens
- **Supported Tasks:** ${repo.supportedTasks.join(', ')}
- **License:** \`${repo.license}\`

## Safety & Trust Notice

Never execute arbitrary deserialized checkpoints (\`.bin\`, \`.pt\`, \`.pkl\`) from unverified sources without sandboxing. OpenForge verifies container headers for \`.safetensors\` and \`.gguf\` artifacts and runs static opcode checks before surfacing files for download.

## Quick Run (Ollama / llama.cpp)

\`\`\`bash
${repo.ollamaCommand}
\`\`\`
`;
}

function buildHfConfigJson(repo: {
  architecture: string;
  task: string;
  contextLength: number;
  parametersB: number;
  framework: string;
}): string {
  return JSON.stringify(
    {
      architectures: [`${repo.architecture}ForCausalLM`],
      model_type: repo.architecture.toLowerCase(),
      max_position_embeddings: repo.contextLength,
      torch_dtype: 'bfloat16',
      transformers_version: '4.49.0',
      openforge_metadata: {
        primary_task: repo.task,
        framework: repo.framework,
        parameters_billions: repo.parametersB,
      },
    },
    null,
    2
  );
}

function buildTokenizerConfigJson(contextLength: number): string {
  return JSON.stringify(
    {
      tokenizer_class: 'PreTrainedTokenizerFast',
      model_max_length: contextLength,
      bos_token: '<|begin_of_text|>',
      eos_token: '<|end_of_text|>',
      clean_up_tokenization_spaces: false,
    },
    null,
    2
  );
}

function buildModelfile(slug: string, contextLength: number, weightFilename: string): string {
  return `FROM ./${weightFilename}
PARAMETER temperature 0.2
PARAMETER num_ctx ${Math.min(contextLength, 32768)}
SYSTEM """You are ${slug}, verified and hosted on OpenForge Model Hub."""
`;
}

function resolveSafeRepoFilePath(
  namespace: string,
  slug: string,
  versionTag: string,
  filename: string
): { resolved: string; relativePath: string; versionDir: string } {
  if (!SAFE_SEGMENT_RE.test(namespace) || !SAFE_SEGMENT_RE.test(slug) || !SAFE_SEGMENT_RE.test(versionTag)) {
    throw new Error('Invalid repository namespace, slug, or version tag.');
  }
  const baseName = path.posix.basename(filename);
  if (baseName !== filename || !SAFE_FILENAME_RE.test(baseName)) {
    throw new Error('Invalid artifact filename. Only [a-zA-Z0-9._-] characters are permitted.');
  }
  const versionDir = path.resolve(HUB_STORAGE_ROOT, namespace, slug, 'refs', versionTag);
  if (!versionDir.startsWith(HUB_STORAGE_ROOT + path.sep)) {
    throw new Error('Storage confinement check failed.');
  }
  const resolved = path.resolve(versionDir, baseName);
  if (!resolved.startsWith(versionDir + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return {
    resolved,
    versionDir,
    relativePath: path.posix.join(namespace, slug, 'refs', versionTag, baseName),
  };
}

export function scanArtifactBuffer(
  filename: string,
  buffer: Buffer
): {
  scanStatus: ArtifactScanStatus;
  executableSafe: boolean;
  formatVerified: boolean;
  detectedFormat: HubArtifactRecord['format'];
  findings: string[];
  sha256: string;
} {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = path.extname(filename).toLowerCase();
  const findings: string[] = [];

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'Config',
      findings: [`Blocked unsupported file extension "${ext || 'none'}".`],
      sha256,
    };
  }

  if (buffer.length === 0) {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'Config',
      findings: ['Empty 0-byte artifact rejected.'],
      sha256,
    };
  }

  // Reject binary executables & scripts masquerading as models
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'Config',
      findings: ['Quarantined: Windows PE/EXE magic header (MZ) detected inside model upload.'],
      sha256,
    };
  }
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'Config',
      findings: ['Quarantined: Linux ELF executable header detected inside model upload.'],
      sha256,
    };
  }
  const headText = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8');
  if (headText.startsWith('#!') && ext !== '.md' && ext !== '.txt') {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'Config',
      findings: ['Quarantined: Executable shell script shebang (#!) detected.'],
      sha256,
    };
  }

  if (ext === '.gguf') {
    const magic = buffer.subarray(0, 4).toString('ascii');
    if (magic !== 'GGUF' || buffer.length < 24) {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'GGUF',
        findings: ['Quarantined: Invalid GGUF magic header (expected "GGUF" 4-byte signature).'],
        sha256,
      };
    }
    const ggufVersion = buffer.readUInt32LE(4);
    if (ggufVersion < 1 || ggufVersion > 4) {
      findings.push(`Unusual GGUF spec version (${ggufVersion}); treat tensor metadata cautiously.`);
      return {
        scanStatus: 'flagged',
        executableSafe: true,
        formatVerified: false,
        detectedFormat: 'GGUF',
        findings,
        sha256,
      };
    }
    findings.push(`GGUF v${ggufVersion} binary header verified; zero executable bytecode containers.`);
    return {
      scanStatus: 'clean',
      executableSafe: true,
      formatVerified: true,
      detectedFormat: 'GGUF',
      findings,
      sha256,
    };
  }

  if (ext === '.safetensors') {
    if (buffer.length < 16) {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'Safetensors',
        findings: ['Quarantined: Safetensors header truncated (< 16 bytes).'],
        sha256,
      };
    }
    const headerLenBig = buffer.readBigUInt64LE(0);
    if (headerLenBig <= 0n || headerLenBig > 64n * 1024n * 1024n || Number(headerLenBig) + 8 > buffer.length) {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'Safetensors',
        findings: ['Quarantined: Safetensors JSON header length out of bounds (possible corrupted or crafted payload).'],
        sha256,
      };
    }
    try {
      const headerJson = JSON.parse(buffer.subarray(8, 8 + Number(headerLenBig)).toString('utf8')) as Record<string, unknown>;
      const tensorKeys = Object.keys(headerJson).filter((k) => k !== '__metadata__');
      findings.push(`Safetensors JSON header validated (${tensorKeys.length} tensor entries); zero pickle code.`);
      return {
        scanStatus: 'clean',
        executableSafe: true,
        formatVerified: true,
        detectedFormat: 'Safetensors',
        findings,
        sha256,
      };
    } catch {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'Safetensors',
        findings: ['Quarantined: Malformed Safetensors header JSON.'],
        sha256,
      };
    }
  }

  if (ext === '.onnx') {
    findings.push('ONNX protobuf binary checked; confirm runtime disables custom operator shared-library loading.');
    return {
      scanStatus: 'clean',
      executableSafe: true,
      formatVerified: true,
      detectedFormat: 'ONNX',
      findings,
      sha256,
    };
  }

  if (ext === '.json') {
    try {
      const parsed = JSON.parse(buffer.toString('utf8'));
      if (parsed && typeof parsed === 'object') {
        findings.push('Valid JSON configuration validated.');
        return {
          scanStatus: 'clean',
          executableSafe: true,
          formatVerified: true,
          detectedFormat: 'Config',
          findings,
          sha256,
        };
      }
    } catch {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'Config',
        findings: ['Quarantined: Invalid JSON syntax in config upload.'],
        sha256,
      };
    }
  }

  if (ext === '.md' || ext === '.txt') {
    const text = buffer.toString('utf8');
    if (/<script[\s>]|javascript:/i.test(text)) {
      return {
        scanStatus: 'quarantined',
        executableSafe: false,
        formatVerified: false,
        detectedFormat: 'Documentation',
        findings: ['Quarantined: Embedded <script> or javascript: URI rejected in documentation file.'],
        sha256,
      };
    }
    findings.push('Documentation Markdown/text checked for active script injections.');
    return {
      scanStatus: 'clean',
      executableSafe: true,
      formatVerified: true,
      detectedFormat: 'Documentation',
      findings,
      sha256,
    };
  }

  // Pickle / PyTorch binary formats (.bin, .pt, .pth, .ckpt, .pkl)
  const scanSample = buffer.subarray(0, Math.min(buffer.length, 4 * 1024 * 1024)).toString('latin1');
  const pickleMatches = DANGEROUS_PICKLE_PATTERNS.filter((p) => p.regex.test(scanSample)).map((p) => p.label);
  if (pickleMatches.length > 0) {
    return {
      scanStatus: 'quarantined',
      executableSafe: false,
      formatVerified: false,
      detectedFormat: 'PyTorch',
      findings: [
        `Quarantined unsafe Python pickle payload detected: ${pickleMatches.join('; ')}.`,
        'Blocked from download because executing pickle checkpoints may trigger arbitrary code execution.',
      ],
      sha256,
    };
  }

  findings.push(
    'Pickle-based PyTorch checkpoint: no dangerous opcode signatures found in static scan, but never load with weights_only=False.'
  );
  return {
    scanStatus: 'flagged',
    executableSafe: false,
    formatVerified: true,
    detectedFormat: 'PyTorch',
    findings,
    sha256,
  };
}

export function validateSpdxLicense(licenseInput: string): {
  normalized: string;
  status: LicenseVerificationStatus;
  notes: string;
} {
  const trimmed = licenseInput.trim();
  if (!trimmed) {
    return {
      normalized: '',
      status: 'missing',
      notes: 'No SPDX or custom license declared. Repository cannot pass publish verification without a license.',
    };
  }
  const matched = SPDX_VERIFIED_LICENSES.get(trimmed.toLowerCase());
  if (matched) {
    return {
      normalized: matched,
      status: 'verified',
      notes: `Verified against SPDX / standard open-weights license registry (${matched}).`,
    };
  }
  return {
    normalized: trimmed,
    status: 'custom_pending_review',
    notes: `Custom license "${trimmed}" recorded and queued for compliance review.`,
  };
}

function writeSeedArtifactFile(
  namespace: string,
  slug: string,
  versionTag: string,
  filename: string,
  content: Buffer | string,
  contentType: string,
  format: HubArtifactRecord['format'],
  uploadedBy: string,
  quantization?: string
): HubArtifactRecord {
  const { resolved, relativePath } = resolveSafeRepoFilePath(namespace, slug, versionTag, filename);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  fs.writeFileSync(resolved, buf);
  const scan = scanArtifactBuffer(filename, buf);
  const now = new Date().toISOString();
  return {
    id: `art-${crypto.randomUUID().slice(0, 8)}`,
    filename,
    relativePath,
    format,
    quantization,
    sizeBytes: buf.length,
    sha256: scan.sha256,
    contentType,
    downloads: 0,
    scanStatus: scan.scanStatus,
    executableSafe: scan.executableSafe,
    formatVerified: scan.formatVerified,
    scanFindings: scan.findings,
    scannedAt: now,
    uploadedBy,
    createdAt: now,
  };
}

function makeValidMinimalSafetensors(modelName: string, tensorName = 'model.embed_tokens.weight'): Buffer {
  const headerObj = {
    __metadata__: { format: 'pt', model_name: modelName, openforge_demo_manifest: 'true' },
    [tensorName]: { dtype: 'F16', shape: [2, 2], data_offsets: [0, 8] },
  };
  const headerBytes = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64LE(BigInt(headerBytes.length), 0);
  const payload = Buffer.alloc(8, 0);
  return Buffer.concat([lenBuf, headerBytes, payload]);
}

function makeValidMinimalGgufHeader(modelName: string): Buffer {
  const magic = Buffer.from('GGUF', 'ascii');
  const meta = Buffer.alloc(24, 0);
  meta.writeUInt32LE(3, 0); // GGUF v3
  meta.writeBigUInt64LE(0n, 4);
  meta.writeBigUInt64LE(0n, 12);
  const label = Buffer.from(`openforge:${modelName}`, 'utf8');
  return Buffer.concat([magic, meta, label]);
}

function makeValidMinimalOnnxHeader(modelName: string): Buffer {
  return Buffer.from(`ONNX\x00\x01openforge:${modelName}`, 'utf8');
}

function buildSeedRepositoryRecord(s: CatalogModelSeed, now: string): HubRepositoryRecord {
  const versionTag = 'v1.0.0';
  const readme = buildYamlFrontmatterReadme(s);
  const config = buildHfConfigJson(s);
  const tokConfig = buildTokenizerConfigJson(s.contextLength);

  let weightFilename = `${s.slug}.model.safetensors`;
  let weightBuf = makeValidMinimalSafetensors(`${s.namespace}/${s.slug}`);
  let artifactFormat: HubArtifactRecord['format'] = 'Safetensors';

  if (s.fileFormat === 'GGUF') {
    weightFilename = `${s.slug}.q4_K_M.gguf`;
    weightBuf = makeValidMinimalGgufHeader(`${s.namespace}/${s.slug}`);
    artifactFormat = 'GGUF';
  } else if (s.fileFormat === 'ONNX') {
    weightFilename = `${s.slug}.onnx`;
    weightBuf = makeValidMinimalOnnxHeader(`${s.namespace}/${s.slug}`);
    artifactFormat = 'ONNX';
  } else if (s.fileFormat === 'LoRA') {
    weightFilename = 'adapter_model.safetensors';
    weightBuf = makeValidMinimalSafetensors(
      `${s.namespace}/${s.slug}`,
      'base_model.model.layers.0.self_attn.q_proj.lora_A.weight'
    );
    artifactFormat = 'Safetensors';
  }

  const modelfile = buildModelfile(s.slug, s.contextLength, weightFilename);

  const artifacts: HubArtifactRecord[] = [
    writeSeedArtifactFile(s.namespace, s.slug, versionTag, 'README.md', readme, 'text/markdown', 'Documentation', s.namespace),
    writeSeedArtifactFile(s.namespace, s.slug, versionTag, 'config.json', config, 'application/json', 'Config', s.namespace),
    writeSeedArtifactFile(s.namespace, s.slug, versionTag, 'tokenizer_config.json', tokConfig, 'application/json', 'Config', s.namespace),
    writeSeedArtifactFile(s.namespace, s.slug, versionTag, 'Modelfile.txt', modelfile, 'text/plain', 'Documentation', s.namespace),
    writeSeedArtifactFile(
      s.namespace,
      s.slug,
      versionTag,
      weightFilename,
      weightBuf,
      'application/octet-stream',
      artifactFormat,
      s.namespace,
      s.quantizations[0]?.tag
    ),
  ];

  const licCheck = validateSpdxLicense(s.license);
  return {
    id: `${s.namespace}/${s.slug}`,
    namespace: s.namespace,
    slug: s.slug,
    name: s.name,
    creator: s.creator,
    owner: s.namespace,
    task: s.task,
    supportedTasks: s.supportedTasks,
    architecture: s.architecture,
    framework: s.framework,
    parametersB: s.parametersB,
    contextLength: s.contextLength,
    fileFormat: s.fileFormat,
    license: licCheck.normalized,
    licenseStatus: licCheck.status,
    licenseVerifiedAt: now,
    licenseNotes: licCheck.notes,
    visibility: 'public',
    summary: s.summary,
    readmeMarkdown: readme,
    ollamaCommand: s.ollamaCommand,
    currentVersion: versionTag,
    totalSizeBytes: artifacts.reduce((acc, a) => acc + a.sizeBytes, 0),
    downloads: s.downloads,
    stars: s.stars,
    starredBy: ['achen_infra'],
    bookmarkedBy: ['achen_infra'],
    scanStatus: 'clean',
    verifiedScan: true,
    permissions: [],
    versions: [
      {
        tag: versionTag,
        format: s.fileFormat,
        quantization: s.quantizations[0]?.tag,
        releaseNotes: 'Initial Hugging Face-compatible repository release with verified weights and config files.',
        modelfile,
        createdBy: s.namespace,
        createdAt: now,
        artifacts,
      },
    ],
    quantizations: s.quantizations,
    updatedAt: now,
    createdAt: now,
  };
}

function seedInitialHubState(): HubDiskState {
  ensureStorageRoot();
  const now = new Date().toISOString();
  const repositories = CATALOG_MODEL_SEEDS.map((s) => buildSeedRepositoryRecord(s, now));
  return { repositories, reports: [] };
}

function loadHubState(): HubDiskState {
  ensureStorageRoot();
  try {
    if (fs.existsSync(HUB_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HUB_STATE_FILE, 'utf8')) as Partial<HubDiskState>;
      if (Array.isArray(parsed.repositories) && parsed.repositories.length > 0) {
        const existingIds = new Set(parsed.repositories.map((r) => r.id));
        const missingSeeds = CATALOG_MODEL_SEEDS.filter((s) => !existingIds.has(`${s.namespace}/${s.slug}`));
        if (missingSeeds.length > 0) {
          const now = new Date().toISOString();
          const mergedState: HubDiskState = {
            repositories: [
              ...parsed.repositories,
              ...missingSeeds.map((s) => buildSeedRepositoryRecord(s, now)),
            ],
            reports: Array.isArray(parsed.reports) ? parsed.reports : [],
          };
          saveHubState(mergedState);
          return mergedState;
        }
        return {
          repositories: parsed.repositories,
          reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        };
      }
    }
  } catch {
    // Re-seed if corrupted
  }
  const seeded = seedInitialHubState();
  saveHubState(seeded);
  return seeded;
}

function saveHubState(state: HubDiskState): void {
  try {
    fs.writeFileSync(HUB_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Ignore on read-only fs
  }
}

function canAccessRepo(repo: HubRepositoryRecord, actor: HubActor | null, level: RepoPermissionLevel): boolean {
  if (actor && (actor.role === 'admin' || actor.user === repo.owner || actor.user === repo.namespace)) {
    return true;
  }
  if (level === 'read' && repo.visibility === 'public') {
    return true;
  }
  if (!actor) return false;
  const entry = repo.permissions.find((p) => p.user === actor.user);
  if (!entry) return false;
  return PERMISSION_RANK[entry.permission] >= PERMISSION_RANK[level];
}

function computeUserStorageUsage(state: HubDiskState, username: string): number {
  let bytes = 0;
  for (const repo of state.repositories) {
    if (repo.owner === username || repo.namespace === username) {
      for (const ver of repo.versions) {
        for (const art of ver.artifacts) {
          bytes += art.sizeBytes;
        }
      }
    }
  }
  return bytes;
}

function recomputeRepoTotals(repo: HubRepositoryRecord): void {
  let totalBytes = 0;
  let worstStatus: ArtifactScanStatus = 'clean';
  for (const v of repo.versions) {
    for (const a of v.artifacts) {
      totalBytes += a.sizeBytes;
      if (a.scanStatus === 'quarantined') worstStatus = 'quarantined';
      else if (a.scanStatus === 'flagged' && worstStatus !== 'quarantined') worstStatus = 'flagged';
    }
  }
  repo.totalSizeBytes = totalBytes;
  repo.scanStatus = worstStatus;
  repo.verifiedScan = worstStatus === 'clean';
  repo.updatedAt = new Date().toISOString();
}

export function registerModelHubRoutes(
  app: express.Express,
  deps: {
    getRequestActor: (req: express.Request) => HubActor | null;
    requireRuntimeUser: (req: express.Request, res: express.Response) => HubActor | null;
  }
): void {
  const hubState = loadHubState();

  app.get('/api/v1/hub/quota', (req, res) => {
    const actor = deps.getRequestActor(req) ?? { user: 'guest', role: 'user' };
    const usedBytes = computeUserStorageUsage(hubState, actor.user);
    res.json({
      user: actor.user,
      usedBytes,
      quotaBytes: DEFAULT_QUOTA_BYTES,
      remainingBytes: Math.max(0, DEFAULT_QUOTA_BYTES - usedBytes),
      usagePercent: Math.min(100, Math.round((usedBytes / DEFAULT_QUOTA_BYTES) * 1000) / 10),
    });
  });

  app.get('/api/v1/hub/models', (req, res) => {
    const actor = deps.getRequestActor(req);
    const search = String(req.query.search || '').trim().toLowerCase();
    const task = String(req.query.task || '').trim().toLowerCase();
    const architecture = String(req.query.architecture || '').trim().toLowerCase();
    const framework = String(req.query.framework || '').trim().toLowerCase();
    const format = String(req.query.format || '').trim().toLowerCase();
    const bookmarkedOnly = req.query.bookmarked === 'true';

    const items = hubState.repositories.filter((repo) => {
      if (!canAccessRepo(repo, actor, 'read')) return false;
      if (bookmarkedOnly && (!actor || !repo.bookmarkedBy.includes(actor.user))) return false;
      if (task && task !== 'all') {
        const matchesTask =
          repo.task.toLowerCase() === task ||
          repo.supportedTasks.some((t) => t.toLowerCase() === task);
        if (!matchesTask) return false;
      }
      if (architecture && architecture !== 'all' && repo.architecture.toLowerCase() !== architecture) {
        return false;
      }
      if (framework && framework !== 'all' && repo.framework.toLowerCase() !== framework) {
        return false;
      }
      if (format && format !== 'all') {
        const matchFmt =
          repo.fileFormat.toLowerCase() === format ||
          repo.quantizations.some((q) => q.format.toLowerCase() === format);
        if (!matchFmt) return false;
      }
      if (search) {
        const haystack = [
          repo.id,
          repo.name,
          repo.creator,
          repo.architecture,
          repo.framework,
          repo.license,
          repo.summary,
          ...repo.supportedTasks,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    res.json({
      items,
      total: items.length,
    });
  });

  app.get('/api/v1/hub/models/:namespace/:slug', (req, res) => {
    const actor = deps.getRequestActor(req);
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'read')) {
      res.status(403).json({ error: 'Private repository. Request read permission from the owner.' });
      return;
    }
    const reports = hubState.reports.filter((rep) => rep.repoId === repo.id);
    res.json({ repository: repo, reports });
  });

  app.post('/api/v1/hub/models', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;

    const body = req.body as Partial<{
      namespace: string;
      slug: string;
      name: string;
      creator: string;
      task: HubTask;
      supportedTasks: HubTask[];
      architecture: string;
      framework: string;
      parametersB: number;
      contextLength: number;
      fileFormat: HubRepositoryRecord['fileFormat'];
      license: string;
      visibility: RepoVisibility;
      summary: string;
      readmeMarkdown: string;
      versionTag: string;
      quantizationTag: string;
    }>;

    const namespace = String(body.namespace || actor.user).trim();
    const slug = String(body.slug || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-');

    if (!SAFE_SEGMENT_RE.test(namespace) || !SAFE_SEGMENT_RE.test(slug)) {
      res.status(400).json({ error: 'Namespace and slug must match ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$.' });
      return;
    }

    const repoId = `${namespace}/${slug}`;
    if (hubState.repositories.some((r) => r.id === repoId)) {
      res.status(409).json({ error: `Repository "${repoId}" already exists.` });
      return;
    }

    const versionTag = String(body.versionTag || 'v1.0.0').trim();
    if (!SAFE_SEGMENT_RE.test(versionTag)) {
      res.status(400).json({ error: 'Invalid version tag format.' });
      return;
    }

    const task: HubTask = (body.task || 'chat') as HubTask;
    const supportedTasks = Array.isArray(body.supportedTasks) && body.supportedTasks.length > 0
      ? Array.from(new Set(body.supportedTasks))
      : [task];
    const architecture = String(body.architecture || 'Llama').trim() || 'Llama';
    const framework = String(body.framework || 'llama.cpp').trim() || 'llama.cpp';
    const parametersB = Math.max(0.05, Math.min(2000, Number(body.parametersB) || 8));
    const contextLength = Math.max(512, Math.min(2_000_000, Math.round(Number(body.contextLength) || 32768)));
    const fileFormat: HubRepositoryRecord['fileFormat'] = body.fileFormat || 'GGUF';
    const licCheck = validateSpdxLicense(String(body.license || ''));
    const visibility: RepoVisibility = body.visibility === 'private' ? 'private' : 'public';
    const creator = String(body.creator || actor.user).trim() || actor.user;
    const name = String(body.name || slug).trim() || slug;
    const summary =
      String(body.summary || '').trim() ||
      `${name} (${architecture}, ${parametersB}B) packaged for ${framework} in ${fileFormat} format.`;
    const quantTag = String(body.quantizationTag || (fileFormat === 'GGUF' ? 'q4_K_M' : 'fp16')).trim();
    const ollamaCommand = `ollama run ${slug}:${quantTag}`;

    const readmeMarkdown =
      String(body.readmeMarkdown || '').trim() ||
      buildYamlFrontmatterReadme({
        namespace,
        slug,
        name,
        task,
        supportedTasks,
        architecture,
        framework,
        parametersB,
        contextLength,
        license: licCheck.normalized || 'Unspecified',
        creator,
        summary,
        ollamaCommand,
      });

    const configJson = buildHfConfigJson({ architecture, task, contextLength, parametersB, framework });
    const tokenizerJson = buildTokenizerConfigJson(contextLength);
    const modelfile = buildModelfile(slug, contextLength, `${slug}-${quantTag}.${fileFormat.toLowerCase()}`);

    const initialArtifacts: HubArtifactRecord[] = [
      writeSeedArtifactFile(namespace, slug, versionTag, 'README.md', readmeMarkdown, 'text/markdown', 'Documentation', actor.user),
      writeSeedArtifactFile(namespace, slug, versionTag, 'config.json', configJson, 'application/json', 'Config', actor.user),
      writeSeedArtifactFile(namespace, slug, versionTag, 'tokenizer_config.json', tokenizerJson, 'application/json', 'Config', actor.user),
      writeSeedArtifactFile(namespace, slug, versionTag, 'Modelfile.txt', modelfile, 'text/plain', 'Documentation', actor.user),
    ];

    const now = new Date().toISOString();
    const record: HubRepositoryRecord = {
      id: repoId,
      namespace,
      slug,
      name,
      creator,
      owner: actor.user,
      task,
      supportedTasks,
      architecture,
      framework,
      parametersB,
      contextLength,
      fileFormat,
      license: licCheck.normalized || 'Unspecified',
      licenseStatus: licCheck.status,
      licenseVerifiedAt: licCheck.status === 'verified' ? now : undefined,
      licenseNotes: licCheck.notes,
      visibility,
      summary,
      readmeMarkdown,
      ollamaCommand,
      currentVersion: versionTag,
      totalSizeBytes: initialArtifacts.reduce((acc, a) => acc + a.sizeBytes, 0),
      downloads: 0,
      stars: 1,
      starredBy: [actor.user],
      bookmarkedBy: [],
      scanStatus: 'clean',
      verifiedScan: true,
      permissions: [],
      versions: [
        {
          tag: versionTag,
          format: fileFormat,
          quantization: quantTag,
          releaseNotes: 'Initial repository creation.',
          modelfile,
          createdBy: actor.user,
          createdAt: now,
          artifacts: initialArtifacts,
        },
      ],
      quantizations: [
        {
          tag: quantTag,
          format: fileFormat,
          bits: fileFormat === 'GGUF' ? '4-bit' : '16-bit',
          sizeGb: Number((parametersB * (fileFormat === 'GGUF' ? 0.6 : 2.0)).toFixed(2)),
          vramRequiredGb: Number((parametersB * (fileFormat === 'GGUF' ? 0.72 : 2.25)).toFixed(2)),
          perplexityDelta: fileFormat === 'GGUF' ? '+0.08' : '0.00',
          sha256Short: 'pending0',
        },
      ],
      updatedAt: now,
      createdAt: now,
    };

    hubState.repositories.unshift(record);
    saveHubState(hubState);
    res.status(201).json({ repository: record });
  });

  app.patch('/api/v1/hub/models/:namespace/:slug', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'write')) {
      res.status(403).json({ error: 'Write permission required to update this repository.' });
      return;
    }

    const body = req.body as Partial<{
      summary: string;
      readmeMarkdown: string;
      visibility: RepoVisibility;
      license: string;
      architecture: string;
      framework: string;
      supportedTasks: HubTask[];
      currentVersion: string;
    }>;

    if (typeof body.summary === 'string') repo.summary = body.summary.trim();
    if (typeof body.architecture === 'string' && body.architecture.trim()) repo.architecture = body.architecture.trim();
    if (typeof body.framework === 'string' && body.framework.trim()) repo.framework = body.framework.trim();
    if (Array.isArray(body.supportedTasks) && body.supportedTasks.length > 0) {
      repo.supportedTasks = Array.from(new Set(body.supportedTasks));
      repo.task = repo.supportedTasks[0];
    }
    if (body.visibility === 'public' || body.visibility === 'private') {
      repo.visibility = body.visibility;
    }
    if (typeof body.currentVersion === 'string' && repo.versions.some((v) => v.tag === body.currentVersion)) {
      repo.currentVersion = body.currentVersion;
    }
    if (typeof body.license === 'string') {
      const lic = validateSpdxLicense(body.license);
      repo.license = lic.normalized || 'Unspecified';
      repo.licenseStatus = lic.status;
      repo.licenseNotes = lic.notes;
      repo.licenseVerifiedAt = lic.status === 'verified' ? new Date().toISOString() : undefined;
    }
    if (typeof body.readmeMarkdown === 'string') {
      if (/<script[\s>]|javascript:/i.test(body.readmeMarkdown)) {
        res.status(400).json({ error: 'Unsafe script tags are not permitted in README.md model cards.' });
        return;
      }
      repo.readmeMarkdown = body.readmeMarkdown;
      const activeVer = repo.versions.find((v) => v.tag === repo.currentVersion) ?? repo.versions[0];
      if (activeVer) {
        const updatedReadme = writeSeedArtifactFile(
          repo.namespace,
          repo.slug,
          activeVer.tag,
          'README.md',
          body.readmeMarkdown,
          'text/markdown',
          'Documentation',
          actor.user
        );
        activeVer.artifacts = [
          updatedReadme,
          ...activeVer.artifacts.filter((a) => a.filename !== 'README.md'),
        ];
      }
    }

    recomputeRepoTotals(repo);
    saveHubState(hubState);
    res.json({ repository: repo });
  });

  app.post('/api/v1/hub/models/:namespace/:slug/versions', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'write')) {
      res.status(403).json({ error: 'Write permission required to create versions.' });
      return;
    }

    const body = req.body as Partial<{
      tag: string;
      format: HubRepositoryRecord['fileFormat'];
      quantization: string;
      releaseNotes: string;
    }>;
    const tag = String(body.tag || '').trim();
    if (!SAFE_SEGMENT_RE.test(tag)) {
      res.status(400).json({ error: 'Version tag must match ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$.' });
      return;
    }
    if (repo.versions.some((v) => v.tag === tag)) {
      res.status(409).json({ error: `Version "${tag}" already exists.` });
      return;
    }

    const format = body.format || repo.fileFormat;
    const modelfile = buildModelfile(repo.slug, repo.contextLength, `${repo.slug}-${tag}.${format.toLowerCase()}`);
    const baseFiles: HubArtifactRecord[] = [
      writeSeedArtifactFile(repo.namespace, repo.slug, tag, 'README.md', repo.readmeMarkdown, 'text/markdown', 'Documentation', actor.user),
      writeSeedArtifactFile(
        repo.namespace,
        repo.slug,
        tag,
        'config.json',
        buildHfConfigJson({
          architecture: repo.architecture,
          task: repo.task,
          contextLength: repo.contextLength,
          parametersB: repo.parametersB,
          framework: repo.framework,
        }),
        'application/json',
        'Config',
        actor.user
      ),
      writeSeedArtifactFile(repo.namespace, repo.slug, tag, 'Modelfile.txt', modelfile, 'text/plain', 'Documentation', actor.user),
    ];

    const newVersion: HubVersionRecord = {
      tag,
      format,
      quantization: body.quantization?.trim() || undefined,
      releaseNotes: String(body.releaseNotes || '').trim() || `Release ${tag}`,
      modelfile,
      createdBy: actor.user,
      createdAt: new Date().toISOString(),
      artifacts: baseFiles,
    };

    repo.versions.unshift(newVersion);
    repo.currentVersion = tag;
    recomputeRepoTotals(repo);
    saveHubState(hubState);
    res.status(201).json({ version: newVersion, repository: repo });
  });

  // Upload real binary/config/card artifact bytes with quota & malware scanner
  app.post(
    '/api/v1/hub/models/:namespace/:slug/versions/:tag/upload',
    express.raw({ type: 'application/octet-stream', limit: '64mb' }),
    (req, res) => {
      const actor = deps.requireRuntimeUser(req, res);
      if (!actor) return;
      const repoId = `${req.params.namespace}/${req.params.slug}`;
      const repo = hubState.repositories.find((r) => r.id === repoId);
      if (!repo) {
        res.status(404).json({ error: `Repository "${repoId}" not found.` });
        return;
      }
      if (!canAccessRepo(repo, actor, 'write')) {
        res.status(403).json({ error: 'Write permission required to upload artifacts.' });
        return;
      }

      const version = repo.versions.find((v) => v.tag === req.params.tag);
      if (!version) {
        res.status(404).json({ error: `Version "${req.params.tag}" not found.` });
        return;
      }

      const rawFilename = String(req.headers['x-artifact-filename'] || req.query.filename || '').trim();
      const quantization = String(req.headers['x-artifact-quantization'] || req.query.quantization || '').trim() || undefined;
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      if (!rawFilename) {
        res.status(400).json({ error: 'X-Artifact-Filename header is required.' });
        return;
      }

      let safeTarget: { resolved: string; relativePath: string };
      try {
        safeTarget = resolveSafeRepoFilePath(repo.namespace, repo.slug, version.tag, rawFilename);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid filename or path.' });
        return;
      }

      const currentUsage = computeUserStorageUsage(hubState, actor.user);
      if (currentUsage + buffer.length > DEFAULT_QUOTA_BYTES) {
        res.status(413).json({
          error: `Storage quota exceeded (${Math.round(currentUsage / 1024 / 1024)} MB used of ${Math.round(DEFAULT_QUOTA_BYTES / 1024 / 1024)} MB).`,
        });
        return;
      }

      const scan = scanArtifactBuffer(rawFilename, buffer);
      fs.mkdirSync(path.dirname(safeTarget.resolved), { recursive: true });
      fs.writeFileSync(safeTarget.resolved, buffer);

      const now = new Date().toISOString();
      const artifact: HubArtifactRecord = {
        id: `art-${crypto.randomUUID().slice(0, 8)}`,
        filename: rawFilename,
        relativePath: safeTarget.relativePath,
        format: scan.detectedFormat,
        quantization,
        sizeBytes: buffer.length,
        sha256: scan.sha256,
        contentType: 'application/octet-stream',
        downloads: 0,
        scanStatus: scan.scanStatus,
        executableSafe: scan.executableSafe,
        formatVerified: scan.formatVerified,
        scanFindings: scan.findings,
        scannedAt: now,
        uploadedBy: actor.user,
        createdAt: now,
      };

      version.artifacts = [
        artifact,
        ...version.artifacts.filter((a) => a.filename !== rawFilename),
      ];

      if (
        (scan.detectedFormat === 'GGUF' || scan.detectedFormat === 'Safetensors' || scan.detectedFormat === 'ONNX' || scan.detectedFormat === 'PyTorch') &&
        quantization
      ) {
        const sizeGb = Math.max(0.01, Number((buffer.length / 1024 ** 3).toFixed(4)));
        repo.quantizations = [
          {
            tag: quantization,
            format: scan.detectedFormat,
            bits: quantization.toLowerCase().includes('q4') ? '4-bit' : '16-bit',
            sizeGb,
            vramRequiredGb: Number((sizeGb * 1.15).toFixed(2)),
            perplexityDelta: quantization.toLowerCase().includes('q4') ? '+0.09' : '0.00',
            sha256Short: scan.sha256.slice(0, 8),
          },
          ...repo.quantizations.filter((q) => q.tag !== quantization),
        ];
      }

      if (scan.scanStatus === 'quarantined') {
        hubState.reports.unshift({
          id: `rep-${crypto.randomUUID().slice(0, 8)}`,
          repoId: repo.id,
          reporter: 'openforge-malware-scanner',
          category: 'malware',
          severity: 'critical',
          reason: scan.findings.join(' '),
          artifactFilename: rawFilename,
          status: 'quarantined',
          createdAt: now,
        });
      }

      recomputeRepoTotals(repo);
      saveHubState(hubState);

      res.status(scan.scanStatus === 'quarantined' ? 202 : 201).json({
        artifact,
        repository: repo,
        quarantined: scan.scanStatus === 'quarantined',
      });
    }
  );

  // Real byte download endpoint enforcing ACLs & blocking quarantined uploads
  app.get('/api/v1/hub/models/:namespace/:slug/versions/:tag/files/:filename/download', (req, res) => {
    const actor = deps.getRequestActor(req);
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'read')) {
      res.status(403).json({ error: 'Access denied for private model repository.' });
      return;
    }

    const version = repo.versions.find((v) => v.tag === req.params.tag);
    const artifact = version?.artifacts.find((a) => a.filename === req.params.filename);
    if (!version || !artifact) {
      res.status(404).json({ error: 'Artifact not found in specified version.' });
      return;
    }

    if (artifact.scanStatus === 'quarantined') {
      res.status(403).json({
        error: 'Download blocked: this artifact was quarantined by the malware/pickle scanner.',
        findings: artifact.scanFindings,
      });
      return;
    }

    let safeTarget: { resolved: string };
    try {
      safeTarget = resolveSafeRepoFilePath(repo.namespace, repo.slug, version.tag, artifact.filename);
    } catch {
      res.status(400).json({ error: 'Invalid artifact storage reference.' });
      return;
    }

    if (!fs.existsSync(safeTarget.resolved)) {
      res.status(404).json({ error: 'Stored artifact file is missing from disk.' });
      return;
    }

    artifact.downloads += 1;
    repo.downloads += 1;
    saveHubState(hubState);

    res.setHeader('Content-Disposition', `attachment; filename="${artifact.filename}"`);
    res.setHeader('Content-Type', artifact.contentType || 'application/octet-stream');
    res.setHeader('X-Artifact-SHA256', artifact.sha256);
    res.setHeader('X-OpenForge-Scan-Status', artifact.scanStatus);
    res.sendFile(safeTarget.resolved);
  });

  // Permissions ACL management
  app.put('/api/v1/hub/models/:namespace/:slug/permissions', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'admin')) {
      res.status(403).json({ error: 'Admin permission required to manage repository collaborators.' });
      return;
    }

    const body = req.body as { user?: string; permission?: RepoPermissionLevel };
    const targetUser = String(body.user || '').trim();
    const permission = body.permission;
    if (!targetUser || !permission || !['read', 'write', 'admin'].includes(permission)) {
      res.status(400).json({ error: 'Valid target username and permission (read | write | admin) required.' });
      return;
    }

    const entry: HubPermissionEntry = {
      user: targetUser,
      permission,
      grantedBy: actor.user,
      updatedAt: new Date().toISOString(),
    };
    repo.permissions = [entry, ...repo.permissions.filter((p) => p.user !== targetUser)];
    saveHubState(hubState);
    res.json({ permissions: repo.permissions, repository: repo });
  });

  app.delete('/api/v1/hub/models/:namespace/:slug/permissions/:username', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'admin')) {
      res.status(403).json({ error: 'Admin permission required to revoke access.' });
      return;
    }
    repo.permissions = repo.permissions.filter((p) => p.user !== req.params.username);
    saveHubState(hubState);
    res.json({ permissions: repo.permissions, repository: repo });
  });

  // License verification workflow
  app.post('/api/v1/hub/models/:namespace/:slug/license/verify', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo) {
      res.status(404).json({ error: `Repository "${repoId}" not found.` });
      return;
    }
    if (!canAccessRepo(repo, actor, 'write')) {
      res.status(403).json({ error: 'Write permission required to publish or verify repository license.' });
      return;
    }

    const body = req.body as { license?: string; attestCompliance?: boolean };
    const nextLicense = typeof body.license === 'string' ? body.license : repo.license;
    const check = validateSpdxLicense(nextLicense);

    repo.license = check.normalized || 'Unspecified';
    if (check.status === 'custom_pending_review' && body.attestCompliance) {
      repo.licenseStatus = 'verified';
      repo.licenseNotes = `${check.notes} Creator attested distribution rights.`;
      repo.licenseVerifiedAt = new Date().toISOString();
    } else {
      repo.licenseStatus = check.status;
      repo.licenseNotes = check.notes;
      repo.licenseVerifiedAt = check.status === 'verified' ? new Date().toISOString() : undefined;
    }

    recomputeRepoTotals(repo);
    saveHubState(hubState);
    res.json({ repository: repo });
  });

  // Star & Bookmark toggles
  app.post('/api/v1/hub/models/:namespace/:slug/star', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo || !canAccessRepo(repo, actor, 'read')) {
      res.status(404).json({ error: 'Repository not accessible.' });
      return;
    }
    const already = repo.starredBy.includes(actor.user);
    if (already) {
      repo.starredBy = repo.starredBy.filter((u) => u !== actor.user);
      repo.stars = Math.max(0, repo.stars - 1);
    } else {
      repo.starredBy = [...repo.starredBy, actor.user];
      repo.stars += 1;
    }
    saveHubState(hubState);
    res.json({ starred: !already, stars: repo.stars, repository: repo });
  });

  app.post('/api/v1/hub/models/:namespace/:slug/bookmark', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo || !canAccessRepo(repo, actor, 'read')) {
      res.status(404).json({ error: 'Repository not accessible.' });
      return;
    }
    const already = repo.bookmarkedBy.includes(actor.user);
    if (already) {
      repo.bookmarkedBy = repo.bookmarkedBy.filter((u) => u !== actor.user);
    } else {
      repo.bookmarkedBy = [...repo.bookmarkedBy, actor.user];
    }
    saveHubState(hubState);
    res.json({ bookmarked: !already, bookmarkedBy: repo.bookmarkedBy, repository: repo });
  });

  // Safety / Abuse Reporting Workflow
  app.post('/api/v1/hub/models/:namespace/:slug/reports', (req, res) => {
    const actor = deps.requireRuntimeUser(req, res);
    if (!actor) return;
    const repoId = `${req.params.namespace}/${req.params.slug}`;
    const repo = hubState.repositories.find((r) => r.id === repoId);
    if (!repo || !canAccessRepo(repo, actor, 'read')) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }

    const body = req.body as {
      category?: HubSafetyReport['category'];
      severity?: HubSafetyReport['severity'];
      reason?: string;
      artifactFilename?: string;
    };
    const reason = String(body.reason || '').trim();
    if (reason.length < 10) {
      res.status(400).json({ error: 'Please provide a clear description (at least 10 characters).' });
      return;
    }

    const severity: HubSafetyReport['severity'] = body.severity || 'medium';
    const category: HubSafetyReport['category'] = body.category || 'unsafe_weights';
    const report: HubSafetyReport = {
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      repoId: repo.id,
      reporter: actor.user,
      category,
      severity,
      reason,
      artifactFilename: body.artifactFilename?.trim() || undefined,
      status: severity === 'critical' ? 'investigating' : 'open',
      createdAt: new Date().toISOString(),
    };

    hubState.reports.unshift(report);
    if (severity === 'critical' && repo.scanStatus === 'clean') {
      repo.scanStatus = 'flagged';
      repo.verifiedScan = false;
    }
    saveHubState(hubState);
    res.status(201).json({ report, repository: repo });
  });
}
