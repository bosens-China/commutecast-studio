import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LocalTtsCapabilities, RecommendedModel } from '../types';

interface LocalDualModelChecklistProps {
  models: RecommendedModel[];
  localCapabilities: LocalTtsCapabilities | null;
  onGoEngineSettings: () => void;
}

export function LocalDualModelChecklist({
  models,
  localCapabilities,
  onGoEngineSettings,
}: LocalDualModelChecklistProps) {
  const customVoiceCached = models.some(
    (m) => m.role === 'tts' && m.id.toLowerCase().includes('customvoice') && m.cached
  );
  const baseCached = models.some(
    (m) => m.role === 'tts' && m.id.toLowerCase().includes('base') && m.cached
  );
  const demucsReady = Boolean(localCapabilities?.demucsAvailable);

  return (
    <div className="rounded-lg border border-border/80 bg-muted/35 p-3.5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-foreground">
          本地默认集成：内置声线 + 主讲人克隆双模型分工
        </div>
        <Button type="button" variant="outline" size="xs" onClick={onGoEngineSettings}>
          去下载 / 安装依赖
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Button>
      </div>
      <div className="divide-y divide-border/60 text-xs">
        <div className="py-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 min-w-0">
            {customVoiceCached ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            )}
            <span className="text-foreground">内置播客声线（Qwen3-TTS 1.7B CustomVoice）</span>
          </span>
          <span className="text-muted-foreground shrink-0">
            {customVoiceCached ? '已缓存' : '需下载（日常直接用）'}
          </span>
        </div>
        <div className="py-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 min-w-0">
            {baseCached ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            )}
            <span className="text-foreground">主讲人克隆引擎（Qwen3-TTS 1.7B Base）</span>
          </span>
          <span className="text-muted-foreground shrink-0">
            {baseCached ? '已缓存' : '需下载（勾选克隆时自动切）'}
          </span>
        </div>
        <div className="py-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 min-w-0">
            {demucsReady ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle
                className="h-3.5 w-3.5 text-muted-foreground shrink-0"
                aria-hidden="true"
              />
            )}
            <span className="text-foreground">原视频人声剥离（Demucs，可选）</span>
          </span>
          <span className="text-muted-foreground shrink-0">
            {demucsReady ? '已就绪' : '未装时自动走 FFmpeg 降噪'}
          </span>
        </div>
      </div>
    </div>
  );
}
