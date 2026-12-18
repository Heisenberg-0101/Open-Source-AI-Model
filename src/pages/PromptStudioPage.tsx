import { AppShell } from '../components/layout/AppShell';
import { PromptStudioView } from '../components/PromptStudioView';
import { useRouter } from '../lib/router';

export function PromptStudioPage() {
  const { navigate } = useRouter();

  return (
    <AppShell
      breadcrumb="Prompt Studio"
      primaryAction={{ label: 'Open Playground', onClick: () => navigate('/playground') }}
    >
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
            Prompt Engineering Studio
          </h1>
          <p className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
            Author versioned system and user prompts, bind dynamic variables, estimate tokens, test across live Ollama models, and score outputs objectively.
          </p>
        </div>

        <PromptStudioView />
      </div>
    </AppShell>
  );
}
