import { RouterProvider, useRouter } from './lib/router';
import { PlatformProvider } from './lib/store';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExploreModelsPage } from './pages/ExploreModelsPage';
import { ModelDetailsPage } from './pages/ModelDetailsPage';
import { PlaygroundPage } from './pages/PlaygroundPage';
import { PromptStudioPage } from './pages/PromptStudioPage';
import { DatasetExplorerPage } from './pages/DatasetExplorerPage';
import { ModelUploadPage } from './pages/ModelUploadPage';
import { DeploymentsPage } from './pages/DeploymentsPage';
import { ApiKeysSettingsPage } from './pages/ApiKeysSettingsPage';
import { ProfilePage } from './pages/ProfilePage';
import { DocsPage } from './pages/DocsPage';
import { CommunityPage } from './pages/CommunityPage';
import { OllamaRuntimePage } from './pages/OllamaRuntimePage';

function RouteSwitch() {
  const { pathname } = useRouter();

  if (pathname === '/' || pathname === '/dashboard') return <DashboardPage />;
  if (pathname === '/models') return <ExploreModelsPage />;
  if (pathname === '/overview') return <LandingPage />;
  if (pathname === '/auth') return <AuthPage />;
  if (pathname.startsWith('/models/')) {
    const repoId = decodeURIComponent(pathname.slice('/models/'.length));
    return <ModelDetailsPage repoId={repoId} />;
  }
  if (pathname === '/ollama') return <OllamaRuntimePage />;
  if (pathname === '/playground') return <PlaygroundPage />;
  if (pathname === '/prompts') return <PromptStudioPage />;
  if (pathname === '/datasets') return <DatasetExplorerPage />;
  if (pathname === '/upload') return <ModelUploadPage />;
  if (pathname === '/deployments') return <DeploymentsPage />;
  if (pathname === '/settings/api-keys') return <ApiKeysSettingsPage />;
  if (pathname === '/profile') return <ProfilePage />;
  if (pathname === '/docs') return <DocsPage />;
  if (pathname === '/community') return <CommunityPage />;

  return <DashboardPage />;
}

export default function App() {
  return (
    <PlatformProvider>
      <RouterProvider>
        <RouteSwitch />
      </RouterProvider>
    </PlatformProvider>
  );
}
