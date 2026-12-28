import type { PublicConfig } from '../types';
import { ApiKeyPoolCard } from './keys/ApiKeyPoolCard';
import { UsageDashboardCard } from './keys/UsageDashboardCard';

interface KeysUsageViewProps {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
}

export function KeysUsageView({ config, onConfigUpdated }: KeysUsageViewProps) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">密钥与用量</h1>
        <p className="text-sm text-muted-foreground">
          统一管理 Gemini 免费 / 付费双 Key 无缝接力策略、小米 MiMo 密钥与本地实时费用账本。
        </p>
      </div>

      <ApiKeyPoolCard config={config} onConfigUpdated={onConfigUpdated} />
      <UsageDashboardCard />
    </div>
  );
}
