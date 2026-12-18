import { AppShell } from '../components/layout/AppShell';
import { PlaygroundView } from '../components/PlaygroundView';
import { useRouter } from '../lib/router';

export function PlaygroundPage() {
  const { navigate } = useRouter();

  return (
    <AppShell
      breadcrumb="AI Playground"
      primaryAction={{ label: 'Ollama Models', onClick: () => navigate('/ollama') }}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
              AI Playground
            </h1>
            <p className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
              Stream and compare Ollama and server models with persistent conversations, Markdown code highlighting, and live latency/token telemetry.
            </p>
          </div>
        </div>

        <PlaygroundView />
      </div>
    </AppShell>
  );
}
