import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  CheckCircle2,
  Clock,
  FlaskConical,
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn } from 'cn';
import type { BatchTask, EngineSettings, PodcastEpisode, TaskPriority } from '../types';
import { BUILTIN_PROMPT_PRESETS, formatTimestamp } from '../utils/podcastPipeline';
import {
  PRIORITY_LABELS,
  parseBatchInput,
  sortTasksForDisplay,
  summarizeQueueCounts,
} from '../utils/batchQueue';
import { CommutePlayer } from './CommutePlayer';

type QueueFilter = 'all' | 'active' | 'completed' | 'failed';

interface BatchQueueViewProps {
  tasks: BatchTask[];
  episodes: PodcastEpisode[];
  queueEnabled: boolean;
  engineSettings: EngineSettings;
  onAddBatchTasks: (
    items: Array<{ url: string; videoId: string; title?: string; isDemoTask?: boolean }>,
    options: { priority: TaskPriority; presetId: string; customNote: string; autoStart: boolean }
  ) => void;
  onToggleQueueEnabled: () => void;
  onCancelRunningTask: () => void;
  onChangePriority: (taskId: string, priority: TaskPriority) => void;
  onPromoteToTop: (taskId: string) => void;
  onReorderTask: (taskId: string, direction: 'up' | 'down') => void;
  onRestartTask: (taskId: string) => void;
  onRestartAllFailed: () => void;
  onAttachAudioAndRetry: (taskId: string, file: File) => void;
  onDeleteTask: (taskId: string) => void;
  onClearCompletedHistory: () => void;
}

const STAGE_LABELS: Record<BatchTask['stage'], string> = {
  idle: '等待调度',
  extracting: '提取字幕',
  transcribing: '音轨转写',
  rewriting: 'AI 车载改写',
  synthesizing: '合成并封装 MP3',
  done: '已完成',
};

export function BatchQueueView({
  tasks,
  episodes,
  queueEnabled,
  engineSettings,
  onAddBatchTasks,
  onToggleQueueEnabled,
  onCancelRunningTask,
  onChangePriority,
  onPromoteToTop,
  onReorderTask,
  onRestartTask,
  onRestartAllFailed,
  onAttachAudioAndRetry,
  onDeleteTask,
  onClearCompletedHistory,
}: BatchQueueViewProps) {
  const [pasteInput, setPasteInput] = useState('');
  const [defaultPriority, setDefaultPriority] = useState<TaskPriority>('normal');
  const [defaultPresetId, setDefaultPresetId] = useState<string>(BUILTIN_PROMPT_PRESETS[0].id);
  const [customNote, setCustomNote] = useState('');
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [expandedEpisodeTaskId, setExpandedEpisodeTaskId] = useState<string | null>(null);
  const [inputFeedback, setInputFeedback] = useState<string | null>(null);

  const existingActiveIds = useMemo(
    () =>
      new Set(
        tasks.filter((t) => t.status === 'queued' || t.status === 'running').map((t) => t.videoId)
      ),
    [tasks]
  );

  const parsedPreview = useMemo(
    () => parseBatchInput(pasteInput, existingActiveIds),
    [pasteInput, existingActiveIds]
  );

  const counts = useMemo(() => summarizeQueueCounts(tasks), [tasks]);
  const sortedTasks = useMemo(() => sortTasksForDisplay(tasks), [tasks]);

  const filteredTasks = useMemo(() => {
    if (filter === 'active') {
      return sortedTasks.filter((t) => t.status === 'running' || t.status === 'queued');
    }
    if (filter === 'completed') {
      return sortedTasks.filter((t) => t.status === 'completed');
    }
    if (filter === 'failed') {
      return sortedTasks.filter((t) => t.status === 'failed');
    }
    return sortedTasks;
  }, [sortedTasks, filter]);

  const episodeMap = useMemo(() => new Map(episodes.map((ep) => [ep.id, ep])), [episodes]);

  const selectedPreset =
    BUILTIN_PROMPT_PRESETS.find((p) => p.id === defaultPresetId) ?? BUILTIN_PROMPT_PRESETS[0];

  const handleEnqueue = (autoStart: boolean) => {
    if (parsedPreview.validItems.length === 0) {
      setInputFeedback(
        parsedPreview.duplicateCount > 0
          ? '粘贴的链接均已在待执行队列中，无需重复添加。'
          : '未识别到有效的 YouTube 链接，请每行粘贴一个 youtube.com 或 youtu.be 地址。'
      );
      return;
    }

    onAddBatchTasks(parsedPreview.validItems, {
      priority: defaultPriority,
      presetId: defaultPresetId,
      customNote,
      autoStart,
    });
    setPasteInput('');
    setInputFeedback(
      `已加入 ${parsedPreview.validItems.length} 条任务${autoStart ? '，后台队列已按优先级开始顺序执行。' : '，待点击「启动队列」后执行。'}`
    );
  };

  const handleAddDemoBatch = () => {
    onAddBatchTasks(
      [
        {
          url: 'https://www.youtube.com/watch?v=FpC35eggY6Y',
          videoId: `demo-${Date.now().toString().slice(-4)}a`,
          title: '端侧语音模型实战圆桌：Qwen3-ASR 与零样本播客克隆（示例）',
          isDemoTask: true,
        },
        {
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          videoId: `demo-${Date.now().toString().slice(-4)}b`,
          title: '外部 YouTube 链接字幕直取测试（普通优先级）',
          isDemoTask: false,
        },
      ],
      {
        priority: defaultPriority,
        presetId: defaultPresetId,
        customNote,
        autoStart: false,
      }
    );
    setInputFeedback('已添加 2 条示例任务，可调整优先级顺序后点击「启动后台队列」。');
  };

  const formatTime = (ts?: number) => {
    if (!ts) return '—';
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">批量任务队列</h1>
          <p className="text-sm text-muted-foreground">
            批量粘贴 YouTube 链接，由后端持久化队列顺序执行，关闭或刷新浏览器不中断。
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {counts.running > 0 && (
            <Button type="button" variant="destructive" size="sm" onClick={onCancelRunningTask}>
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              终止当前任务
            </Button>
          )}
          <Button
            type="button"
            variant={queueEnabled ? 'secondary' : 'default'}
            size="sm"
            onClick={onToggleQueueEnabled}
          >
            {queueEnabled ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                暂停调度
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                启动后台队列
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Summary Metrics */}
      <Card aria-label="队列状态统计" className="py-0">
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border">
          <div className="p-4">
            <div className="text-xs text-muted-foreground">进行中</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-2xl font-semibold font-mono tabular-nums',
                  counts.running > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
                )}
              >
                {counts.running}
              </span>
              <span className="text-xs text-muted-foreground">
                {queueEnabled ? '运行中' : '已暂停'}
              </span>
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-muted-foreground">排队中</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-2xl font-semibold font-mono tabular-nums',
                  counts.queued > 0 ? 'text-foreground' : 'text-muted-foreground'
                )}
              >
                {counts.queued}
              </span>
              <span className="text-xs text-muted-foreground">按优先级调度</span>
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-muted-foreground">已完成</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-2xl font-semibold font-mono tabular-nums',
                  counts.completed > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-muted-foreground'
                )}
              >
                {counts.completed}
              </span>
              <span className="text-xs text-muted-foreground">已存入音频库</span>
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-muted-foreground">失败（可重启）</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={cn(
                  'text-2xl font-semibold font-mono tabular-nums',
                  counts.failed > 0 ? 'text-destructive' : 'text-muted-foreground'
                )}
              >
                {counts.failed}
              </span>
              <span className="text-xs text-muted-foreground">支持单条重试</span>
            </div>
          </div>
        </div>
      </Card>

      {/* Batch Importer */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="space-y-0.5">
            <CardTitle className="text-sm">批量添加 YouTube 链接</CardTitle>
            <CardDescription className="text-xs">
              每行一条链接，自动提取并去重 · 当前 TTS：
              {engineSettings.ttsEngine === 'mimo'
                ? '小米 MiMo-V2.5'
                : engineSettings.ttsEngine === 'local'
                  ? `本地 ${engineSettings.ttsLocalModel}`
                  : 'Gemini TTS'}
            </CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleAddDemoBatch}>
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            加入示例任务
          </Button>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          <Textarea
            value={pasteInput}
            onChange={(e) => {
              setPasteInput(e.target.value);
              if (inputFeedback) setInputFeedback(null);
            }}
            rows={4}
            aria-label="批量粘贴多条 YouTube 视频链接"
            placeholder={
              '一次粘贴多条 YouTube 链接，每行一条：\nhttps://www.youtube.com/watch?v=...\nhttps://youtu.be/...'
            }
            className="h-28 max-h-40 overflow-y-auto field-sizing-fixed font-mono text-xs"
          />

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4 space-y-1.5">
              <Label htmlFor="batch-preset-select" className="text-xs">
                改写风格预设
              </Label>
              <Select value={defaultPresetId} onValueChange={(v) => v && setDefaultPresetId(v)}>
                <SelectTrigger id="batch-preset-select" className="w-full h-9 text-xs">
                  <SelectValue>
                    {selectedPreset.name}（{selectedPreset.targetDurationLabel}）
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {BUILTIN_PROMPT_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}（{p.targetDurationLabel}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <Label htmlFor="batch-priority-select" className="text-xs">
                初始优先级
              </Label>
              <Select
                value={defaultPriority}
                onValueChange={(v) => v && setDefaultPriority(v as TaskPriority)}
              >
                <SelectTrigger id="batch-priority-select" className="w-full h-9 text-xs">
                  <SelectValue>{PRIORITY_LABELS[defaultPriority]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="high">高优先级</SelectItem>
                  <SelectItem value="normal">普通优先级</SelectItem>
                  <SelectItem value="low">低优先级</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-5 space-y-1.5">
              <Label htmlFor="batch-custom-note" className="text-xs">
                附加提示词（可选）
              </Label>
              <Input
                id="batch-custom-note"
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="例如：控制在 6 分钟内，重点保留核心结论"
                className="h-9 text-xs"
              />
            </div>
          </div>
        </CardContent>

        <CardFooter className="flex-wrap justify-between gap-3">
          <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
            {pasteInput.trim() ? (
              <>
                <span className="font-mono tabular-nums text-foreground font-medium">
                  有效链接 {parsedPreview.validItems.length} 条
                </span>
                {parsedPreview.duplicateCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      去重 {parsedPreview.duplicateCount} 条
                    </span>
                  </>
                )}
                {parsedPreview.invalidLines.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      忽略无效 {parsedPreview.invalidLines.length} 行
                    </span>
                  </>
                )}
              </>
            ) : (
              <span>{inputFeedback || '支持一次粘贴多条链接加入后台队列'}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={parsedPreview.validItems.length === 0}
              onClick={() => handleEnqueue(false)}
            >
              仅加入队列
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={parsedPreview.validItems.length === 0}
              onClick={() => handleEnqueue(true)}
            >
              加入并开始执行
            </Button>
          </div>
        </CardFooter>
      </Card>

      {/* Queue List */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
          <Tabs value={filter} onValueChange={(v) => setFilter(v as QueueFilter)}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="text-xs px-2.5 font-mono tabular-nums">
                全部 ({counts.total})
              </TabsTrigger>
              <TabsTrigger value="active" className="text-xs px-2.5 font-mono tabular-nums">
                进行/排队 ({counts.running + counts.queued})
              </TabsTrigger>
              <TabsTrigger value="completed" className="text-xs px-2.5 font-mono tabular-nums">
                已完成 ({counts.completed})
              </TabsTrigger>
              <TabsTrigger value="failed" className="text-xs px-2.5 font-mono tabular-nums">
                失败 ({counts.failed})
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex items-center gap-2">
            {counts.failed > 0 && (
              <Button type="button" variant="outline" size="xs" onClick={onRestartAllFailed}>
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                重启全部失败 ({counts.failed})
              </Button>
            )}
            {counts.completed > 0 && (
              <Button type="button" variant="ghost" size="xs" onClick={onClearCompletedHistory}>
                清理已完成
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredTasks.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <p className="text-sm font-medium">
                {tasks.length === 0 ? '任务队列还是空的' : '当前筛选条件下没有任务'}
              </p>
              <p className="text-xs text-muted-foreground">
                {tasks.length === 0
                  ? '在上方粘贴 YouTube 链接，或点击「加入示例任务」体验后台调度。'
                  : '切换到「全部」查看所有任务记录。'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {filteredTasks.map((task) => {
                const linkedEpisode = task.episodeId ? episodeMap.get(task.episodeId) : undefined;
                const isExpanded = expandedEpisodeTaskId === task.id;
                const presetName =
                  BUILTIN_PROMPT_PRESETS.find((p) => p.id === task.presetId)?.name || '默认预设';

                return (
                  <div
                    key={task.id}
                    className={cn(
                      'px-4 py-3.5 space-y-2.5',
                      task.status === 'running' && 'bg-muted/30'
                    )}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {task.status === 'running' && (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              进行中 · {STAGE_LABELS[task.stage]}
                            </span>
                          )}
                          {task.status === 'queued' && (
                            <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              排队中
                            </span>
                          )}
                          {task.status === 'completed' && (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              已完成
                            </span>
                          )}
                          {task.status === 'failed' && (
                            <span className="inline-flex items-center gap-1 font-medium text-destructive">
                              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              执行失败
                            </span>
                          )}

                          <span className="text-muted-foreground/50" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-muted-foreground">
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                          <span className="text-muted-foreground/50" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-muted-foreground">{presetName}</span>
                          {task.attempts > 0 && (
                            <>
                              <span className="text-muted-foreground/50" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono tabular-nums text-muted-foreground">
                                第 {task.attempts} 次
                              </span>
                            </>
                          )}
                        </div>

                        <div className="text-sm font-medium truncate">{task.title}</div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="font-mono truncate max-w-[260px] sm:max-w-md">
                            {task.url}
                          </span>
                          {task.durationSec ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatTimestamp(task.durationSec)}
                              </span>
                            </>
                          ) : null}
                          {task.completedAt ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatTime(task.completedAt)}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {task.status === 'queued' && (
                          <>
                            <Select
                              value={task.priority}
                              onValueChange={(val) =>
                                val && onChangePriority(task.id, val as TaskPriority)
                              }
                            >
                              <SelectTrigger
                                aria-label={`调整任务「${task.title}」的优先级`}
                                size="sm"
                                className="w-[96px] text-xs"
                              >
                                <SelectValue>{PRIORITY_LABELS[task.priority]}</SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="high">高优先级</SelectItem>
                                <SelectItem value="normal">普通优先级</SelectItem>
                                <SelectItem value="low">低优先级</SelectItem>
                              </SelectContent>
                            </Select>

                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => onPromoteToTop(task.id)}
                              aria-label={`置顶任务「${task.title}」`}
                            >
                              <ArrowUpToLine className="h-3.5 w-3.5" aria-hidden="true" />
                              置顶
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              onClick={() => onReorderTask(task.id, 'up')}
                              aria-label={`上移任务「${task.title}」`}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              onClick={() => onReorderTask(task.id, 'down')}
                              aria-label={`下移任务「${task.title}」`}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}

                        {task.status === 'failed' && (
                          <>
                            <label className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted cursor-pointer transition-colors whitespace-nowrap">
                              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                              传音轨重试
                              <input
                                type="file"
                                accept="audio/*,video/mp4,video/webm"
                                className="sr-only"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) onAttachAudioAndRetry(task.id, file);
                                  e.target.value = '';
                                }}
                              />
                            </label>

                            <Button type="button" size="sm" onClick={() => onRestartTask(task.id)}>
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              重启任务
                            </Button>
                          </>
                        )}

                        {task.status === 'completed' && (
                          <>
                            {linkedEpisode && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() =>
                                  setExpandedEpisodeTaskId(isExpanded ? null : task.id)
                                }
                              >
                                <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                                {isExpanded ? '收起播放器' : '试听 / 下载'}
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => onRestartTask(task.id)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              重跑
                            </Button>
                          </>
                        )}

                        {task.status !== 'running' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => onDeleteTask(task.id)}
                            aria-label={`删除任务「${task.title}」`}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {task.status === 'running' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">{task.stageMessage}</span>
                          <span className="font-mono tabular-nums">{task.progressPct}%</span>
                        </div>
                        <Progress value={task.progressPct} />
                      </div>
                    )}

                    {task.status === 'failed' && task.errorMessage && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" aria-hidden="true" />
                        <AlertDescription className="text-xs">
                          失败原因：{task.errorMessage}
                        </AlertDescription>
                      </Alert>
                    )}

                    {task.status === 'completed' && isExpanded && linkedEpisode && (
                      <div className="pt-1">
                        <CommutePlayer episode={linkedEpisode} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
