import { useState } from 'react';
import { Search } from 'lucide-react';
import { CommunityView } from '../components/CommunityView';
import { AppShell } from '../components/layout/AppShell';
import { usePlatform } from '../lib/store';

export function CommunityPage() {
  const { discussions, addDiscussion } = usePlatform();
  const [filterType, setFilterType] = useState<'all' | 'PR' | 'Discussion' | 'Benchmark'>('all');
  const [query, setQuery] = useState('');

  const filtered = discussions.filter((d) => {
    const matchType = filterType === 'all' || d.type === filterType;
    const matchQuery =
      !query.trim() ||
      d.title.toLowerCase().includes(query.trim().toLowerCase()) ||
      d.repo.toLowerCase().includes(query.trim().toLowerCase());
    return matchType && matchQuery;
  });

  return (
    <AppShell breadcrumb="Community Discussions">
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
            Community Discussions &amp; Organization RBAC
          </h1>
          <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
            Collaborate on Modelfile pull requests, hardware quantization benchmarks, and organization permissions.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-[#477983] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search discussions or repos..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#0f1d26] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#070c10] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
            {(['all', 'PR', 'Discussion', 'Benchmark'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className={`px-2.5 py-1 text-xs font-medium rounded ${
                  filterType === t
                    ? 'bg-[#0f1d26] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                    : 'text-[#518994] dark:text-[#6698a0]'
                }`}
              >
                {t === 'all' ? 'All' : t}
              </button>
            ))}
          </div>
        </div>

        <CommunityView discussions={filtered} onAddDiscussion={addDiscussion} />
      </div>
    </AppShell>
  );
}
