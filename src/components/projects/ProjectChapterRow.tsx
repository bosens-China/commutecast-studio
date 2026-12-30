import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
  const [expanded, setExpanded] = useState(false);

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
  const hasDetails = Boolean(
    chapter.summary || chapter.densityReason || chapter.outline.length > 0
  );
  const showExpandButton = hasDetails || isCompleted;

  const metaParts = [
    timeRangeLabel,
    typeof aiEstMinutes === 'number' && aiEstMinutes > 0
      ? `约 ${Math.round(aiEstMinutes)} 分钟`
      : null,
    modeLabel,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className={cn(
        'px-4 sm:px-5 py-3 flex flex-col gap-2 transition-colors',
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

        <div className="flex flex-col gap-1 min-w-0 flex-1">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="text-xs font-medium text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
              第 {chapter.chapterIndex} 章
            </span>
            <label
              htmlFor={checkboxId}
              title={chapter.title}
              className={cn(
                'text-sm font-medium leading-snug text-foreground min-w-0',
                expanded ? 'break-words' : 'truncate',
                !isBusy && 'cursor-pointer'
              )}
            >
              {chapter.title}
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground min-w-0">
            <span className="tabular-nums truncate max-w-full">{metaParts}</span>
            <Badge
              variant="outline"
              className={cn('min-w-0 shrink gap-1 py-0 h-5', statusMeta.badgeClass)}
            >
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

          {!expanded && isFailed && chapter.errorMessage && (
            <p className="text-xs text-destructive line-clamp-1">{chapter.errorMessage}</p>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isCompleted && linkedEpisode && onPlayEpisode && (
            <Button
              type="button"
              size="sm"
              variant="default"
              className="h-8 px-2.5 whitespace-nowrap"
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
              className="hidden sm:inline-flex"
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
              className="hidden sm:inline-flex h-8 whitespace-nowrap"
              onClick={() => onToggleSelect(chapter.id, !selected)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {selected ? '已选重做' : '重做'}
            </Button>
          )}
          {isFailed && (
            <Button
              type="button"
              size="sm"
              variant={selected ? 'secondary' : 'outline'}
              className="h-8 px-2.5 whitespace-nowrap"
              onClick={() => onToggleSelect(chapter.id, !selected)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {selected ? '已选重试' : '重试'}
            </Button>
          )}
          {showExpandButton && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-expanded={expanded}
              aria-label={expanded ? '收起章节详情' : '展开章节详情'}
              title={expanded ? '收起章节详情' : '展开章节详情'}
              className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="pl-7 flex flex-col gap-2 pt-1 border-t border-border/50 text-xs text-muted-foreground">
          {chapter.summary && <p className="leading-relaxed">{chapter.summary}</p>}

          {chapter.outline.length > 0 && (
            <ul className="flex flex-col gap-1 pl-4 list-disc">
              {chapter.outline.slice(0, 6).map((item, idx) => (
                <li key={`${chapter.id}-o-${idx}`} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          )}

          {chapter.densityReason && (
            <p className="leading-relaxed text-muted-foreground/80">
              时长依据：{chapter.densityReason}
            </p>
          )}

          {isFailed && chapter.errorMessage && (
            <div className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive flex items-start gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words">{chapter.errorMessage}</span>
            </div>
          )}

          {isCompleted && (
            <div className="flex sm:hidden flex-wrap items-center gap-2 pt-1">
              {linkedEpisode && onOpenImmersive && (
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
              <Button
                type="button"
                size="sm"
                variant={selected ? 'secondary' : 'outline'}
                onClick={() => onToggleSelect(chapter.id, !selected)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {selected ? '已选重做' : '重新生成'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
