export type CatalogHubTask =
  | 'chat'
  | 'code'
  | 'reasoning'
  | 'vision'
  | 'embedding'
  | 'tool-calling'
  | 'summarization';

export type CatalogFileFormat = 'GGUF' | 'Safetensors' | 'ONNX' | 'PyTorch' | 'LoRA';

export interface CatalogQuantization {
  tag: string;
  format: CatalogFileFormat;
  bits: string;
  sizeGb: number;
  vramRequiredGb: number;
  perplexityDelta: string;
  sha256Short: string;
}

export interface CatalogModelSeed {
  namespace: string;
  slug: string;
  name: string;
  creator: string;
  task: CatalogHubTask;
  supportedTasks: CatalogHubTask[];
  architecture: string;
  framework: string;
  parametersB: number;
  contextLength: number;
  fileFormat: CatalogFileFormat;
  license: string;
  summary: string;
  ollamaCommand: string;
  downloads: number;
  stars: number;
  updatedAt: string;
  quantizations: CatalogQuantization[];
}

function shortHash(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function round1(n: number): number {
  return Math.max(0.05, Math.round(n * 10) / 10);
}

function buildQuants(
  slug: string,
  parametersB: number,
  fileFormat: CatalogFileFormat
): CatalogQuantization[] {
  if (fileFormat === 'ONNX') {
    const fp16Gb = round1(Math.max(0.12, parametersB * 2.0));
    const int8Gb = round1(Math.max(0.07, parametersB * 1.05));
    return [
      {
        tag: 'int8-onnx',
        format: 'ONNX',
        bits: '8-bit',
        sizeGb: int8Gb,
        vramRequiredGb: round1(int8Gb + 0.4),
        perplexityDelta: '+0.03',
        sha256Short: shortHash(`${slug}:int8`),
      },
      {
        tag: 'fp16-onnx',
        format: 'ONNX',
        bits: '16-bit',
        sizeGb: fp16Gb,
        vramRequiredGb: round1(fp16Gb + 0.6),
        perplexityDelta: '0.00',
        sha256Short: shortHash(`${slug}:fp16`),
      },
    ];
  }

  if (fileFormat === 'LoRA') {
    const adapterGb = round1(Math.max(0.15, Math.min(2.4, parametersB * 0.04)));
    return [
      {
        tag: 'lora-r64',
        format: 'LoRA',
        bits: '16-bit',
        sizeGb: adapterGb,
        vramRequiredGb: round1(Math.max(4.0, parametersB * 0.72)),
        perplexityDelta: '0.00',
        sha256Short: shortHash(`${slug}:lora`),
      },
      {
        tag: 'merged-q4_K_M',
        format: 'GGUF',
        bits: '4-bit',
        sizeGb: round1(Math.max(0.4, parametersB * 0.6)),
        vramRequiredGb: round1(Math.max(1.2, parametersB * 0.72)),
        perplexityDelta: '+0.08',
        sha256Short: shortHash(`${slug}:q4`),
      },
    ];
  }

  const q4Size = round1(Math.max(0.15, parametersB * 0.6));
  const q4Vram = round1(q4Size * 1.15 + 0.6);
  const fp16Size = round1(Math.max(0.3, parametersB * 2.0));
  const fp16Vram = round1(fp16Size * 1.1 + 1.2);

  if (fileFormat === 'GGUF') {
    const q8Size = round1(Math.max(0.22, parametersB * 1.06));
    return [
      {
        tag: 'q4_K_M',
        format: 'GGUF',
        bits: '4-bit',
        sizeGb: q4Size,
        vramRequiredGb: q4Vram,
        perplexityDelta: '+0.09',
        sha256Short: shortHash(`${slug}:q4_K_M`),
      },
      {
        tag: 'q8_0',
        format: 'GGUF',
        bits: '8-bit',
        sizeGb: q8Size,
        vramRequiredGb: round1(q8Size * 1.15 + 0.8),
        perplexityDelta: '+0.01',
        sha256Short: shortHash(`${slug}:q8_0`),
      },
    ];
  }

  return [
    {
      tag: 'q4_K_M',
      format: 'GGUF',
      bits: '4-bit',
      sizeGb: q4Size,
      vramRequiredGb: q4Vram,
      perplexityDelta: '+0.08',
      sha256Short: shortHash(`${slug}:q4_K_M`),
    },
    {
      tag: 'fp16',
      format: fileFormat,
      bits: '16-bit',
      sizeGb: fp16Size,
      vramRequiredGb: fp16Vram,
      perplexityDelta: '0.00',
      sha256Short: shortHash(`${slug}:fp16`),
    },
  ];
}

type CompactModelTuple = [
  namespace: string,
  slug: string,
  name: string,
  creator: string,
  task: CatalogHubTask,
  supportedTasks: CatalogHubTask[],
  architecture: string,
  framework: string,
  parametersB: number,
  contextLength: number,
  fileFormat: CatalogFileFormat,
  license: string,
  downloads: number,
  stars: number,
  updatedAt: string,
  ollamaCommand: string,
  summary: string,
];

function expandTuple(t: CompactModelTuple): CatalogModelSeed {
  const [
    namespace,
    slug,
    name,
    creator,
    task,
    supportedTasks,
    architecture,
    framework,
    parametersB,
    contextLength,
    fileFormat,
    license,
    downloads,
    stars,
    updatedAt,
    ollamaCommand,
    summary,
  ] = t;

  return {
    namespace,
    slug,
    name,
    creator,
    task,
    supportedTasks,
    architecture,
    framework,
    parametersB,
    contextLength,
    fileFormat,
    license,
    downloads,
    stars,
    updatedAt,
    ollamaCommand,
    summary,
    quantizations: buildQuants(slug, parametersB, fileFormat),
  };
}

export const CORE_FIVE_MODELS: CatalogModelSeed[] = [
  {
    namespace: 'openforge',
    slug: 'qwen2.5-coder-32b',
    name: 'Qwen 2.5 Coder 32B Instruct',
    creator: 'OpenForge Core Team',
    task: 'code',
    supportedTasks: ['code', 'chat', 'tool-calling'],
    architecture: 'Qwen2',
    framework: 'llama.cpp',
    parametersB: 32.5,
    contextLength: 131072,
    fileFormat: 'GGUF',
    license: 'Apache-2.0',
    summary:
      'Flagship open-weights coding model tuned for multi-file repository synthesis, SQL generation, and tool calling.',
    ollamaCommand: 'ollama run qwen2.5-coder:32b-instruct-q4_K_M',
    downloads: 412890,
    stars: 3420,
    updatedAt: '2h ago',
    quantizations: [
      { tag: 'q4_K_M', format: 'GGUF', bits: '4-bit', sizeGb: 19.8, vramRequiredGb: 22.4, perplexityDelta: '+0.09', sha256Short: '8b92f41c' },
      { tag: 'q5_K_M', format: 'GGUF', bits: '5-bit', sizeGb: 23.2, vramRequiredGb: 26.0, perplexityDelta: '+0.04', sha256Short: 'c41d902e' },
      { tag: 'q8_0', format: 'GGUF', bits: '8-bit', sizeGb: 34.8, vramRequiredGb: 38.2, perplexityDelta: '+0.01', sha256Short: '19ab73f0' },
      { tag: 'fp16', format: 'Safetensors', bits: '16-bit', sizeGb: 65.1, vramRequiredGb: 72.0, perplexityDelta: '0.00', sha256Short: 'e3b0c442' },
    ],
  },
  {
    namespace: 'meta-llama',
    slug: 'llama-3.3-70b-instruct',
    name: 'Llama 3.3 70B Instruct',
    creator: 'Meta AI',
    task: 'chat',
    supportedTasks: ['chat', 'reasoning', 'tool-calling', 'summarization'],
    architecture: 'Llama',
    framework: 'vLLM',
    parametersB: 70.6,
    contextLength: 131072,
    fileFormat: 'Safetensors',
    license: 'Llama-3.3',
    summary:
      'Multilingual instruction-following dense transformer delivering frontier-grade dialogue and structured JSON adherence.',
    ollamaCommand: 'ollama run llama3.3:70b-instruct-q4_K_M',
    downloads: 894120,
    stars: 6180,
    updatedAt: '1d ago',
    quantizations: [
      { tag: 'q4_K_M', format: 'GGUF', bits: '4-bit', sizeGb: 42.5, vramRequiredGb: 46.8, perplexityDelta: '+0.08', sha256Short: '7f20a119' },
      { tag: 'q6_K', format: 'GGUF', bits: '6-bit', sizeGb: 57.9, vramRequiredGb: 62.5, perplexityDelta: '+0.02', sha256Short: '21bc498a' },
      { tag: 'fp16', format: 'Safetensors', bits: '16-bit', sizeGb: 141.2, vramRequiredGb: 152.0, perplexityDelta: '0.00', sha256Short: '98fa012b' },
    ],
  },
  {
    namespace: 'deepseek-ai',
    slug: 'deepseek-r1-distill-14b',
    name: 'DeepSeek-R1 Distill Qwen 14B',
    creator: 'DeepSeek AI',
    task: 'reasoning',
    supportedTasks: ['reasoning', 'code', 'chat'],
    architecture: 'Qwen2',
    framework: 'Ollama',
    parametersB: 14.8,
    contextLength: 65536,
    fileFormat: 'GGUF',
    license: 'MIT',
    summary:
      'Chain-of-thought distilled reasoning checkpoint optimized for single 24GB workstation GPUs via Ollama.',
    ollamaCommand: 'ollama run deepseek-r1:14b',
    downloads: 528310,
    stars: 4890,
    updatedAt: '6h ago',
    quantizations: [
      { tag: 'q4_K_M', format: 'GGUF', bits: '4-bit', sizeGb: 9.0, vramRequiredGb: 11.2, perplexityDelta: '+0.11', sha256Short: '44de19c3' },
      { tag: 'q8_0', format: 'GGUF', bits: '8-bit', sizeGb: 15.7, vramRequiredGb: 18.4, perplexityDelta: '+0.01', sha256Short: 'a901c87e' },
    ],
  },
  {
    namespace: 'mistralai',
    slug: 'pixtral-12b-vision',
    name: 'Pixtral 12B Multimodal',
    creator: 'Mistral AI',
    task: 'vision',
    supportedTasks: ['vision', 'chat', 'summarization'],
    architecture: 'Mistral',
    framework: 'Transformers',
    parametersB: 12.4,
    contextLength: 131072,
    fileFormat: 'Safetensors',
    license: 'Apache-2.0',
    summary:
      'Multimodal vision-language model supporting arbitrary image aspect ratios, document OCR, and diagram parsing.',
    ollamaCommand: 'ollama run pixtral:12b-q4_K_M',
    downloads: 196450,
    stars: 1740,
    updatedAt: '3d ago',
    quantizations: [
      { tag: 'q4_K_M', format: 'GGUF', bits: '4-bit', sizeGb: 7.8, vramRequiredGb: 10.1, perplexityDelta: '+0.10', sha256Short: '5d881fa0' },
      { tag: 'fp16', format: 'Safetensors', bits: '16-bit', sizeGb: 24.8, vramRequiredGb: 28.0, perplexityDelta: '0.00', sha256Short: '3e1098bc' },
    ],
  },
  {
    namespace: 'nomic-ai',
    slug: 'nomic-embed-text-v2',
    name: 'Nomic Embed Text v2',
    creator: 'Nomic AI',
    task: 'embedding',
    supportedTasks: ['embedding'],
    architecture: 'NomicBERT',
    framework: 'ONNX Runtime',
    parametersB: 0.47,
    contextLength: 8192,
    fileFormat: 'ONNX',
    license: 'Apache-2.0',
    summary:
      'Matryoshka 768-dim multilingual text embedding model engineered for pgvector RAG retrieval pipelines.',
    ollamaCommand: 'ollama pull nomic-embed-text:latest',
    downloads: 634000,
    stars: 2150,
    updatedAt: '5d ago',
    quantizations: [
      { tag: 'f16', format: 'GGUF', bits: '16-bit', sizeGb: 0.95, vramRequiredGb: 1.4, perplexityDelta: '0.00', sha256Short: '09cf812d' },
    ],
  },
];

const EXTRA_MODEL_TUPLES: CompactModelTuple[] = [
  // Meta Llama (8)
  ['meta-llama', 'llama-3.1-8b-instruct', 'Llama 3.1 8B Instruct', 'Meta AI', 'chat', ['chat', 'tool-calling', 'summarization'], 'Llama', 'llama.cpp', 8.0, 131072, 'GGUF', 'Llama-3.3', 1420500, 5840, '2d ago', 'ollama run llama3.1:8b', 'Fast 8B dense instruction transformer with 128K context and native tool calling support.'],
  ['meta-llama', 'llama-3.1-70b-instruct', 'Llama 3.1 70B Instruct', 'Meta AI', 'chat', ['chat', 'reasoning', 'tool-calling'], 'Llama', 'vLLM', 70.6, 131072, 'Safetensors', 'Llama-3.3', 985300, 4920, '4d ago', 'ollama run llama3.1:70b', 'Production 70B general reasoning and enterprise chat model with synthetic data generation fidelity.'],
  ['meta-llama', 'llama-3.1-405b-instruct', 'Llama 3.1 405B Instruct', 'Meta AI', 'reasoning', ['reasoning', 'chat', 'code', 'tool-calling'], 'Llama', 'vLLM', 405.0, 131072, 'Safetensors', 'Llama-3.3', 312400, 5310, '6d ago', 'ollama run llama3.1:405b', 'Frontier-scale 405B open-weights dense model suited for distillation and multi-GPU H100 clusters.'],
  ['meta-llama', 'llama-3.2-1b-instruct', 'Llama 3.2 1B Instruct', 'Meta AI', 'chat', ['chat', 'summarization'], 'Llama', 'llama.cpp', 1.2, 131072, 'GGUF', 'Llama-3.3', 765200, 2940, '3d ago', 'ollama run llama3.2:1b', 'Ultra-compact 1.2B edge transformer built for mobile inference and low-latency prompt routing.'],
  ['meta-llama', 'llama-3.2-3b-instruct', 'Llama 3.2 3B Instruct', 'Meta AI', 'chat', ['chat', 'tool-calling', 'summarization'], 'Llama', 'Ollama', 3.2, 131072, 'GGUF', 'Llama-3.3', 945100, 3680, '2d ago', 'ollama run llama3.2:3b', 'Balanced 3.2B lightweight assistant delivering strong summarization and structured extraction on laptops.'],
  ['meta-llama', 'llama-3.2-11b-vision-instruct', 'Llama 3.2 11B Vision Instruct', 'Meta AI', 'vision', ['vision', 'chat', 'reasoning'], 'Mllama', 'Transformers', 11.0, 131072, 'Safetensors', 'Llama-3.3', 512800, 3190, '5d ago', 'ollama run llama3.2-vision:11b', 'Multimodal vision-language model capable of chart understanding, visual QA, and UI screenshot analysis.'],
  ['meta-llama', 'llama-3.2-90b-vision-instruct', 'Llama 3.2 90B Vision Instruct', 'Meta AI', 'vision', ['vision', 'reasoning', 'chat'], 'Mllama', 'vLLM', 90.0, 131072, 'Safetensors', 'Llama-3.3', 248900, 2870, '1w ago', 'ollama run llama3.2-vision:90b', 'High-capacity multimodal model excelling at complex document parsing and multi-image reasoning.'],
  ['meta-llama', 'llama-guard-3-8b', 'Llama Guard 3 8B', 'Meta AI', 'chat', ['chat', 'reasoning'], 'Llama', 'Transformers', 8.0, 131072, 'Safetensors', 'Llama-3.3', 428100, 1980, '1w ago', 'ollama run llama-guard3:8b', 'Safety classifier aligned to MLCommons hazard taxonomy for filtering LLM prompts and outputs.'],

  // Qwen (10)
  ['qwen', 'qwen2.5-0.5b-instruct', 'Qwen 2.5 0.5B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'summarization'], 'Qwen2', 'llama.cpp', 0.5, 32768, 'GGUF', 'Apache-2.0', 612400, 2110, '2d ago', 'ollama run qwen2.5:0.5b', 'Tiny 0.5B multilingual model optimized for speculative decoding drafts and edge gateways.'],
  ['qwen', 'qwen2.5-1.5b-instruct', 'Qwen 2.5 1.5B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'code'], 'Qwen2', 'llama.cpp', 1.5, 32768, 'GGUF', 'Apache-2.0', 744900, 2450, '2d ago', 'ollama run qwen2.5:1.5b', 'Fast 1.5B dense checkpoint supporting 29+ languages and compact JSON output formatting.'],
  ['qwen', 'qwen2.5-3b-instruct', 'Qwen 2.5 3B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'tool-calling'], 'Qwen2', 'Ollama', 3.1, 32768, 'GGUF', 'Qwen', 824100, 2780, '3d ago', 'ollama run qwen2.5:3b', 'Efficient 3B generalist model ideal for structured agent workflows on CPU or 4GB VRAM.'],
  ['qwen', 'qwen2.5-7b-instruct', 'Qwen 2.5 7B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'code', 'tool-calling'], 'Qwen2', 'Ollama', 7.6, 131072, 'GGUF', 'Apache-2.0', 1184000, 4620, '1d ago', 'ollama run qwen2.5:7b', 'High-throughput 7B workstation model with 128K context and reliable JSON schema generation.'],
  ['qwen', 'qwen2.5-14b-instruct', 'Qwen 2.5 14B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'reasoning', 'tool-calling'], 'Qwen2', 'vLLM', 14.8, 131072, 'Safetensors', 'Apache-2.0', 673500, 3290, '3d ago', 'ollama run qwen2.5:14b', 'Mid-sized instruction transformer balancing single-GPU speed with strong analytical depth.'],
  ['qwen', 'qwen2.5-32b-instruct', 'Qwen 2.5 32B Instruct', 'Alibaba Qwen', 'reasoning', ['reasoning', 'chat', 'summarization'], 'Qwen2', 'vLLM', 32.5, 131072, 'Safetensors', 'Apache-2.0', 549200, 3540, '4d ago', 'ollama run qwen2.5:32b', '32B dense generalist delivering crisp long-context synthesis and structured tool invocation.'],
  ['qwen', 'qwen2.5-72b-instruct', 'Qwen 2.5 72B Instruct', 'Alibaba Qwen', 'chat', ['chat', 'reasoning', 'code', 'tool-calling'], 'Qwen2', 'vLLM', 72.7, 131072, 'Safetensors', 'Qwen', 498100, 4120, '5d ago', 'ollama run qwen2.5:72b', 'Flagship 72B multilingual foundation model excelling across math, coding, and enterprise RAG.'],
  ['qwen', 'qwen2.5-coder-7b-instruct', 'Qwen 2.5 Coder 7B Instruct', 'Alibaba Qwen', 'code', ['code', 'chat', 'tool-calling'], 'Qwen2', 'Ollama', 7.6, 131072, 'GGUF', 'Apache-2.0', 1054200, 4980, '1d ago', 'ollama run qwen2.5-coder:7b', 'Popular local IDE autocomplete and multi-language code synthesis checkpoint for 8GB GPUs.'],
  ['qwen', 'qwen2.5-coder-14b-instruct', 'Qwen 2.5 Coder 14B Instruct', 'Alibaba Qwen', 'code', ['code', 'reasoning', 'tool-calling'], 'Qwen2', 'llama.cpp', 14.8, 131072, 'GGUF', 'Apache-2.0', 612300, 3410, '2d ago', 'ollama run qwen2.5-coder:14b', 'Code-specialized 14B transformer with fill-in-the-middle support and repository bug fixing.'],
  ['qwen', 'qwq-32b-preview', 'QwQ 32B Reasoning', 'Alibaba Qwen', 'reasoning', ['reasoning', 'code', 'chat'], 'Qwen2', 'vLLM', 32.5, 32768, 'Safetensors', 'Apache-2.0', 488900, 3890, '4d ago', 'ollama run qwq:32b', 'Test-time compute reasoning model tuned for algorithmic proofs, competition math, and step verification.'],

  // DeepSeek AI (7)
  ['deepseek-ai', 'deepseek-v3', 'DeepSeek-V3 671B MoE', 'DeepSeek AI', 'chat', ['chat', 'code', 'reasoning', 'tool-calling'], 'DeepSeekV3', 'vLLM', 671.0, 131072, 'Safetensors', 'MIT', 742000, 7120, '2d ago', 'ollama run deepseek-v3:671b', 'Sparse Multi-Head Latent Attention MoE model with 37B active parameters per forward token.'],
  ['deepseek-ai', 'deepseek-r1-671b', 'DeepSeek-R1 671B Reasoning', 'DeepSeek AI', 'reasoning', ['reasoning', 'code', 'chat'], 'DeepSeekV3', 'vLLM', 671.0, 131072, 'Safetensors', 'MIT', 892400, 8450, '1d ago', 'ollama run deepseek-r1:671b', 'Reinforcement-learned reasoning flagship exposing explicit chain-of-thought traces on hard STEM tasks.'],
  ['deepseek-ai', 'deepseek-r1-distill-llama-8b', 'DeepSeek-R1 Distill Llama 8B', 'DeepSeek AI', 'reasoning', ['reasoning', 'chat'], 'Llama', 'Ollama', 8.0, 131072, 'GGUF', 'MIT', 715800, 4210, '2d ago', 'ollama run deepseek-r1:8b', 'Compact Llama-architecture reasoning distill runnable in 6GB VRAM with strong math accuracy.'],
  ['deepseek-ai', 'deepseek-r1-distill-qwen-7b', 'DeepSeek-R1 Distill Qwen 7B', 'DeepSeek AI', 'reasoning', ['reasoning', 'code'], 'Qwen2', 'llama.cpp', 7.6, 131072, 'GGUF', 'MIT', 598400, 3490, '3d ago', 'ollama run deepseek-r1:7b', 'Lightweight Qwen-based distilled reasoning model for fast step-by-step code verification.'],
  ['deepseek-ai', 'deepseek-r1-distill-qwen-32b', 'DeepSeek-R1 Distill Qwen 32B', 'DeepSeek AI', 'reasoning', ['reasoning', 'code', 'chat'], 'Qwen2', 'vLLM', 32.5, 131072, 'Safetensors', 'MIT', 663100, 4880, '2d ago', 'ollama run deepseek-r1:32b', 'High-precision 32B distilled reasoning checkpoint rivaling frontier models on LiveCodeBench.'],
  ['deepseek-ai', 'deepseek-r1-distill-llama-70b', 'DeepSeek-R1 Distill Llama 70B', 'DeepSeek AI', 'reasoning', ['reasoning', 'code', 'summarization'], 'Llama', 'vLLM', 70.6, 131072, 'Safetensors', 'MIT', 442900, 4150, '4d ago', 'ollama run deepseek-r1:70b', 'Enterprise 70B reasoning checkpoint distilled from full DeepSeek-R1 trajectories.'],
  ['deepseek-ai', 'deepseek-coder-v2-lite-instruct', 'DeepSeek Coder V2 Lite 16B', 'DeepSeek AI', 'code', ['code', 'chat'], 'DeepSeekV2', 'Ollama', 15.7, 131072, 'GGUF', 'MIT', 534700, 3120, '1w ago', 'ollama run deepseek-coder-v2:16b', 'MoE code assistant activating only 2.4B parameters per token across 338 programming languages.'],

  // Mistral AI (7)
  ['mistralai', 'mistral-7b-instruct-v0.3', 'Mistral 7B Instruct v0.3', 'Mistral AI', 'chat', ['chat', 'tool-calling'], 'Mistral', 'llama.cpp', 7.2, 32768, 'GGUF', 'Apache-2.0', 1320400, 5140, '3d ago', 'ollama run mistral:7b', 'Classic sliding-window attention 7B instruct checkpoint with expanded 32K vocabulary and function calling.'],
  ['mistralai', 'mistral-nemo-12b-instruct', 'Mistral NeMo 12B Instruct', 'Mistral AI', 'chat', ['chat', 'tool-calling', 'summarization'], 'Mistral', 'Ollama', 12.2, 131072, 'GGUF', 'Apache-2.0', 784200, 3650, '4d ago', 'ollama run mistral-nemo:12b', 'Co-developed with NVIDIA featuring FP8 quantization readiness and strong European language fluency.'],
  ['mistralai', 'mistral-small-24b-instruct', 'Mistral Small 24B Instruct', 'Mistral AI', 'chat', ['chat', 'reasoning', 'tool-calling'], 'Mistral', 'vLLM', 24.0, 32768, 'Safetensors', 'Apache-2.0', 462100, 2980, '2d ago', 'ollama run mistral-small:24b', 'Low-latency 24B dense enterprise model hitting 150+ tok/s on single L40S/H100 instances.'],
  ['mistralai', 'mistral-large-2411', 'Mistral Large 24.11', 'Mistral AI', 'reasoning', ['reasoning', 'chat', 'code', 'tool-calling'], 'Mistral', 'vLLM', 123.0, 131072, 'Safetensors', 'OpenRAIL', 284500, 3420, '5d ago', 'ollama run mistral-large:123b', '123B flagship model tailored for multi-step agent orchestration and complex enterprise toolchains.'],
  ['mistralai', 'mixtral-8x7b-instruct', 'Mixtral 8x7B Instruct', 'Mistral AI', 'chat', ['chat', 'code', 'summarization'], 'Mixtral', 'vLLM', 46.7, 32768, 'GGUF', 'Apache-2.0', 965400, 4870, '6d ago', 'ollama run mixtral:8x7b', 'Sparse Mixture-of-Experts with 8 experts routing 12.9B active parameters per inference step.'],
  ['mistralai', 'mixtral-8x22b-instruct', 'Mixtral 8x22B Instruct', 'Mistral AI', 'reasoning', ['reasoning', 'code', 'tool-calling'], 'Mixtral', 'vLLM', 141.0, 65536, 'Safetensors', 'Apache-2.0', 318900, 2940, '1w ago', 'ollama run mixtral:8x22b', 'High-throughput 141B MoE checkpoint activating 39B parameters with native function-calling precision.'],
  ['mistralai', 'codestral-22b-v0.1', 'Codestral 22B v0.1', 'Mistral AI', 'code', ['code', 'chat'], 'Mistral', 'Ollama', 22.2, 32768, 'GGUF', 'OpenRAIL', 514600, 3380, '5d ago', 'ollama run codestral:22b', 'Dedicated code-completion and FIM model trained across 80+ programming languages and DevOps configs.'],

  // Google (7)
  ['google', 'gemma-2-2b-it', 'Gemma 2 2B Instruct', 'Google DeepMind', 'chat', ['chat', 'summarization'], 'Gemma2', 'llama.cpp', 2.6, 8192, 'GGUF', 'Gemma', 642300, 2760, '4d ago', 'ollama run gemma2:2b', 'Knowledge-distilled 2.6B lightweight model outperforming legacy 7B checkpoints on dialogue benchmarks.'],
  ['google', 'gemma-2-9b-it', 'Gemma 2 9B Instruct', 'Google DeepMind', 'chat', ['chat', 'reasoning', 'summarization'], 'Gemma2', 'Ollama', 9.2, 8192, 'GGUF', 'Gemma', 984100, 4180, '3d ago', 'ollama run gemma2:9b', '9B workstation favorite leveraging logit soft-capping and interleaved local-global attention.'],
  ['google', 'gemma-2-27b-it', 'Gemma 2 27B Instruct', 'Google DeepMind', 'reasoning', ['reasoning', 'chat', 'summarization'], 'Gemma2', 'vLLM', 27.2, 8192, 'Safetensors', 'Gemma', 541200, 3490, '5d ago', 'ollama run gemma2:27b', '27B dense model engineered for single-TPU / single-A100 high-quality instruction adherence.'],
  ['google', 'gemma-3-4b-it', 'Gemma 3 4B Vision', 'Google DeepMind', 'vision', ['vision', 'chat'], 'Gemma3', 'Ollama', 4.3, 131072, 'GGUF', 'Gemma', 731500, 3820, '1d ago', 'ollama run gemma3:4b', 'Compact 128K multimodal Gemma 3 checkpoint accepting interleaved images and multilingual text.'],
  ['google', 'gemma-3-12b-it', 'Gemma 3 12B Vision', 'Google DeepMind', 'vision', ['vision', 'chat', 'reasoning'], 'Gemma3', 'Transformers', 12.2, 131072, 'Safetensors', 'Gemma', 589400, 3540, '1d ago', 'ollama run gemma3:12b', '12B multimodal vision-language checkpoint supporting pan-and-scan high-resolution OCR and reasoning.'],
  ['google', 'gemma-3-27b-it', 'Gemma 3 27B Vision', 'Google DeepMind', 'vision', ['vision', 'reasoning', 'chat', 'code'], 'Gemma3', 'vLLM', 27.4, 131072, 'Safetensors', 'Gemma', 648900, 4410, '1d ago', 'ollama run gemma3:27b', 'Flagship Gemma 3 open-weights multimodal release tuned for single-GPU 128K long-context inference.'],
  ['google', 'codegemma-7b-it', 'CodeGemma 7B Instruct', 'Google DeepMind', 'code', ['code', 'chat'], 'Gemma', 'llama.cpp', 8.5, 8192, 'GGUF', 'Gemma', 412700, 2190, '1w ago', 'ollama run codegemma:7b', 'Code completion and SQL chat model trained on 500B tokens of permissively structured repositories.'],

  // Microsoft (7)
  ['microsoft', 'phi-3-mini-4k-instruct', 'Phi-3 Mini 4K Instruct', 'Microsoft Research', 'chat', ['chat', 'reasoning'], 'Phi3', 'ONNX Runtime', 3.8, 4096, 'ONNX', 'MIT', 1024000, 4350, '5d ago', 'ollama run phi3:3.8b', '3.8B ONNX-ready compact reasoning model delivering crisp mobile and browser WebGPU inference.'],
  ['microsoft', 'phi-3-mini-128k-instruct', 'Phi-3 Mini 128K Instruct', 'Microsoft Research', 'chat', ['chat', 'summarization'], 'Phi3', 'llama.cpp', 3.8, 131072, 'GGUF', 'MIT', 694300, 3180, '6d ago', 'ollama run phi3:mini-128k', 'Long-context 128K variant of Phi-3 Mini tailored for local document ingestion and RAG summarization.'],
  ['microsoft', 'phi-3.5-mini-instruct', 'Phi-3.5 Mini Instruct', 'Microsoft Research', 'chat', ['chat', 'reasoning', 'code'], 'Phi3', 'Ollama', 3.8, 131072, 'GGUF', 'MIT', 782100, 3420, '4d ago', 'ollama run phi3.5:3.8b', 'Multilingual upgraded 3.8B checkpoint with stronger math, logic puzzles, and 128K context retention.'],
  ['microsoft', 'phi-3.5-moe-instruct', 'Phi-3.5 MoE 42B Instruct', 'Microsoft Research', 'reasoning', ['reasoning', 'code', 'chat'], 'PhiMoE', 'vLLM', 41.9, 131072, 'Safetensors', 'MIT', 298400, 2640, '1w ago', 'ollama run phi3.5-moe:42b', '16x3.8B Mixture-of-Experts architecture activating 6.6B parameters per token for rapid reasoning.'],
  ['microsoft', 'phi-3.5-vision-instruct', 'Phi-3.5 Vision Instruct', 'Microsoft Research', 'vision', ['vision', 'chat'], 'Phi3V', 'Transformers', 4.2, 131072, 'Safetensors', 'MIT', 485200, 2890, '5d ago', 'ollama run phi3.5-vision:4.2b', 'Lightweight multimodal transformer supporting multi-frame video clips, slide decks, and chart extraction.'],
  ['microsoft', 'phi-4-14b', 'Phi-4 14B Reasoning', 'Microsoft Research', 'reasoning', ['reasoning', 'code', 'chat'], 'Phi3', 'Ollama', 14.7, 16384, 'GGUF', 'MIT', 842900, 5120, '2d ago', 'ollama run phi4:14b', 'Synthetic-curriculum 14B dense transformer scoring top-tier on competition math and formal reasoning.'],
  ['microsoft', 'phi-4-mini-instruct', 'Phi-4 Mini 3.8B Instruct', 'Microsoft Research', 'chat', ['chat', 'tool-calling', 'code'], 'Phi4', 'ONNX Runtime', 3.8, 131072, 'ONNX', 'MIT', 512600, 3270, '1d ago', 'ollama run phi4-mini:3.8b', 'ONNX-accelerated 3.8B assistant engineered for structured tool calls and edge device deployment.'],

  // NVIDIA (5)
  ['nvidia', 'llama-3.1-nemotron-70b-instruct', 'Nemotron 70B Instruct', 'NVIDIA', 'chat', ['chat', 'reasoning', 'tool-calling'], 'Llama', 'vLLM', 70.6, 131072, 'Safetensors', 'Llama-3.3', 462800, 3690, '3d ago', 'ollama run nemotron:70b', 'RLHF-aligned Llama 3.1 70B reward-tuned for helpful, structured enterprise technical responses.'],
  ['nvidia', 'nemotron-mini-4b-instruct', 'Nemotron Mini 4B Instruct', 'NVIDIA', 'chat', ['chat', 'tool-calling'], 'Nemotron', 'llama.cpp', 4.2, 4096, 'GGUF', 'OpenRAIL', 321400, 1840, '5d ago', 'ollama run nemotron-mini:4b', 'Pruned and distilled 4B small language model built for roleplay, NPC dialogue, and edge RAG.'],
  ['nvidia', 'mistral-nemo-minitron-8b-chat', 'Minitron 8B Chat', 'NVIDIA', 'chat', ['chat', 'summarization'], 'Mistral', 'Transformers', 8.4, 8192, 'Safetensors', 'OpenRAIL', 214900, 1490, '1w ago', 'ollama run minitron:8b', 'Structured-pruned 8B checkpoint distilled from Mistral NeMo 12B with preserved accuracy.'],
  ['nvidia', 'nv-embed-v2', 'NV-Embed-v2 7B', 'NVIDIA', 'embedding', ['embedding'], 'Mistral', 'Transformers', 7.8, 32768, 'Safetensors', 'CC-BY-NC-4.0', 289300, 2240, '4d ago', 'ollama pull nv-embed-v2', 'Latent-attention Mistral-based retriever topping MTEB retrieval and clustering leaderboards.'],
  ['nvidia', 'llama-3.1-nemotron-51b-instruct', 'Nemotron 51B Ultra', 'NVIDIA', 'reasoning', ['reasoning', 'chat'], 'Llama', 'vLLM', 51.0, 131072, 'Safetensors', 'Llama-3.3', 194500, 1920, '6d ago', 'ollama run nemotron:51b', 'Neural-architecture-searched 51B model optimized to fit on a single 80GB H100 with FP8 speedup.'],

  // Cohere (4)
  ['cohere', 'c4ai-command-r-v01', 'Command R 35B', 'Cohere For AI', 'tool-calling', ['tool-calling', 'chat', 'summarization'], 'Cohere', 'vLLM', 35.0, 131072, 'Safetensors', 'CC-BY-NC-4.0', 418200, 2760, '6d ago', 'ollama run command-r:35b', 'Enterprise RAG and multi-step tool-use specialist with grounded inline citation generation.'],
  ['cohere', 'c4ai-command-r-plus-08-2024', 'Command R+ 104B', 'Cohere For AI', 'tool-calling', ['tool-calling', 'reasoning', 'chat'], 'Cohere', 'vLLM', 104.0, 131072, 'Safetensors', 'CC-BY-NC-4.0', 274600, 2910, '5d ago', 'ollama run command-r-plus:104b', '104B multilingual enterprise checkpoint built for complex agentic tool chains across 23 languages.'],
  ['cohere', 'c4ai-command-r7b-12-2024', 'Command R7B 8B', 'Cohere For AI', 'tool-calling', ['tool-calling', 'chat', 'code'], 'Cohere2', 'Ollama', 8.0, 131072, 'GGUF', 'CC-BY-NC-4.0', 364100, 2380, '2d ago', 'ollama run command-r7b:7b', 'Compact 8B RAG and tool-use model delivering fast single-GPU grounded enterprise synthesis.'],
  ['cohere', 'embed-multilingual-v3-onnx', 'Cohere Embed v3 ONNX', 'Cohere For AI', 'embedding', ['embedding'], 'BERT', 'ONNX Runtime', 0.56, 512, 'ONNX', 'Apache-2.0', 312800, 1790, '1w ago', 'ollama pull cohere-embed-v3', 'Quantized ONNX multilingual dense vector encoder supporting 100+ languages for hybrid search.'],

  // IBM Granite (5)
  ['ibm-granite', 'granite-3.1-2b-instruct', 'Granite 3.1 2B Instruct', 'IBM Research', 'chat', ['chat', 'summarization', 'tool-calling'], 'Granite', 'llama.cpp', 2.5, 131072, 'GGUF', 'Apache-2.0', 284100, 1460, '3d ago', 'ollama run granite3.1-dense:2b', 'Enterprise-audited Apache-2.0 2B model with native hallucination mitigation and 128K context.'],
  ['ibm-granite', 'granite-3.1-8b-instruct', 'Granite 3.1 8B Instruct', 'IBM Research', 'chat', ['chat', 'code', 'tool-calling'], 'Granite', 'Ollama', 8.2, 131072, 'GGUF', 'Apache-2.0', 412900, 2140, '2d ago', 'ollama run granite3.1-dense:8b', 'Fully open-weights enterprise 8B assistant trained on curated code, legal, and technical corpora.'],
  ['ibm-granite', 'granite-3.1-3b-a800m-instruct', 'Granite 3.1 MoE 3B-A800M', 'IBM Research', 'chat', ['chat', 'tool-calling'], 'GraniteMoE', 'llama.cpp', 3.3, 131072, 'GGUF', 'Apache-2.0', 246300, 1520, '4d ago', 'ollama run granite3.1-moe:3b', 'CPU-friendly sparse MoE activating just 800M parameters per token for ultra-fast local routing.'],
  ['ibm-granite', 'granite-8b-code-instruct-128k', 'Granite 8B Code Instruct', 'IBM Research', 'code', ['code', 'chat'], 'Granite', 'Ollama', 8.0, 131072, 'GGUF', 'Apache-2.0', 298400, 1680, '5d ago', 'ollama run granite-code:8b', 'Long-context enterprise code repair and COBOL/Java/Python refactoring specialist.'],
  ['ibm-granite', 'granite-embedding-278m-multilingual', 'Granite Embed 278M', 'IBM Research', 'embedding', ['embedding'], 'XLM-RoBERTa', 'ONNX Runtime', 0.28, 512, 'ONNX', 'Apache-2.0', 219500, 1310, '6d ago', 'ollama pull granite-embedding:278m', 'Fast Apache-2.0 multilingual retrieval encoder packaged as int8 ONNX for edge vector stores.'],

  // AllenAI (4)
  ['allenai', 'olmo-2-1124-7b-instruct', 'OLMo 2 7B Instruct', 'Allen Institute for AI', 'chat', ['chat', 'reasoning'], 'OLMo2', 'Transformers', 7.3, 4096, 'Safetensors', 'Apache-2.0', 318200, 2410, '4d ago', 'ollama run olmo2:7b', 'Fully open-science 7B model with reproducible pretraining data, checkpoints, and RLVR scripts.'],
  ['allenai', 'olmo-2-1124-13b-instruct', 'OLMo 2 13B Instruct', 'Allen Institute for AI', 'reasoning', ['reasoning', 'chat'], 'OLMo2', 'vLLM', 13.7, 4096, 'Safetensors', 'Apache-2.0', 241900, 2120, '4d ago', 'ollama run olmo2:13b', 'Open-research 13B instruction checkpoint trained on Dolma and Tulu 3 verifiable reward mixes.'],
  ['allenai', 'olmo-2-0325-32b-instruct', 'OLMo 2 32B Instruct', 'Allen Institute for AI', 'reasoning', ['reasoning', 'chat', 'code'], 'OLMo2', 'vLLM', 32.2, 4096, 'Safetensors', 'Apache-2.0', 184600, 1950, '2d ago', 'ollama run olmo2:32b', '32B fully open-weights scientific research model matching proprietary mid-tier baselines.'],
  ['allenai', 'tulu-3-8b-dpo', 'Tulu 3 8B DPO', 'Allen Institute for AI', 'chat', ['chat', 'reasoning', 'tool-calling'], 'Llama', 'Transformers', 8.0, 131072, 'Safetensors', 'Llama-3.3', 265400, 1890, '5d ago', 'ollama run tulu3:8b', 'Post-trained Llama 3.1 8B with Direct Preference Optimization and verifiable math RL.'],

  // BigCode (4)
  ['bigcode', 'starcoder2-3b', 'StarCoder2 3B', 'BigCode', 'code', ['code'], 'StarCoder2', 'llama.cpp', 3.0, 16384, 'GGUF', 'OpenRAIL', 489200, 2340, '1w ago', 'ollama run starcoder2:3b', 'Lightweight 16K-context fill-in-the-middle code completion engine trained on The Stack v2.'],
  ['bigcode', 'starcoder2-7b', 'StarCoder2 7B', 'BigCode', 'code', ['code'], 'StarCoder2', 'Ollama', 7.2, 16384, 'GGUF', 'OpenRAIL', 542800, 2610, '1w ago', 'ollama run starcoder2:7b', 'Mid-tier 7B code synthesis model supporting 600+ languages and grouped-query attention.'],
  ['bigcode', 'starcoder2-15b-instruct', 'StarCoder2 15B Instruct', 'BigCode', 'code', ['code', 'chat'], 'StarCoder2', 'vLLM', 15.9, 16384, 'Safetensors', 'OpenRAIL', 418900, 2890, '6d ago', 'ollama run starcoder2:15b-instruct', 'Self-aligned 15B code instruct model trained without proprietary teacher distillation.'],
  ['bigcode', 'octocoder-15b', 'OctoCoder 15B', 'BigCode', 'code', ['code', 'chat'], 'StarCoder', 'Transformers', 15.5, 8192, 'Safetensors', 'OpenRAIL', 238400, 1740, '2w ago', 'ollama run octocoder:15b', 'Instruction-tuned commit-diff code model built from CommitPackFT git history pairs.'],

  // 01-AI (4)
  ['01-ai', 'yi-1.5-6b-chat', 'Yi 1.5 6B Chat', '01.AI', 'chat', ['chat', 'summarization'], 'Llama', 'llama.cpp', 6.1, 4096, 'GGUF', 'Apache-2.0', 342100, 1920, '1w ago', 'ollama run yi:6b', 'Bilingual English-Chinese 6B transformer delivering crisp prose and coding ergonomics.'],
  ['01-ai', 'yi-1.5-9b-chat', 'Yi 1.5 9B Chat', '01.AI', 'chat', ['chat', 'reasoning'], 'Llama', 'Ollama', 8.8, 32768, 'GGUF', 'Apache-2.0', 418700, 2240, '6d ago', 'ollama run yi:9b', '9B chat model excelling at logical deduction and bilingual technical documentation.'],
  ['01-ai', 'yi-1.5-34b-chat', 'Yi 1.5 34B Chat', '01.AI', 'reasoning', ['reasoning', 'chat', 'summarization'], 'Llama', 'vLLM', 34.4, 32768, 'Safetensors', 'Apache-2.0', 384200, 2790, '1w ago', 'ollama run yi:34b', 'High-performing 34B dense chat checkpoint suited for quantized dual-consumer GPU rigs.'],
  ['01-ai', 'yi-coder-9b-chat', 'Yi Coder 9B Chat', '01.AI', 'code', ['code', 'chat'], 'Llama', 'Ollama', 8.8, 131072, 'GGUF', 'Apache-2.0', 356900, 2410, '4d ago', 'ollama run yi-coder:9b', '128K-context 9B coding model with strong multi-file refactoring and unit test generation.'],

  // BAAI (4)
  ['baai', 'bge-large-en-v1.5', 'BGE Large EN v1.5', 'BAAI', 'embedding', ['embedding'], 'BERT', 'Transformers', 0.33, 512, 'Safetensors', 'MIT', 1240500, 4120, '5d ago', 'ollama pull bge-large:335m', 'Industry-standard 1024-dim English dense retrieval encoder for enterprise vector search.'],
  ['baai', 'bge-m3-embed', 'BGE-M3 Multilingual', 'BAAI', 'embedding', ['embedding'], 'XLM-RoBERTa', 'ONNX Runtime', 0.57, 8192, 'ONNX', 'MIT', 985200, 3890, '3d ago', 'ollama pull bge-m3:latest', 'Multi-functionality, multi-linguality, multi-granularity 8K encoder supporting dense + sparse retrieval.'],
  ['baai', 'bge-small-en-v1.5-onnx', 'BGE Small EN v1.5 ONNX', 'BAAI', 'embedding', ['embedding'], 'BERT', 'ONNX Runtime', 0.03, 512, 'ONNX', 'MIT', 842100, 2650, '6d ago', 'ollama pull bge-small:33m', '33M-parameter ultra-fast ONNX CPU embedding model ideal for client-side semantic indexing.'],
  ['baai', 'aquila-chat2-34b', 'AquilaChat2 34B', 'BAAI', 'chat', ['chat', 'summarization'], 'Aquila', 'vLLM', 34.0, 16384, 'Safetensors', 'Apache-2.0', 148200, 1180, '2w ago', 'ollama run aquilachat2:34b', 'Bilingual open-weights dialogue model compliant with transparent pretraining lineage.'],

  // Jina AI (3)
  ['jinaai', 'jina-embeddings-v3', 'Jina Embeddings v3', 'Jina AI', 'embedding', ['embedding'], 'XLM-RoBERTa', 'ONNX Runtime', 0.57, 8192, 'ONNX', 'CC-BY-NC-4.0', 542300, 2890, '3d ago', 'ollama pull jina-embeddings-v3', '570M task-LoRA-adapted multilingual embedding model with flexible Matryoshka truncation.'],
  ['jinaai', 'jina-embeddings-v2-base-code', 'Jina Embeddings v2 Code', 'Jina AI', 'embedding', ['embedding', 'code'], 'JinaBert', 'ONNX Runtime', 0.16, 8192, 'ONNX', 'Apache-2.0', 418900, 2340, '5d ago', 'ollama pull jina-code-embed', '8K-context source-code and docstring embedding encoder across 30 programming languages.'],
  ['jinaai', 'jina-clip-v2', 'Jina CLIP v2 Multimodal', 'Jina AI', 'vision', ['vision', 'embedding'], 'JinaCLIP', 'Transformers', 0.89, 8192, 'Safetensors', 'CC-BY-NC-4.0', 298400, 1940, '4d ago', 'ollama pull jina-clip-v2', 'Unified multilingual text-image dual encoder for cross-modal screenshot and diagram retrieval.'],

  // HuggingFace (4)
  ['huggingface', 'smollm2-135m-instruct', 'SmolLM2 135M Instruct', 'Hugging Face', 'chat', ['chat'], 'Llama', 'ONNX Runtime', 0.14, 8192, 'ONNX', 'Apache-2.0', 612400, 2740, '3d ago', 'ollama run smollm2:135m', '135M ultra-tiny ONNX instruct transformer running locally in browser tabs at >200 tok/s.'],
  ['huggingface', 'smollm2-360m-instruct', 'SmolLM2 360M Instruct', 'Hugging Face', 'chat', ['chat', 'summarization'], 'Llama', 'llama.cpp', 0.36, 8192, 'GGUF', 'Apache-2.0', 548900, 2510, '3d ago', 'ollama run smollm2:360m', '360M edge checkpoint trained on 4T tokens of FineWeb-Edu and Cosmopedia synthetic data.'],
  ['huggingface', 'smollm2-1.7b-instruct', 'SmolLM2 1.7B Instruct', 'Hugging Face', 'chat', ['chat', 'tool-calling', 'summarization'], 'Llama', 'Ollama', 1.7, 8192, 'GGUF', 'Apache-2.0', 742800, 3490, '2d ago', 'ollama run smollm2:1.7b', 'Capable 1.7B pocket assistant matching larger 3B checkpoints on instruction following.'],
  ['huggingface', 'zephyr-7b-beta', 'Zephyr 7B Beta', 'Hugging Face', 'chat', ['chat', 'summarization'], 'Mistral', 'llama.cpp', 7.2, 32768, 'GGUF', 'MIT', 694100, 3680, '1w ago', 'ollama run zephyr:7b', 'DPO-tuned Mistral 7B baseline popularized by the Alignment Handbook open recipe.'],

  // TII UAE (3)
  ['tiiuae', 'falcon-3-3b-instruct', 'Falcon 3 3B Instruct', 'TII UAE', 'chat', ['chat', 'summarization'], 'Llama', 'llama.cpp', 3.2, 32768, 'GGUF', 'Apache-2.0', 284300, 1690, '4d ago', 'ollama run falcon3:3b', 'Lightweight science and reasoning model trained on a single workstation-scale recipe.'],
  ['tiiuae', 'falcon-3-7b-instruct', 'Falcon 3 7B Instruct', 'TII UAE', 'chat', ['chat', 'reasoning', 'code'], 'Llama', 'Ollama', 7.5, 32768, 'GGUF', 'Apache-2.0', 348200, 1940, '4d ago', 'ollama run falcon3:7b', '7.5B Falcon 3 dense checkpoint excelling at STEM QA and structured instruction adherence.'],
  ['tiiuae', 'falcon-3-10b-instruct', 'Falcon 3 10B Instruct', 'TII UAE', 'reasoning', ['reasoning', 'chat', 'code'], 'Llama', 'vLLM', 10.3, 32768, 'Safetensors', 'Apache-2.0', 291600, 1870, '4d ago', 'ollama run falcon3:10b', 'High-density 10B transformer outperforming 13B peers on mathematical and logical benchmarks.'],

  // Snowflake (3)
  ['snowflake', 'snowflake-arctic-embed-l-v2', 'Arctic Embed L v2.0', 'Snowflake AI', 'embedding', ['embedding'], 'XLM-RoBERTa', 'ONNX Runtime', 0.57, 8192, 'ONNX', 'Apache-2.0', 462800, 2290, '3d ago', 'ollama pull snowflake-arctic-embed2', 'Multilingual retrieval model optimized for enterprise SQL documentation and RAG pipelines.'],
  ['snowflake', 'snowflake-arctic-embed-m-v1.5', 'Arctic Embed M v1.5', 'Snowflake AI', 'embedding', ['embedding'], 'BERT', 'ONNX Runtime', 0.11, 512, 'ONNX', 'Apache-2.0', 394100, 1820, '6d ago', 'ollama pull snowflake-arctic-embed:110m', '110M Matryoshka encoder supporting 256-dim compressed vectors with negligible recall loss.'],
  ['snowflake', 'arctic-instruct-moe', 'Snowflake Arctic 480B MoE', 'Snowflake AI', 'code', ['code', 'reasoning', 'tool-calling'], 'Arctic', 'vLLM', 480.0, 4096, 'Safetensors', 'Apache-2.0', 184200, 2410, '1w ago', 'ollama run snowflake-arctic:480b', 'Enterprise SQL and coding MoE with 17B active parameters across 128 fine-grained experts.'],

  // Nous Research (4)
  ['nousresearch', 'hermes-3-llama-3.1-8b', 'Hermes 3 Llama 3.1 8B', 'Nous Research', 'tool-calling', ['tool-calling', 'chat', 'reasoning'], 'Llama', 'Ollama', 8.0, 131072, 'GGUF', 'Llama-3.3', 598400, 3420, '3d ago', 'ollama run hermes3:8b', 'Agentic 8B powerhouse tuned for XML tool calls, JSON schemas, and steerable system personas.'],
  ['nousresearch', 'hermes-3-llama-3.1-70b', 'Hermes 3 Llama 3.1 70B', 'Nous Research', 'tool-calling', ['tool-calling', 'reasoning', 'chat'], 'Llama', 'vLLM', 70.6, 131072, 'Safetensors', 'Llama-3.3', 384900, 3190, '4d ago', 'ollama run hermes3:70b', '70B Hermes agentic checkpoint excelling at autonomous multi-turn function orchestration.'],
  ['nousresearch', 'hermes-2-pro-mistral-7b', 'Hermes 2 Pro Mistral 7B', 'Nous Research', 'tool-calling', ['tool-calling', 'chat'], 'Mistral', 'llama.cpp', 7.2, 32768, 'GGUF', 'Apache-2.0', 462100, 2740, '1w ago', 'ollama run hermes2-pro:7b', 'Structured JSON mode and function-calling specialist built on Mistral 7B v0.1.'],
  ['nousresearch', 'deephermes-3-llama-3-8b-preview', 'DeepHermes 3 8B Reasoning', 'Nous Research', 'reasoning', ['reasoning', 'chat', 'tool-calling'], 'Llama', 'Ollama', 8.0, 131072, 'GGUF', 'Llama-3.3', 312600, 2680, '2d ago', 'ollama run deephermes3:8b', 'Unified intuitive-chat and explicit <think> chain-of-thought toggleable 8B checkpoint.'],

  // Databricks (2)
  ['databricks', 'dbrx-instruct', 'DBRX Instruct 132B MoE', 'Databricks Mosaic', 'chat', ['chat', 'code', 'reasoning'], 'DBRX', 'vLLM', 132.0, 32768, 'Safetensors', 'OpenRAIL', 284500, 2940, '1w ago', 'ollama run dbrx:132b', 'Fine-grained 16-expert MoE activating 36B parameters trained with MegaBlocks throughput kernels.'],
  ['databricks', 'dolly-v2-12b', 'Dolly v2 12B', 'Databricks', 'chat', ['chat', 'summarization'], 'GPTNeoX', 'Transformers', 12.0, 2048, 'Safetensors', 'MIT', 412300, 2180, '2w ago', 'ollama run dolly-v2:12b', 'Pioneering MIT-licensed human-generated instruction dataset model for commercial experimentation.'],

  // OpenForge Curated & LoRA Adapters (5)
  ['openforge', 'qwen2.5-coder-7b-lora-sql', 'Qwen 2.5 Coder 7B PostgreSQL LoRA', 'OpenForge Core Team', 'code', ['code', 'tool-calling'], 'Qwen2', 'PEFT', 7.6, 131072, 'LoRA', 'Apache-2.0', 184200, 1640, '1d ago', 'ollama run openforge/qwen2.5-coder-sql:7b', 'Rank-64 QLoRA adapter tuned on 50K PostgreSQL 16 CTE, window function, and migration pairs.'],
  ['openforge', 'llama-3.1-8b-tool-router', 'Llama 3.1 8B Function Router LoRA', 'OpenForge Core Team', 'tool-calling', ['tool-calling', 'chat'], 'Llama', 'PEFT', 8.0, 131072, 'LoRA', 'Apache-2.0', 162400, 1490, '2d ago', 'ollama run openforge/tool-router:8b', 'Low-rank LoRA adapter specializing in strict OpenAPI schema extraction and deterministic tool routing.'],
  ['openforge', 'openforge-rerank-v1-onnx', 'OpenForge Cross-Encoder Rerank v1', 'OpenForge Core Team', 'embedding', ['embedding'], 'DeBERTa', 'ONNX Runtime', 0.43, 512, 'ONNX', 'Apache-2.0', 219800, 1730, '2d ago', 'ollama pull openforge-rerank:v1', 'Quantized ONNX cross-encoder reranker scoring top-50 RAG chunks in under 18ms on CPU.'],
  ['openforge', 'openforge-doc-summarizer-3b', 'OpenForge Doc Summarizer 3B', 'OpenForge Core Team', 'summarization', ['summarization', 'chat'], 'Llama', 'llama.cpp', 3.2, 131072, 'GGUF', 'Apache-2.0', 148900, 1320, '3d ago', 'ollama run openforge/doc-summarizer:3b', 'Executive brief and PR diff summarizer distilled for crisp bullet-point accuracy without fluff.'],
  ['openforge', 'deepseek-r1-8b-math-lora', 'DeepSeek-R1 8B Formal Math LoRA', 'OpenForge Core Team', 'reasoning', ['reasoning', 'code'], 'Llama', 'PEFT', 8.0, 131072, 'LoRA', 'MIT', 194300, 1810, '1d ago', 'ollama run openforge/r1-math-lora:8b', 'LoRA fine-tune calibrated on Lean4 proofs and symbolic Python verification chains.'],
];

export const EXTRA_HUNDRED_MODELS: CatalogModelSeed[] = EXTRA_MODEL_TUPLES.map(expandTuple);

export const CATALOG_MODEL_SEEDS: CatalogModelSeed[] = [
  ...CORE_FIVE_MODELS,
  ...EXTRA_HUNDRED_MODELS,
];
