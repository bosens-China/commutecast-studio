import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Headphones,
  ListChecks,
  Maximize2,
  Play,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { BatchTask, PodcastEpisode } from '../../types';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatTimestamp } from '../../utils/podcastPipeline';
import { BackgroundTasksPanel } from './BackgroundTasksPanel';

export interface StudioRightRailProps {
  queueTasks: BatchTask[];
  episodes: PodcastEpisode[];
  queueEnabled: boolean;
  onToggleQueueEnabled: () => void;
  onCancelRunningTask: () => void;
  onRestartTask: (taskId: string) => void;
  onRestartAllFailed: () => void;
  onAttachAudioAndRetry: (taskId: string, file: File) => void;
  onDeleteTask: (taskId: string) => void;
  onClearCompletedHistory: () => void;
  onLoadSample: () => void;
  onOpenFineTune: () => void;
  onPlayEpisode?: (episode: PodcastEpisode) => void;
  onOpenImmersive?: (episode: PodcastEpisode) => void;
  onOpenLibrary?: () => void;
}

const COVER_GRADIENTS = [
  'from-slate-800 via-zinc-900 to-indigo-950',
  'from-zinc-800 via-neutral-900 to-emerald-950',
  'from-stone-800 via-zinc-900 to-amber-950',
  'from-slate-900 via-indigo-950 to-sky-950',
];

function pickGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_GRADIENTS[Math.abs(hash) % COVER_GRADIENTS.length];
}

export function StudioRightRail({
  queueTasks,
  episodes,
  queueEnabled,
  onToggleQueueEnabled,
  onCancelRunningTask,
  onRestartTask,
  onRestartAllFailed,
  onAttachAudioAndRetry,
  onDeleteTask,
  onClearCompletedHistory,
  onLoadSample,
  onOpenFineTune,
  onPlayEpisode,
  onOpenImmersive,
  onOpenLibrary,
}: StudioRightRailProps) {
  const [failedCoverIds, setFailedCoverIds] = useState<Record<string, boolean>>({});

  const recentEpisodes = useMemo(
    () => [...episodes].sort((a, b) => b.createdAt - a.createdAt).slice(0, 4),
    [episodes]
  );

  return (
    <div className="space-y-5 min-w-0">
      {queueTasks.length > 0 ? (
        <BackgroundTasksPanel
          tasks={queueTasks}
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
        />
      ) : (
        <Card size="sm">
          <CardContent className="flex flex-col gap-3 py-1">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <ListChecks className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <h2 className="text-sm font-medium text-foreground">生成队列空闲</h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  提交链接、音视频或文本后，后台提取与合成进度会在这里实时显示。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={onLoadSample}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                加载示例
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={onOpenFineTune}>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                分步精调
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card size="sm" className="gap-0">
        <CardHeader className="border-b pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm font-medium">最近播客速听</CardTitle>
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
            >
              <span>查看全部</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {recentEpisodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Headphones className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs text-muted-foreground max-w-[240px]">
                还没有已完成的播客，生成第一期后可在这里一键播放或进入沉浸模式。
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border/70">
              {recentEpisodes.map((ep) => {
                const coverSrc = getEpisodeCoverSrc(ep);
                const showCover = Boolean(coverSrc && !failedCoverIds[ep.id]);
                const badgeLabel = ep.branchLabel || ep.engineLabel;
                const gradient = pickGradient(ep.groupId || ep.id);

                return (
                  <li
                    key={ep.id}
                    className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40 min-w-0"
                  >
                    <button
                      type="button"
                      onClick={() => onPlayEpisode?.(ep)}
                      aria-label={`播放「${ep.title}」`}
                      className={`relative h-10 w-[72px] shrink-0 overflow-hidden rounded-md bg-gradient-to-br ${gradient} text-zinc-200/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}
                    >
                      {showCover ? (
                        <img
                          src={coverSrc!}
                          alt=""
                          loading="lazy"
                          onError={() => setFailedCoverIds((prev) => ({ ...prev, [ep.id]: true }))}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center">
                          <Headphones className="h-4 w-4 opacity-85" aria-hidden="true" />
                        </span>
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        onClick={() => onPlayEpisode?.(ep)}
                        title={ep.title}
                        className="block w-full truncate text-left text-sm font-medium text-foreground hover:underline underline-offset-2 focus-visible:outline-none focus-visible:underline"
                      >
                        {ep.title}
                      </button>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Badge
                          variant="secondary"
                          title={badgeLabel}
                          className="max-w-[140px] px-1.5 py-0 text-[11px] font-normal h-4"
                        >
                          <span className="truncate">{badgeLabel}</span>
                        </Badge>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatTimestamp(ep.durationSec)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-sm"
                        disabled={!onPlayEpisode}
                        onClick={() => onPlayEpisode?.(ep)}
                        aria-label={`播放「${ep.title}」`}
                        title="播放"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={!onOpenImmersive}
                        onClick={() => onOpenImmersive?.(ep)}
                        aria-label={`沉浸播放「${ep.title}」`}
                        title="沉浸播放"
                      >
                        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
