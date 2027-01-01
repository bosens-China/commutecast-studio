import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { PublicConfig, WorkflowProfile } from '../types';
import {
  type ReadinessSummary,
  WORKFLOW_PRESET_ORDER,
  WORKFLOW_PROFILE_META,
} from '../utils/readiness';
import { TextLlmProviderCard } from './keys/TextLlmProviderCard';

interface OnboardingStep1BodyProps {
  config: PublicConfig | null;
  activeProfile: WorkflowProfile;
  readiness: ReadinessSummary;
  checking: boolean;
  onPickProfile: (profile: WorkflowProfile) => void;
  onConfigUpdated: (next: PublicConfig) => void;
  onNavigateFix: (target: 'keys' | 'engines') => void;
}

export function OnboardingStep1Body({
  config,
  activeProfile,
  readiness,
  checking,
  onPickProfile,
  onConfigUpdated,
  onNavigateFix,
}: OnboardingStep1BodyProps) {
  return (
    <>
      <div className="flex flex-col gap-2">
        {readiness.isCustomMix && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline" className="min-w-0 shrink">
              当前为自定义混搭
            </Badge>
            <span>直接点「下一步」保留现状，或点下方卡片切换预设。</span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {WORKFLOW_PRESET_ORDER.map((key) => {
            const meta = WORKFLOW_PROFILE_META[key];
            const selected = activeProfile === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onPickProfile(key)}
                className={`rounded-lg border p-3 text-left transition-colors flex flex-col gap-1 cursor-pointer ${
                  selected
                    ? 'border-foreground bg-muted/50 shadow-xs'
                    : 'border-border bg-background hover:border-foreground/40'
                }`}
              >
                <div className="text-xs font-medium text-foreground">{meta.title}</div>
                <p className="text-xs text-muted-foreground leading-relaxed">{meta.tagline}</p>
              </button>
            );
          })}
        </div>
      </div>

      {activeProfile === 'local-only' ? (
        <div className="rounded-lg bg-muted/45 p-3.5 flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="leading-relaxed">
            <strong className="text-foreground">半自动模式无需填写任何 API Key</strong>
            ：本地完成听写与配音，改写环节一键复制去外部网页 AI
            并粘回标准格式即可。后续若想一键全自动，随时可在「设置 → 凭证与用量」补配任一文本模型。
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <TextLlmProviderCard compact config={config} onConfigUpdated={onConfigUpdated} />
          <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
            <span>暂不配置也能用（进入外部网页 AI 半自动改写）</span>
            <button
              type="button"
              onClick={() => onPickProfile('local-only')}
              className="underline underline-offset-2 text-foreground hover:opacity-80 cursor-pointer shrink-0"
            >
              先切纯本地半自动
            </button>
          </div>
        </div>
      )}

      <div className="rounded-lg bg-muted/40 p-3.5 flex flex-col gap-2">
        <div className="text-xs font-medium text-muted-foreground">
          当前路线（{WORKFLOW_PROFILE_META[activeProfile].title}）环境检查
        </div>
        {checking ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            正在检测本机依赖与凭证状态...
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {readiness.checks.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0 text-xs"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  {item.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  )}
                  <span className={item.ok ? 'text-foreground' : 'text-foreground font-medium'}>
                    {item.label}
                  </span>
                </span>
                {!item.ok && (
                  <button
                    type="button"
                    onClick={() => onNavigateFix(item.targetView)}
                    className="text-xs text-foreground underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0"
                  >
                    {item.targetView === 'keys' ? '去配置凭证' : '去引擎页修复'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
