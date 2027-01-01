import { ArrowRight, CheckCircle2, Cpu, ListChecks, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { BatchTask, EngineSettings, SettingsTab } from '../../types';
import type { ReadinessSummary } from '../../utils/readiness';

interface StudioContextRailProps {
  engineSettings: EngineSettings;
  readiness: ReadinessSummary;
  queueTasks: BatchTask[];
  onOpenTasks: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onLoadSample: () => void;
}

export function StudioContextRail({
  engineSettings,
  readiness,
  queueTasks,
  onOpenTasks,
  onOpenSettings,
  onLoadSample,
}: StudioContextRailProps) {
  const runningTask = queueTasks.find((t) => t.status === 'running') ?? null;
  const queuedCount = queueTasks.filter((t) => t.status === 'queued').length;
  const failedCount = queueTasks.filter((t) => t.status === 'failed').length;

  const rewriteReady = !readiness.rewriteDisabledReason;
  const ttsReady = !readiness.synthesizeDisabledReason;
  const asrReady = !readiness.asrDisabledReason;

  return (
    <div className="flex flex-col gap-5 min-w-0">
      {/* Live Queue Snapshot */}
      <Card size="sm" className="gap-0">
        <CardHeader className="border-b border-border/70 pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            {runningTask ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" aria-hidden="true" />
            ) : (
              <ListChecks className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            )}
            <span>后台制作状态</span>
          </CardTitle>
          <button
            type="button"
            onClick={onOpenTasks}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline underline-offset-2 shrink-0 cursor-pointer"
          >
            任务中心
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </CardHeader>
        <CardContent className="pt-3.5 flex flex-col gap-3">
          {runningTask ? (
            <div className="flex flex-col gap-2">
              <p
                className="text-sm font-medium text-foreground line-clamp-1"
                title={runningTask.title}
              >
                {runningTask.title}
              </p>
              <Progress value={Math.max(4, Math.min(100, runningTask.progressPct ?? 0))} />
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span className="truncate">{runningTask.stageMessage || '后台处理中…'}</span>
                <span className="shrink-0 font-medium text-foreground">
                  {Math.round(runningTask.progressPct ?? 0)}%
                </span>
              </div>
              {queuedCount > 0 && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  另有 {queuedCount} 项任务正在排队等待执行
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {queuedCount > 0
                  ? `当前有 ${queuedCount} 项任务排队中，可前往任务中心启动或调整顺序。`
                  : failedCount > 0
                    ? `队列空闲，有 ${failedCount} 项历史失败任务可前往任务中心重试。`
                    : '队列空闲。提交链接或本地音视频后，将在后台静默完成提取、改写与合成。'}
              </p>
              <div>
                <Button type="button" variant="outline" size="sm" onClick={onLoadSample}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  载入示例体验精调
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Active Engine & Pipeline Summary (Apple Grouped Rows) */}
      <Card size="sm" className="gap-0">
        <CardHeader className="border-b border-border/70 pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Cpu className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <span>当前制作引擎</span>
          </CardTitle>
          <button
            type="button"
            onClick={() => onOpenSettings('engines')}
            className="text-xs font-medium text-primary hover:underline underline-offset-2 shrink-0 cursor-pointer"
          >
            调整
          </button>
        </CardHeader>
        <CardContent className="p-0 divide-y divide-border/60 text-xs">
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">脚本改写</span>
            <button
              type="button"
              onClick={() => onOpenSettings('keys')}
              className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <span
                className={`h-2 w-2 rounded-full ${rewriteReady ? 'bg-emerald-500' : 'bg-sky-500'}`}
                aria-hidden="true"
              />
              <span className="truncate max-w-[160px]">
                {rewriteReady
                  ? readiness.checks
                      .find((c) => c.id === 'text-llm')
                      ?.label.replace(/^改写 LLM · /, '') || '线上 AI 自动改写'
                  : '外部网页 AI（半自动）'}
              </span>
            </button>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">语音合成</span>
            <button
              type="button"
              onClick={() => onOpenSettings('engines')}
              className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <span
                className={`h-2 w-2 rounded-full ${ttsReady ? 'bg-emerald-500' : 'bg-amber-500'}`}
                aria-hidden="true"
              />
              <span>
                {engineSettings.ttsEngine === 'local'
                  ? '本地 Qwen3 1.7B 双模型'
                  : '云端 Gemini TTS'}
              </span>
            </button>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-muted-foreground">音视频转写</span>
            <button
              type="button"
              onClick={() => onOpenSettings('engines')}
              className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <span
                className={`h-2 w-2 rounded-full ${asrReady ? 'bg-emerald-500' : 'bg-amber-500'}`}
                aria-hidden="true"
              />
              <span>{engineSettings.asrMode === 'local' ? '本地 ASR' : '云端 Gemini ASR'}</span>
            </button>
          </div>
          <div className="px-4 py-3 flex items-start gap-2 text-muted-foreground bg-muted/25">
            <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed">
              短片按原长精讲不注水；超 60 分钟长视频自动拆解目录并存入「播客库 → 章节本」。
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
