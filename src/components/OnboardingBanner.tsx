import { useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Compass, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import type { EngineSettings, WorkflowProfile } from '../types';
import { WORKFLOW_PROFILE_META, type ReadinessSummary } from '../utils/readiness';

interface OnboardingBannerProps {
  activeProfile: WorkflowProfile;
  readiness: ReadinessSummary;
  checking?: boolean;
  onSelectProfile: (
    profile: WorkflowProfile,
    patch: Partial<EngineSettings>
  ) => Promise<void>;
  onCompleteSetup: () => Promise<void>;
  onDismissForSession: () => void;
  onOpenEngineSettings: () => void;
  onOpenKeysView: () => void;
}

const PROFILE_ORDER: WorkflowProfile[] = ['hybrid-free', 'cloud-full', 'local-offline'];

export function OnboardingBanner({
  activeProfile,
  readiness,
  checking = false,
  onSelectProfile,
  onCompleteSetup,
  onDismissForSession,
  onOpenEngineSettings,
  onOpenKeysView,
}: OnboardingBannerProps) {
  const [saving, setSaving] = useState(false);

  const handlePickProfile = async (profile: WorkflowProfile) => {
    const meta = WORKFLOW_PROFILE_META[profile];
    await onSelectProfile(profile, {
      asrMode: meta.asrMode,
      ttsEngine: meta.ttsEngine,
      ttsMode: meta.ttsEngine === 'local' ? 'local' : 'cloud',
    });
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      await onCompleteSetup();
    } finally {
      setSaving(false);
    }
  };

  const hasMissingEngineCheck = readiness.checks.some(
    (c) => !c.ok && c.targetView === 'engines'
  );

  return (
    <Card className="border-foreground/20 bg-muted/30">
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3">
        <div className="space-y-1">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Compass className="h-4 w-4 text-foreground" aria-hidden="true" />
            选择你的通勤播客使用路线（可随时调整）
          </CardTitle>
          <CardDescription className="text-xs">
            根据你偏好的成本与硬件，仅检查当前路线真正需要的依赖；YouTube 字幕提取、直接文本与外部 AI 始终免配置可用。
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="关闭路线向导"
          onClick={onDismissForSession}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {PROFILE_ORDER.map((key) => {
            const meta = WORKFLOW_PROFILE_META[key];
            const selected = activeProfile === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => void handlePickProfile(key)}
                className={`rounded-lg border p-3 text-left transition-colors space-y-1 ${
                  selected
                    ? 'border-foreground bg-background shadow-xs'
                    : 'border-border bg-background/60 hover:border-foreground/40'
                }`}
              >
                <div className="text-xs font-medium text-foreground">{meta.title}</div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">{meta.tagline}</p>
              </button>
            );
          })}
        </div>

        <div className="rounded-md border border-border bg-background p-3 space-y-2">
          <div className="text-[11px] font-medium text-muted-foreground">
            当前路线（{WORKFLOW_PROFILE_META[activeProfile].title}）环境检查：
          </div>
          {checking ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              正在检测本机依赖与密钥状态...
            </div>
          ) : (
            <div className="space-y-1.5">
              {readiness.checks.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5">
                    {item.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                    )}
                    <span className={item.ok ? 'text-foreground' : 'text-foreground font-medium'}>
                      {item.label}
                    </span>
                  </span>
                  {!item.ok && <span className="text-[11px] text-muted-foreground">{item.hint}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>

      <CardFooter className="flex-wrap justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDismissForSession}>
          先逛逛，稍后配置
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {readiness.hasMissingKey && (
            <Button type="button" variant="outline" size="sm" onClick={onOpenKeysView} className="h-8">
              去配置密钥
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          {hasMissingEngineCheck && (
            <Button type="button" variant="outline" size="sm" onClick={onOpenEngineSettings} className="h-8">
              前往引擎与硬件修复
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleFinish()} className="h-8">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            完成配置
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
