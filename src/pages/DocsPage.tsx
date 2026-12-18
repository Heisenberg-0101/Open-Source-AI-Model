import { useState } from 'react';
import { ArchitectureView } from '../components/ArchitectureView';
import { CodeBlock } from '../components/CodeBlock';
import { AppShell } from '../components/layout/AppShell';
import { ArchitectureSectionId } from '../data/architectureSpecs';

export function DocsPage() {
  const [docMode, setDocMode] = useState<'quickstart' | 'inference-api' | 'architecture'>('inference-api');
  const [archSection, setArchSection] = useState<ArchitectureSectionId>('system');

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://api.openforge.dev';

  return (
    <AppShell breadcrumb="Documentation">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f3b47] dark:border-[#233c44] pb-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
              Platform Documentation &amp; Inference API Reference
            </h1>
            <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
              Developer SDK examples in Python and JavaScript, rate limiting &amp; quota specs, and the 9-pillar production blueprint.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
            {[
              { id: 'inference-api', label: 'Inference API (Python & JS)' },
              { id: 'quickstart', label: 'Quickstart' },
              { id: 'architecture', label: 'System Architecture' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDocMode(tab.id as typeof docMode)}
                className={`px-3 py-1.5 text-xs font-medium rounded ${
                  docMode === tab.id
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#63a0ab] dark:text-[#6698a0]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {docMode === 'inference-api' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  title: '01. Scoped Bearer Authentication',
                  body: 'Create an API key under Deployments or API Keys Settings. Pass `Authorization: Bearer of_live_...` or `X-API-Key`. Only SHA-256 hashes are persisted.',
                },
                {
                  title: '02. Rate Limits & Usage Quotas',
                  body: 'Every request is checked against a 60s sliding-window RPM cap plus 24h/30d token and request quotas. Standard `X-RateLimit-Remaining` and `Retry-After` headers are returned.',
                },
                {
                  title: '03. Isolated Serving Containers',
                  body: 'Model workloads run inside hardened non-root, read-only containers (`docker-compose.serving.yml`) on an internal bridge network without exposing private model files.',
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-2"
                >
                  <div className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    {card.title}
                  </div>
                  <p className="text-xs text-[#63a0ab] dark:text-[#6698a0] leading-relaxed">
                    {card.body}
                  </p>
                </div>
              ))}
            </div>

            <CodeBlock
              title="Python: REST & Streaming Inference (OpenAI SDK + Requests)"
              language="PYTHON"
              filename="inference_client.py"
              code={`from openai import OpenAI
import requests

# Option A: OpenAI-compatible SDK pointed at OpenForge gateway
client = OpenAI(
    base_url="${origin}/v1",
    api_key="of_live_your_scoped_token",
)

# Streaming chat completion
stream = client.chat.completions.create(
    model="prod-coder-7b-ollama",
    messages=[{"role": "user", "content": "Write a FastAPI dependency for rate limiting."}],
    temperature=0.2,
    max_tokens=512,
    stream=True,
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)

# Option B: Direct deployment REST endpoint (non-streaming)
resp = requests.post(
    "${origin}/v1/deployments/prod-coder-7b-ollama/chat/completions",
    headers={"Authorization": "Bearer of_live_your_scoped_token"},
    json={
        "messages": [{"role": "user", "content": "Explain LoRA rank vs alpha."}],
        "stream": False,
    },
    timeout=60,
)
resp.raise_for_status()
print(resp.json()["usage"])`}
            />

            <CodeBlock
              title="JavaScript / TypeScript: Streaming SSE & Non-Streaming Fetch"
              language="JAVASCRIPT"
              filename="inferenceClient.mjs"
              code={`const ENDPOINT = "${origin}/v1/deployments/prod-coder-7b-ollama/chat/completions";
const API_KEY = process.env.OPENFORGE_API_KEY;

// 1. Streaming Server-Sent Events (SSE)
const streamRes = await fetch(ENDPOINT, {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    messages: [{ role: "user", content: "Generate a PostgreSQL table partition migration." }],
    temperature: 0.2,
    max_tokens: 512,
    stream: true,
  }),
});

if (!streamRes.ok) {
  const err = await streamRes.json();
  throw new Error(\`HTTP \${streamRes.status}: \${err.error?.message}\`);
}

const reader = streamRes.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  process.stdout.write(decoder.decode(value, { stream: true }));
}`}
            />
          </div>
        ) : docMode === 'quickstart' ? (
          <div className="space-y-6">
            <CodeBlock
              title="Frontend Local Development & Isolated Serving Containers"
              language="Shell"
              code={`# 1. Start Express + Vite dev server on http://localhost:3000
npm run dev

# 2. Launch isolated serving containers (non-root, read-only rootfs, internal bridge)
docker compose -f backend/serving/docker-compose.serving.yml up -d

# 3. Typecheck and build production bundle
npm run lint && npm run build`}
            />
          </div>
        ) : (
          <ArchitectureView
            activeSection={archSection}
            onSelectSection={setArchSection}
          />
        )}
      </div>
    </AppShell>
  );
}
