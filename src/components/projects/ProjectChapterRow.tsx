import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Headphones,
  Loader2,
  Maximize2,
  RotateCcw,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from 'cn';
import type { PodcastEpisode, ProjectChapter } from '../../types';
import { CHAPTER_MODE_SHORT, CHAPTER_STATUS_META, formatChapterTimeRange } from './projectHelpers';

interface ProjectChapterRowProps {
  chapter: ProjectChapter;
  selected: boolean;
  linkedEpisode?: PodcastEpisode;
  onToggleSelect: (chapterId: string, nextChecked: boolean) => void;
  onPlayEpisode?: (ep: PodcastEpisode) => void;
  onOpenImmersive?: (ep: PodcastEpisode) => void;
}

export function ProjectChapterRow({
  chapter,
  selected,
  linkedEpisode,
  onToggleSelect,
  onPlayEpisode,
  onOpenImmersive,
}: ProjectChapterRowProps) {
  const isBusy = chapter.status === 'queued' || chapter.status === 'running';
  const isCompleted = chapter.status === 'completed';
  const isFailed = chapter.status === 'failed';
  const statusMeta = CHAPTER_STATUS_META[chapter.status] ?? CHAPTER_STATUS_META.pending;
  const modeLabel =
    chapter.suggestedMode && CHAPTER_MODE_SHORT[chapter.suggestedMode]
      ? CHAPTER_MODE_SHORT[chapter.suggestedMode]
      : null;
  const timeRangeLabel = formatChapterTimeRange(
    chapter.timeRange,
    chapter.startSec,
    chapter.endSec
  );
  const aiEstMinutes = chapter.recommendedMinutes ?? chapter.estimatedMinutes;
  const checkboxId = `chapter-check-${chapter.id}`;

  return (
    <div
      className={cn(
        'p-4 sm:px-5 flex flex-col gap-3 transition-colors',
        selected && 'bg-primary/[0.04]',
        isBusy && 'bg-muted/25'
      )}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="pt-0.5 shrink-0">
          <Checkbox
            id={checkboxId}
            checked={selected}
            disabled={isBusy}
            aria-label={`选择第 ${chapter.chapterIndex} 章：${chapter.title}`}
            onCheckedChange={(checked) => onToggleSelect(chapter.id, Boolean(checked))}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="text-xs font-medium text-muted-foreground tabular-nums shrink-0">
              第 {chapter.chapterIndex} 章
            </span>
            <span className="text-xs text-muted-foreground tabular-nums shrink-0">
              {timeRangeLabel}
            </span>
            {typeof aiEstMinutes === 'number' && aiEstMinutes > 0 && (
              <Badge
                variant="outline"
                title={
                  chapter.densityReason || `AI 依内容密度建议约 ${Math.round(aiEstMinutes)} 分钟`
                }
                className="min-w-0 shrink font-normal tabular-nums text-muted-foreground"
              >
                <span className="truncate">预计约 {Math.round(aiEstMinutes)} 分钟</span>
              </Badge>
            )}
            {modeLabel && (
              <Badge variant="secondary" className="min-w-0 shrink font-normal">
                <span className="truncate">{modeLabel}</span>
              </Badge>
            )}
            <Badge variant="outline" className={cn('min-w-0 shrink gap-1', statusMeta.badgeClass)}>
              {chapter.status === 'completed' && (
                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              {chapter.status === 'running' && (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              )}
              {chapter.status === 'queued' && (
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              {chapter.status === 'failed' && (
                <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{statusMeta.label}</span>
            </Badge>
          </div>

          <label
            htmlFor={checkboxId}
            className={cn(
              'text-sm font-semibold leading-snug text-foreground break-words',
              !isBusy && 'cursor-pointer'
            )}
          >
            {chapter.title}
          </label>

          {chapter.summary && (
            <p className="text-xs leading-relaxed text-muted-foreground">{chapter.summary}</p>
          )}

          {chapter.densityReason && (
            <p className="text-xs leading-relaxed text-muted-foreground/80">
              时长依据：{chapter.densityReason}
            </p>
          )}

          {chapter.outline.length > 0 && (
            <ul className="flex flex-col gap-1 pl-4 list-disc text-xs text-muted-foreground">
              {chapter.outline.slice(0, 4).map((item, idx) => (
                <li key={`${chapter.id}-o-${idx}`} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          )}

          {isFailed && chapter.errorMessage && (
            <div className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive flex items-start gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words">{chapter.errorMessage}</span>
            </div>
          )}
        </div>

        {(isCompleted || isFailed) && (
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            {isCompleted && linkedEpisode && onPlayEpisode && (
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => onPlayEpisode(linkedEpisode)}
              >
                <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                试听
              </Button>
            )}
            {isCompleted && linkedEpisode && onOpenImmersive && (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`沉浸播放「${chapter.title}」`}
                title="沉浸播放"
                onClick={() => onOpenImmersive(linkedEpisode)}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            {isCompleted && (
              <Button
                type="button"
                size="sm"
                variant={selected ? 'secondary' : 'outline'}
                onClick={() => onToggleSelect(chapter.id, !selected)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {selected ? '已选重做' : '重新生成'}
              </Button>
            )}
            {isFailed && (
              <Button
                type="button"
                size="sm"
                variant={selected ? 'secondary' : 'outline'}
                onClick={() => onToggleSelect(chapter.id, !selected)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {selected ? '已选重试' : '勾选重试'}
              </Button>
            )}
          </div>
        )}
      </div>

      {(isCompleted || isFailed) && (
        <div className="flex sm:hidden flex-wrap items-center gap-2 pl-7">
          {isCompleted && linkedEpisode && onPlayEpisode && (
            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={() => onPlayEpisode(linkedEpisode)}
            >
              <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              试听
            </Button>
          )}
          {isCompleted && linkedEpisode && onOpenImmersive && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenImmersive(linkedEpisode)}
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              沉浸播放
            </Button>
          )}
          {isCompleted && (
            <Button
              type="button"
              size="sm"
              variant={selected ? 'secondary' : 'outline'}
              onClick={() => onToggleSelect(chapter.id, !selected)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {selected ? '已选重做' : '重新生成'}
            </Button>
          )}
          {isFailed && (
            <Button
              type="button"
              size="sm"
              variant={selected ? 'secondary' : 'outline'}
              onClick={() => onToggleSelect(chapter.id, !selected)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {selected ? '已选重试' : '勾选重试'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
