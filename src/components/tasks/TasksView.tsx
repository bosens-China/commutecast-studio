import { ArrowRight, ListChecks, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { BatchTask, PodcastEpisode } from '../../types';
import { BackgroundTasksPanel } from '../studio/BackgroundTasksPanel';

export interface TasksViewProps {
  tasks: BatchTask[];
  episodes: PodcastEpisode[];
  queueEnabled: boolean;
  onToggleQueueEnabled: () => void;
  onCancelRunningTask: () => void;
  onRestartTask: (taskId: string) => void;
  onRestartAllFailed: () => void;
  onAttachAudioAndRetry: (taskId: string, file: File) => void;
  onDeleteTask: (taskId: string) => void;
  onClearCompletedHistory: () => void;
  onPlayEpisode?: (episode: PodcastEpisode) => void;
  onOpenImmersive?: (episode: PodcastEpisode) => void;
  onOpenProject?: (projectId: string) => void;
  onGoStudio: () => void;
  onLoadSample: () => void;
}

export function TasksView({
  tasks,
  episodes,
  queueEnabled,
  onToggleQueueEnabled,
  onCancelRunningTask,
  onRestartTask,
  onRestartAllFailed,
  onAttachAudioAndRetry,
  onDeleteTask,
  onClearCompletedHistory,
  onPlayEpisode,
  onOpenImmersive,
  onOpenProject,
  onGoStudio,
  onLoadSample,
}: TasksViewProps) {
  const runningCount = tasks.filter((t) => t.status === 'running').length;
  const queuedCount = tasks.filter((t) => t.status === 'queued').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const failedCount = tasks.filter((t) => t.status === 'failed').length;

  return (
    <div className="w-full flex flex-col gap-6 min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">任务中心</h1>
          <p className="text-sm text-muted-foreground">
            实时追踪所有后台字幕提取、AI 改写与语音合成任务。
          </p>
        </div>

        <Button type="button" variant="outline" size="sm" className="bg-card" onClick={onGoStudio}>
          <span>前往制作台</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>

      {tasks.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-2xl bg-card ring-1 ring-black/[0.06] dark:ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">运行中</span>
            <span className="text-2xl font-semibold tabular-nums text-primary">{runningCount}</span>
          </div>
          <div className="rounded-2xl bg-card ring-1 ring-black/[0.06] dark:ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">排队等待</span>
            <span className="text-2xl font-semibold tabular-nums text-foreground">
              {queuedCount}
            </span>
          </div>
          <div className="rounded-2xl bg-card ring-1 ring-black/[0.06] dark:ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">已完成</span>
            <span className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {completedCount}
            </span>
          </div>
          <div className="rounded-2xl bg-card ring-1 ring-black/[0.06] dark:ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] px-4 py-3.5 flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">异常失败</span>
            <span
              className={`text-2xl font-semibold tabular-nums ${
                failedCount > 0 ? 'text-destructive' : 'text-muted-foreground'
              }`}
            >
              {failedCount}
            </span>
          </div>
        </div>
      )}

      {tasks.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <ListChecks className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1 max-w-sm">
              <h2 className="text-sm font-medium text-foreground">当前没有后台任务</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                在「期刊雷达」勾选想听的视频，或在「制作台」投喂 YouTube
                链接与本地音视频后，所有异步进度都会在这里实时追踪。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button type="button" size="sm" onClick={onGoStudio}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                去制作台新建任务
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={onLoadSample}>
                载入示例去精调
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <BackgroundTasksPanel
          tasks={tasks}
          episodes={episodes}
          queueEnabled={queueEnabled}
          onToggleQueueEnabled={onToggleQueueEnabled}
          onCancelRunningTask={onCancelRunningTask}
          onRestartTask={onRestartTask}
          onRestartAllFailed={onRestartAllFailed}
          onAttachAudioAndRetry={onAttachAudioAndRetry}
          onDeleteTask={onDeleteTask}
          onClearCompletedHistory={onClearCompletedHistory}
          onPlayEpisode={onPlayEpisode}
          onOpenImmersive={onOpenImmersive}
          onOpenProject={onOpenProject}
        />
      )}
    </div>
  );
}
