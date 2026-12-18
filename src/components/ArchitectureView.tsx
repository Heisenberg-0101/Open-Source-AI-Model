import { useState } from 'react';
import { ArrowRight, Check, Minus } from 'lucide-react';
import {
  API_ENDPOINTS_SPEC,
  ARCHITECTURE_SECTIONS,
  AUTH_FLOW_SPEC,
  ArchitectureSectionId,
  BACKEND_TREE_SPEC,
  DOCKER_COMPOSE_SPEC,
  FRONTEND_TREE_SPEC,
  INFERENCE_ADAPTER_SPEC,
  POSTGRES_DDL_SPEC,
  RBAC_MATRIX,
  ROADMAP_PHASES,
  SECURITY_CONTROLS,
  STORAGE_LAYOUT_SPEC,
  TOPOLOGY_NODES,
} from '../data/architectureSpecs';
import { CodeBlock } from './CodeBlock';

interface ArchitectureViewProps {
  activeSection: ArchitectureSectionId;
  onSelectSection: (section: ArchitectureSectionId) => void;
}

const LAYER_ORDER = [
  'Edge & Client',
  'Control Plane',
  'Data & State',
  'Compute & AI',
  'Storage',
] as const;

export function ArchitectureView({ activeSection, onSelectSection }: ArchitectureViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>('api-gateway');
  const [endpointPlaneFilter, setEndpointPlaneFilter] = useState<string>('All');

  const currentSection =
    ARCHITECTURE_SECTIONS.find((s) => s.id === activeSection) ?? ARCHITECTURE_SECTIONS[0];
  const selectedNode =
    TOPOLOGY_NODES.find((n) => n.id === selectedNodeId) ?? TOPOLOGY_NODES[0];

  const filteredEndpoints =
    endpointPlaneFilter === 'All'
      ? API_ENDPOINTS_SPEC
      : API_ENDPOINTS_SPEC.filter((e) => e.plane === endpointPlaneFilter);

  return (
    <div className="space-y-8">
      {/* Architecture Domain Selector */}
      <div className="border-b border-[#1f3b47] dark:border-[#233c44] pb-4">
        <div className="flex flex-wrap gap-1.5">
          {ARCHITECTURE_SECTIONS.map((section) => {
            const active = section.id === activeSection;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => onSelectSection(section.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff]'
                    : 'text-[#63a0ab] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-100 hover:bg-[#12232d] dark:hover:bg-[#0d1c22]'
                }`}
              >
                {section.index}. {section.shortTitle}
              </button>
            );
          })}
        </div>
        <div className="mt-4">
          <h1 className="text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc] text-balance">
            {currentSection.index}. {currentSection.title}
          </h1>
          <p className="mt-1.5 text-sm text-[#63a0ab] dark:text-[#6698a0] max-w-3xl leading-relaxed">
            {currentSection.summary}
          </p>
        </div>
      </div>

      {/* 01. Complete System Architecture */}
      {activeSection === 'system' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Layered Interactive Topology */}
            <div className="xl:col-span-7 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  Interactive Infrastructure Topology
                </h2>
                <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                  Select a node to inspect ports, scaling, and resilience
                </span>
              </div>

              <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] divide-y divide-slate-200 dark:divide-[#172a30] bg-[#0f1d26] dark:bg-[#070c10]">
                {LAYER_ORDER.map((layerName) => {
                  const nodes = TOPOLOGY_NODES.filter((n) => n.layer === layerName);
                  return (
                    <div key={layerName} className="p-4">
                      <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0] mb-3">
                        {layerName}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {nodes.map((node) => {
                          const isSelected = node.id === selectedNode.id;
                          return (
                            <button
                              key={node.id}
                              type="button"
                              onClick={() => setSelectedNodeId(node.id)}
                              className={`text-left p-3 rounded-md border transition-colors ${
                                isSelected
                                  ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30 dark:border-blue-500'
                                  : 'border-[#1f3b47] dark:border-[#233c44] hover:border-[#254654] dark:hover:border-slate-700 bg-[#0b161d]/50 dark:bg-[#070c10]'
                              }`}
                            >
                              <div className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                                {node.name}
                              </div>
                              <div className="mt-1 text-xs text-[#518994] dark:text-[#6698a0] truncate">
                                {node.technology}
                              </div>
                              <div className="mt-2 flex items-center gap-2 text-xs font-mono text-[#518994] dark:text-[#6698a0] tabular-nums">
                                <span>Port {node.port}</span>
                                <span aria-hidden="true">·</span>
                                <span>{node.protocol}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Selected Node Architectural Inspector */}
            <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-5">
              <div>
                <div className="text-xs text-[#518994] dark:text-[#6698a0]">
                  {selectedNode.layer} · Port {selectedNode.port}
                </div>
                <h3 className="mt-1 text-lg font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  {selectedNode.name}
                </h3>
                <p className="mt-1 text-xs font-mono text-[#63a0ab] dark:text-[#6698a0]">
                  {selectedNode.technology}
                </p>
              </div>

              <div className="space-y-4 border-t border-[#1f3b47] dark:border-[#233c44] pt-4 text-sm">
                <div>
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                    Primary Responsibility
                  </div>
                  <p className="mt-1 text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                    {selectedNode.responsibility}
                  </p>
                </div>
                <div>
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                    Scaling Strategy
                  </div>
                  <p className="mt-1 text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                    {selectedNode.scalingStrategy}
                  </p>
                </div>
                <div>
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                    Failure Mitigation
                  </div>
                  <p className="mt-1 text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                    {selectedNode.failureMitigation}
                  </p>
                </div>
                <div>
                  <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0] mb-2">
                    Downstream Dependencies
                  </div>
                  {selectedNode.connectsTo.length === 0 ? (
                    <span className="text-xs text-[#518994] dark:text-[#6698a0]">
                      Terminal persistence / storage layer
                    </span>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {selectedNode.connectsTo.map((depId) => {
                        const target = TOPOLOGY_NODES.find((n) => n.id === depId);
                        if (!target) return null;
                        return (
                          <button
                            key={depId}
                            type="button"
                            onClick={() => setSelectedNodeId(depId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md text-[#78b8c3] dark:text-[#8cc0c7] hover:bg-[#12232d] dark:hover:bg-[#0d1c22] transition-colors"
                          >
                            <ArrowRight className="w-3 h-3" />
                            <span>{target.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <CodeBlock
            title="Production Reference Docker Compose Stack"
            language="YAML"
            filename="docker-compose.yml"
            code={DOCKER_COMPOSE_SPEC}
          />
        </div>
      )}

      {/* 02. Frontend & Backend Architecture */}
      {activeSection === 'frontend-backend' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <CodeBlock
              title="Frontend · Next.js 15 App Router & Local Bridge"
              language="Directory Tree"
              code={FRONTEND_TREE_SPEC}
            />
            <CodeBlock
              title="Backend · Python FastAPI Modular Service & ARQ Workers"
              language="Directory Tree"
              code={BACKEND_TREE_SPEC}
            />
          </div>

          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30]">
            <div className="p-4">
              <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Architectural Separation Rules
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-[#172a30]">
              <div className="p-4 space-y-1.5">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  Next.js BFF Streaming Proxy
                </div>
                <p className="text-sm text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                  Server Components render initial Hub metadata with zero waterfall. Route handlers proxy SSE streams while keeping HttpOnly refresh cookies invisible to browser scripts.
                </p>
              </div>
              <div className="p-4 space-y-1.5">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  FastAPI Async Control Plane
                </div>
                <p className="text-sm text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                  Pure async I/O with Pydantic v2 validation, SQLAlchemy 2.0 `asyncpg`, and protocol-based adapters so inference engines swap cleanly without touching controllers.
                </p>
              </div>
              <div className="p-4 space-y-1.5">
                <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                  Decoupled GPU Worker Fleet
                </div>
                <p className="text-sm text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                  Heavy jobs (QLoRA training, GGUF quantization, Parquet indexing, pickle scanning) run out-of-band on ARQ workers consuming Redis Streams.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 03. PostgreSQL Database Schema */}
      {activeSection === 'database' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Core Tables', value: '13', detail: 'Normalized 3NF + JSONB' },
              { label: 'Primary Keys', value: 'UUIDv4/v7', detail: 'Safe across shards' },
              { label: 'Search Index', value: 'GIN + pgvector', detail: 'Hybrid lexical + semantic' },
              { label: 'Telemetry Table', value: 'Partitioned', detail: 'Monthly range partitions' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10]"
              >
                <div className="text-xs text-[#518994] dark:text-[#6698a0]">{stat.label}</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                  {stat.value}
                </div>
                <div className="mt-0.5 text-xs text-[#518994] dark:text-[#6698a0]">{stat.detail}</div>
              </div>
            ))}
          </div>

          <CodeBlock
            title="PostgreSQL 16 Production DDL"
            language="SQL"
            filename="schema.sql"
            code={POSTGRES_DDL_SPEC}
          />
        </div>
      )}

      {/* 04. API Architecture */}
      {activeSection === 'api' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {['All', 'Control Plane', 'Inference Data Plane', 'Local Ollama Bridge'].map((plane) => (
              <button
                key={plane}
                type="button"
                onClick={() => setEndpointPlaneFilter(plane)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  endpointPlaneFilter === plane
                    ? 'bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff]'
                    : 'bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] text-[#63a0ab] dark:text-[#8cc0c7] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]'
                }`}
              >
                {plane}
              </button>
            ))}
          </div>

          <div className="space-y-4">
            {filteredEndpoints.map((ep) => (
              <div
                key={ep.path}
                className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400">
                      {ep.method}
                    </span>
                    <code className="text-sm font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee] break-all">
                      {ep.path}
                    </code>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                    <span>{ep.plane}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ep.auth}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ep.rateLimit}</span>
                  </div>
                </div>
                <p className="text-sm text-[#63a0ab] dark:text-[#8cc0c7]">{ep.summary}</p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {ep.requestExample && (
                    <CodeBlock title="Request Payload" language="JSON" code={ep.requestExample} />
                  )}
                  <CodeBlock
                    title="Response / Stream Contract"
                    language="JSON / SSE"
                    code={ep.responseExample}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 05. Authentication & RBAC */}
      {activeSection === 'auth' && (
        <div className="space-y-6">
          <CodeBlock
            title="Dual-Plane Authentication & Token Rotation Lifecycle"
            language="Architecture Spec"
            code={AUTH_FLOW_SPEC}
          />

          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44]">
              <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Organization RBAC Matrix
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#1f3b47] dark:border-[#233c44] text-xs text-[#518994] dark:text-[#6698a0] bg-[#0b161d] dark:bg-[#070c10]/50">
                    <th className="py-2.5 px-4 font-medium">Capability</th>
                    <th className="py-2.5 px-4 font-medium text-center">Viewer</th>
                    <th className="py-2.5 px-4 font-medium text-center">Developer</th>
                    <th className="py-2.5 px-4 font-medium text-center">Maintainer</th>
                    <th className="py-2.5 px-4 font-medium text-center">Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#172a30]">
                  {RBAC_MATRIX.map((row) => (
                    <tr key={row.capability} className="hover:bg-[#0b161d]/70 dark:hover:bg-[#0d1c22]/40">
                      <td className="py-2.5 px-4 text-[#8ecdd7] dark:text-[#b4dce2]">
                        {row.capability}
                      </td>
                      {[row.viewer, row.developer, row.maintainer, row.admin].map((allowed, idx) => (
                        <td key={idx} className="py-2.5 px-4 text-center">
                          {allowed ? (
                            <Check className="w-4 h-4 text-emerald-600 inline-block" aria-label="Allowed" />
                          ) : (
                            <Minus className="w-4 h-4 text-slate-300 dark:text-[#78b8c3] inline-block" aria-label="Denied" />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 06. AI Inference Architecture */}
      {activeSection === 'inference' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3">
              <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                Phase 1–2 Initial Runtime
              </div>
              <h3 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Ollama Local &amp; Managed Pool
              </h3>
              <ul className="space-y-2 text-sm text-[#63a0ab] dark:text-[#8cc0c7] leading-relaxed">
                <li>1. Pulls verified GGUF blobs from S3 CAS and runs via llama.cpp backend.</li>
                <li>2. Redis tracks warm model-to-node affinity to avoid cold weight reloads.</li>
                <li>3. Configurable keep-alive TTLs evict idle models from GPU VRAM automatically.</li>
                <li>4. Ideal for single-GPU nodes, MacBooks, and developer air-gapped workflows.</li>
              </ul>
            </div>

            <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3">
              <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
                Phase 4 Scale-Out Engine
              </div>
              <h3 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                vLLM Continuous Batching &amp; PagedAttention
              </h3>
              <ul className="space-y-2 text-sm text-[#63a0ab] dark:text-[#8cc0c7] leading-relaxed">
                <li>1. Eliminates KV-cache fragmentation via PagedAttention block tables.</li>
                <li>2. Continuous iteration-level batching yields 10x–20x higher concurrent throughput.</li>
                <li>3. Multi-LoRA adapter multiplexing serves dozens of fine-tuned models on one base GPU.</li>
                <li>4. Swaps in behind the identical FastAPI `InferenceBackend` protocol without API changes.</li>
              </ul>
            </div>
          </div>

          <CodeBlock
            title="Unified Python InferenceBackend Abstraction"
            language="Python 3.12"
            filename="inference_backend.py"
            code={INFERENCE_ADAPTER_SPEC}
          />
        </div>
      )}

      {/* 07. Storage Architecture */}
      {activeSection === 'storage' && (
        <div className="space-y-6">
          <CodeBlock
            title="S3-Compatible Object Storage & CAS Bucket Topology"
            language="S3 Layout"
            code={STORAGE_LAYOUT_SPEC}
          />

          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              Content-Addressable Deduplication &amp; Presigned Transfer Flow
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2 text-sm">
              {[
                {
                  step: '01. Hash Manifest',
                  desc: 'CLI/UI hashes GGUF or Safetensors files locally with SHA-256 before any upload starts.',
                },
                {
                  step: '02. CAS Lookup',
                  desc: 'FastAPI checks `model_artifacts.sha256`. Existing blobs link instantaneously in zero bytes.',
                },
                {
                  step: '03. Presigned Multipart',
                  desc: 'Missing blobs receive 15-min presigned S3 part URLs—traffic flows directly to MinIO/S3.',
                },
                {
                  step: '04. ETag & Scan Commit',
                  desc: 'On completion, FastAPI verifies S3 ETags and dispatches an async `picklescan` security task.',
                },
              ].map((item) => (
                <div key={item.step} className="space-y-1">
                  <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {item.step}
                  </div>
                  <p className="text-xs text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 08. Security Architecture */}
      {activeSection === 'security' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SECURITY_CONTROLS.map((item) => (
            <div
              key={item.domain}
              className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-2"
            >
              <div className="text-xs text-[#518994] dark:text-[#6698a0]">{item.domain}</div>
              <h3 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                {item.control}
              </h3>
              <p className="text-sm text-[#63a0ab] dark:text-[#8cc0c7] leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* 09. Development Roadmap */}
      {activeSection === 'roadmap' && (
        <div className="space-y-4">
          {ROADMAP_PHASES.map((phase) => (
            <div
              key={phase.phase}
              className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  {phase.phase}
                </h3>
                <span className="text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                  {phase.timeline}
                </span>
              </div>
              <p className="text-sm text-[#63a0ab] dark:text-[#8cc0c7]">{phase.objective}</p>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-[#1f3b47] dark:border-[#233c44] text-xs">
                <div className="lg:col-span-6 space-y-1.5">
                  <div className="font-medium text-[#518994] dark:text-[#6698a0]">Deliverables</div>
                  <ul className="space-y-1 text-[#78b8c3] dark:text-[#8cc0c7]">
                    {phase.deliverables.map((d) => (
                      <li key={d}>• {d}</li>
                    ))}
                  </ul>
                </div>
                <div className="lg:col-span-3 space-y-1.5">
                  <div className="font-medium text-[#518994] dark:text-[#6698a0]">Exit Criteria</div>
                  <p className="text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                    {phase.exitCriteria}
                  </p>
                </div>
                <div className="lg:col-span-3 space-y-1.5">
                  <div className="font-medium text-[#518994] dark:text-[#6698a0]">Key Risk &amp; Mitigation</div>
                  <p className="text-[#78b8c3] dark:text-[#8cc0c7] leading-relaxed">
                    {phase.keyRisks}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
