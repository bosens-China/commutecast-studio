import { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import type { SourceProjectDetail } from '../../types';
import {
  formatCharCountCompact,
  formatDurationCompact,
  resolveProjectStatusDisplay,
} from './projectHelpers';

interface ProjectHeaderSectionProps {
  project: SourceProjectDetail;
  replanning: boolean;
  canPlan: boolean;
  onBack: () => void;
  onReplan: () => void;
  onRequestDelete: () => void;
}

export function ProjectHeaderSection({
  project,
  replanning,
  canPlan,
  onBack,
  onReplan,
  onRequestDelete,
}: ProjectHeaderSectionProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const statusDisplay = resolveProjectStatusDisplay(project);
  const totalChapters = project.chapterCount || project.chapters.length;
  const completedCount = project.completedChapterCount;
  const pct = totalChapters > 0 ? Math.round((completedCount / totalChapters) * 100) : 0;
  const metaSummary = [
    project.author?.trim(),
    formatDurationCompact(project.durationSec),
    formatCharCountCompact(project.charCount),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          返回章节本
        </Button>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={replanning || !canPlan}
            onClick={onReplan}
            className="whitespace-nowrap"
          >
            {replanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {totalChapters > 0 ? '重新规划目录' : '规划章节目录'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="更多项目操作"
                  title="更多项目操作"
                />
              }
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-36">
              <DropdownMenuItem variant="destructive" onClick={onRequestDelete}>
                <Trash2 aria-hidden="true" />
                删除项目
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="rounded-xl bg-muted/35 p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-start gap-4 min-w-0">
          <div className="relative w-full aspect-video max-h-44 sm:h-24 sm:w-44 sm:aspect-auto sm:max-h-none shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-slate-800 via-zinc-900 to-indigo-950 text-zinc-200">
            {project.coverUrl && !coverFailed ? (
              <img
                src={project.coverUrl}
                alt=""
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <BookOpen className="h-6 w-6 opacity-80" aria-hidden="true" />
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Badge variant="outline" className={`min-w-0 shrink ${statusDisplay.badgeClass}`}>
                <span className="truncate">{statusDisplay.label}</span>
              </Badge>
              {project.sourceUrl && (
                <a
                  href={project.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <span>原视频链接</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>

            <h1 className="text-lg sm:text-xl font-semibold tracking-tight leading-snug text-foreground break-words text-balance">
              {project.title}
            </h1>

            {project.originalTitle && project.originalTitle !== project.title && (
              <p className="text-xs text-muted-foreground line-clamp-2">{project.originalTitle}</p>
            )}

            <p className="text-xs text-muted-foreground tabular-nums truncate">{metaSummary}</p>
          </div>
        </div>

        {totalChapters > 0 && (
          <div className="flex flex-col gap-1.5">
            <Progress value={pct} />
            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
              <span>已生成进度</span>
              <span className="font-medium text-foreground">
                {completedCount} / {totalChapters} 章（{pct}%）
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
