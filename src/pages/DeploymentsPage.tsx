import { AppShell } from '../components/layout/AppShell';
import { DeploymentsApiView } from '../components/DeploymentsApiView';
import { useRouter } from '../lib/router';
import { usePlatform } from '../lib/store';

export function DeploymentsPage() {
  const { navigate } = useRouter();
  const {
    user,
    managedDeployments,
    eligibleModels,
    managedApiKeys,
    tenantQuota,
    deploymentAnalytics,
    deploymentLogs,
    servingRuntime,
    refreshDeployments,
  } = usePlatform();

  const actor = user ? { handle: user.handle, role: user.role } : null;

  return (
    <AppShell
      breadcrumb="Deployments & Inference API"
      primaryAction={{ label: 'API Keys & Quotas', onClick: () => navigate('/settings/api-keys') }}
    >
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#a4dce6] dark:text-[#a5f3fc]">
            Model Deployment &amp; Inference API Gateway
          </h1>
          <p className="mt-1 text-sm text-[#63a0ab] dark:text-[#6698a0]">
            Deploy security-verified models into isolated serving containers, manage revisions, enforce API key rate limits and token quotas, and inspect real request telemetry.
          </p>
        </div>

        <DeploymentsApiView
          deployments={managedDeployments}
          eligibleModels={eligibleModels}
          apiKeys={managedApiKeys}
          tenantQuota={tenantQuota}
          analytics={deploymentAnalytics}
          logs={deploymentLogs}
          servingRuntime={servingRuntime}
          actor={actor}
          onRefresh={refreshDeployments}
        />
      </div>
    </AppShell>
  );
}
