import { useMemo, useRef } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Eraser,
  Headphones,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from 'cn';
import type { BatchTask, PodcastEpisode } from '../../types';
import { sortTasksForDisplay, summarizeQueueCounts } from '../../utils/batchQueue';
import { formatTimestamp } from '../../utils/podcastPipeline';
import { ActionTooltip } from '../ui/action-tooltip';

export interface BackgroundTasksPanelProps {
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
}

const STAGE_LABELS: Record<BatchTask['stage'], string> = {
  idle: '等待调度',
  extracting: '提取字幕',
  transcribing: '音轨转写',
  rewriting: 'AI 播客脚本改写',
  synthesizing: '合成并封装 MP3',
  done: '已完成',
};

const KIND_BADGE: Record<NonNullable<BatchTask['kind']>, string> = {
  youtube: 'YouTube',
  audio: '音视频',
  text: '文本',
  branch: '分支',
  chapter: '章节',
};

function formatTaskStatusMessage(raw: string): string {
  return raw
    .replace(/[：:]\s*[^\s，。,；;]*\.mp3\b/gi, '')
    .replace(/\s*\([^)]*\.mp3[^)]*\)/gi, '')
    .replace(/\s*[^\s，。,；;]*\.mp3\b/gi, '')
    .replace(/\s*[·•]\s*$/g, '')
    .trim();
}

export function BackgroundTasksPanel({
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
}: BackgroundTasksPanelProps) {
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const attachTaskIdRef = useRef<string | null>(null);

  const counts = useMemo(() => summarizeQueueCounts(tasks), [tasks]);
  const sortedTasks = useMemo(() => sortTasksForDisplay(tasks), [tasks]);
  const episodeMap = useMemo(() => new Map(episodes.map((ep) => [ep.id, ep])), [episodes]);

  if (tasks.length === 0) return null;

  return (
    <Card>
      <input
        ref={attachInputRef}
        type="file"
        accept="audio/*,video/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.mp4,.mov,.mkv"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const taskId = attachTaskIdRef.current;
          if (file && taskId) {
            onAttachAudioAndRetry(taskId, file);
          }
          if (attachInputRef.current) attachInputRef.current.value = '';
          attachTaskIdRef.current = null;
        }}
      />

      <CardHeader className="px-4 sm:px-6 flex flex-row flex-wrap items-center justify-between gap-2.5 border-b pb-3.5">
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardTitle className="text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="whitespace-nowrap">后台生成任务</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums whitespace-nowrap">
              进行中 {counts.running} · 排队 {counts.queued} · 完成 {counts.completed}
            </span>
            {counts.failed > 0 && (
              <Badge variant="destructive" className="tabular-nums whitespace-nowrap shrink-0">
                失败 {counts.failed}
              </Badge>
            )}
          </CardTitle>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {(counts.running > 0 || counts.queued > 0) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="whitespace-nowrap shrink-0"
              onClick={onToggleQueueEnabled}
            >
              {queueEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  暂停
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  继续
                </>
              )}
            </Button>
          )}
          {counts.failed > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="whitespace-nowrap shrink-0"
              onClick={onRestartAllFailed}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重试失败
            </Button>
          )}
          {counts.running > 0 && (
            <ActionTooltip tip="取消当前任务">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="取消当前任务"
                onClick={onCancelRunningTask}
                className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </ActionTooltip>
          )}
          {counts.completed > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="whitespace-nowrap shrink-0"
              onClick={onClearCompletedHistory}
            >
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              清空已完成
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0 divide-y divide-border">
        {sortedTasks.map((task) => {
          const ep = task.episodeId ? episodeMap.get(task.episodeId) : undefined;
          const kind = task.kind ?? 'youtube';
          return (
            <div key={task.id} className="p-4 sm:px-6 flex flex-col gap-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {task.coverUrl && (
                    <img
                      src={task.coverUrl}
                      alt=""
                      className="h-12 w-[84px] rounded-md object-cover shrink-0 border border-border bg-muted"
                    />
                  )}
                  <div className="min-w-0 flex-1 flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <Badge variant="secondary" className="shrink-0">
                        {KIND_BADGE[kind]}
                      </Badge>
                      {task.dualTtsCompare && (
                        <Badge
                          variant="outline"
                          className="min-w-0 shrink max-w-full border-violet-600/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        >
                          <span className="truncate">云端+本地双版</span>
                        </Badge>
                      )}
                      {task.branchLabel && (
                        <Badge
                          variant="outline"
                          className="min-w-0 shrink max-w-full border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                        >
                          <span className="truncate">{task.branchLabel}</span>
                        </Badge>
                      )}
                    </div>
                    <p
                      title={task.title || task.url || '未命名任务'}
                      className="text-sm font-medium leading-snug text-foreground line-clamp-2 break-words"
                    >
                      {task.title || task.url || '未命名任务'}
                    </p>
                    {task.originalTitle && task.originalTitle !== task.title && (
                      <p className="text-xs text-muted-foreground truncate">
                        原题：{task.originalTitle}
                      </p>
                    )}

                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
                      {task.status === 'running' && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600 shrink-0" />
                      )}
                      {task.status === 'queued' && <Clock className="h-3.5 w-3.5 shrink-0" />}
                      {task.status === 'completed' && (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      )}
                      {task.status === 'failed' && (
                        <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
                      )}
                      {(() => {
                        const cleanedStageMsg = task.stageMessage
                          ? formatTaskStatusMessage(task.stageMessage)
                          : '';
                        const statusText =
                          task.status === 'failed'
                            ? task.errorMessage || cleanedStageMsg || '任务失败'
                            : task.status === 'completed' && task.dualTtsCompare && cleanedStageMsg
                              ? cleanedStageMsg
                              : task.status === 'completed' && ep
                                ? `已生成并入库 · ${formatTimestamp(ep.durationSec)}`
                                : cleanedStageMsg || STAGE_LABELS[task.stage];
                        return (
                          <span
                            title={statusText}
                            className={cn(
                              'truncate tabular-nums',
                              task.status === 'failed' && 'text-destructive',
                              task.status === 'running' && 'text-foreground font-medium'
                            )}
                          >
                            {statusText}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                  {task.status === 'completed' && task.projectId && onOpenProject && !ep && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap shrink-0"
                      onClick={() => onOpenProject(task.projectId!)}
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      打开章节本选章
                    </Button>
                  )}
                  {task.status === 'completed' && ep && (
                    <>
                      {onPlayEpisode && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="whitespace-nowrap shrink-0"
                          onClick={() => onPlayEpisode(ep)}
                        >
                          <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                          收听
                        </Button>
                      )}
                      {task.projectId && onOpenProject && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="whitespace-nowrap shrink-0"
                          onClick={() => onOpenProject(task.projectId!)}
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          章节本
                        </Button>
                      )}
                      {onOpenImmersive && (
                        <ActionTooltip tip="沉浸播放">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="沉浸播放"
                            onClick={() => onOpenImmersive(ep)}
                            className="shrink-0 text-muted-foreground hover:text-foreground"
                          >
                            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </ActionTooltip>
                      )}
                    </>
                  )}
                  {task.status === 'failed' && (
                    <>
                      {kind === 'youtube' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="whitespace-nowrap shrink-0"
                          onClick={() => {
                            attachTaskIdRef.current = task.id;
                            attachInputRef.current?.click();
                          }}
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          补传音轨
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="whitespace-nowrap shrink-0"
                        onClick={() => onRestartTask(task.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        重试
                      </Button>
                    </>
                  )}
                  {task.status !== 'running' && (
                    <ActionTooltip tip="移除任务">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="移除任务"
                        onClick={() => onDeleteTask(task.id)}
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </ActionTooltip>
                  )}
                </div>
              </div>

              {task.status === 'running' && (
                <div className="flex flex-col gap-1">
                  <Progress value={Math.max(2, Math.min(100, task.progressPct ?? 0))} />
                  <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                    <span>{STAGE_LABELS[task.stage]}</span>
                    <span>{Math.round(task.progressPct ?? 0)}%</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
