import { useState } from 'react';
import { MessageSquare, Users } from 'lucide-react';
import { CommunityDiscussion } from '../data/platformData';

interface CommunityViewProps {
  discussions: CommunityDiscussion[];
  onAddDiscussion: (item: CommunityDiscussion) => void;
}

const ORG_MEMBERS = [
  { name: 'Aria Chen', handle: 'achen_infra', role: 'Admin', authMethod: 'OAuth2 PKCE (GitHub)' },
  { name: 'Marcus Vance', handle: 'mvance_ml', role: 'Maintainer', authMethod: 'OAuth2 PKCE (OIDC)' },
  { name: 'Priya Nair', handle: 'pnair_data', role: 'Developer', authMethod: 'Argon2id + MFA' },
  { name: 'CI Pipeline Bot', handle: 'svc_gguf_builder', role: 'Service Account', authMethod: 'Scoped Key (of_live_*)' },
];

export function CommunityView({ discussions, onAddDiscussion }: CommunityViewProps) {
  const [title, setTitle] = useState('');
  const [repo, setRepo] = useState('openforge/qwen2.5-coder-32b');
  const [type, setType] = useState<CommunityDiscussion['type']>('Discussion');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddDiscussion({
      id: `disc-${Date.now()}`,
      repo,
      title: title.trim(),
      author: 'achen_infra',
      type,
      replies: 0,
      updatedAt: 'just now',
      status: 'open',
    });
    setTitle('');
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Community PRs & Discussions */}
      <div className="xl:col-span-7 space-y-4">
        <form
          onSubmit={handleSubmit}
          className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-4 space-y-3"
        >
          <div className="text-xs font-medium text-[#518994] dark:text-[#6698a0]">
            Start Model Pull Request or Benchmark Thread
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
            >
              <option value="openforge/qwen2.5-coder-32b">openforge/qwen2.5-coder-32b</option>
              <option value="meta-llama/llama-3.3-70b-instruct">meta-llama/llama-3.3-70b-instruct</option>
              <option value="deepseek-ai/deepseek-r1-distill-14b">deepseek-ai/deepseek-r1-distill-14b</option>
            </select>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as CommunityDiscussion['type'])}
              className="px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
            >
              <option value="Discussion">Discussion</option>
              <option value="PR">Pull Request</option>
              <option value="Benchmark">Benchmark</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. Quantize 32B weights with IQ4_NL calibration)"
              className="flex-1 px-3 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
            />
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md whitespace-nowrap"
            >
              Post Thread
            </button>
          </div>
        </form>

        <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30]">
          {discussions.map((d) => (
            <div key={d.id} className="p-4 flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0]">
                  {d.repo} · {d.type} · {d.status}
                </div>
                <div className="text-sm font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                  {d.title}
                </div>
                <div className="text-xs text-[#518994] dark:text-[#6698a0]">
                  Opened by @{d.author} · {d.updatedAt}
                </div>
              </div>
              <div className="inline-flex items-center gap-1 text-xs text-[#518994] dark:text-[#6698a0] tabular-nums shrink-0">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>{d.replies}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Organization & RBAC Roster */}
      <div className="xl:col-span-5 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#518994]" />
            <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
              Organization Workspace · openforge-core
            </h3>
          </div>
          <span className="text-xs text-[#518994] dark:text-[#6698a0]">Pro Tier · 500 GiB S3</span>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-[#172a30]">
          {ORG_MEMBERS.map((m) => (
            <div key={m.handle} className="px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                  {m.name}
                </div>
                <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0]">
                  @{m.handle} · {m.authMethod}
                </div>
              </div>
              <span className="text-xs font-medium text-[#78b8c3] dark:text-[#8cc0c7]">
                {m.role}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
