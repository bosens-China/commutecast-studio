import { useState } from 'react';
import { BookOpen, Headphones, Layers, MoreHorizontal, Play, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatTimestamp } from '../../utils/podcastPipeline';
import type { SeriesLibraryItem } from './libraryGrouping';

interface SeriesAlbumCardProps {
  series: SeriesLibraryItem;
  isSeriesPlaying: boolean;
  onOpenDrawer: (series: SeriesLibraryItem) => void;
  onPlaySeries: (series: SeriesLibraryItem) => void;
  onOpenProject?: (projectId: string) => void;
  onDeleteSeries: (series: SeriesLibraryItem) => void;
}

export function SeriesAlbumCard({
  series,
  isSeriesPlaying,
  onOpenDrawer,
  onPlaySeries,
  onOpenProject,
  onDeleteSeries,
}: SeriesAlbumCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);

  const coverSrc = series.coverUrl || getEpisodeCoverSrc(series.coverEpisode);
  const showCover = Boolean(coverSrc && !coverFailed);
  const badgeText = series.totalChapterCount
    ? `系列 · 已生成 ${series.generatedChapterCount} / ${series.totalChapterCount} 章`
    : `系列 · ${series.generatedChapterCount} 章`;

  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        title="点击展开章节列表，右键可连播或管理整套系列"
      >
        <div className="h-full flex flex-col">
          {/* Subtle stacked album deck edges */}
          <div
            aria-hidden="true"
            className="mx-4 h-1.5 rounded-t-md border-x border-t border-border/70 bg-muted/70"
          />
          <div
            aria-hidden="true"
            className="mx-2 h-1.5 rounded-t-md border-x border-t border-border/80 bg-muted/45"
          />

          <Card className="flex-1 overflow-hidden py-0 gap-0 flex flex-col transition-colors hover:border-foreground/25">
            <button
              type="button"
              onClick={() => onOpenDrawer(series)}
              aria-label={`展开系列「${series.title}」全部章节`}
              className="relative aspect-video w-full overflow-hidden bg-gradient-to-br from-slate-800 via-zinc-900 to-indigo-950 text-left group/cover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {showCover ? (
                <img
                  src={coverSrc!}
                  alt=""
                  loading="lazy"
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-200/80">
                  <Headphones className="h-8 w-8 opacity-80" aria-hidden="true" />
                </div>
              )}

              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />

              <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 min-w-0">
                <Badge
                  variant="secondary"
                  className="min-w-0 shrink max-w-[85%] bg-black/70 text-white border border-white/15 backdrop-blur-xs gap-1"
                >
                  <Layers className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate tabular-nums">{badgeText}</span>
                </Badge>
              </div>

              <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-xs text-white/95 tabular-nums backdrop-blur-xs">
                  共 {formatTimestamp(series.totalDurationSec)}
                </span>
                {isSeriesPlaying && (
                  <span className="rounded-md bg-primary/90 px-1.5 py-0.5 text-xs font-medium text-primary-foreground">
                    连播中
                  </span>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenDrawer(series)}
              className="p-4 flex-1 flex flex-col gap-1.5 min-w-0 text-left hover:bg-muted/20 transition-colors"
            >
              <h2 className="text-sm font-semibold leading-snug text-foreground line-clamp-2">
                {series.title}
              </h2>
              {series.originalTitle && series.originalTitle !== series.title && (
                <p
                  className="text-xs text-muted-foreground line-clamp-1"
                  title={series.originalTitle}
                >
                  {series.originalTitle}
                </p>
              )}
              <div className="mt-auto pt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                <span className="truncate max-w-[140px]">{series.author}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{series.episodeCount} 期音频</span>
              </div>
            </button>

            <div className="px-2.5 py-2.5 border-t border-border/70 bg-muted/20 flex flex-nowrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => onOpenDrawer(series)}
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  展开章节
                </Button>
                <Button
                  type="button"
                  variant={isSeriesPlaying ? 'default' : 'outline'}
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => onPlaySeries(series)}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  连播
                </Button>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`更多系列操作「${series.title}」`}
                      title="更多操作"
                    />
                  }
                >
                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-auto min-w-48">
                  <DropdownMenuItem onClick={() => onPlaySeries(series)}>
                    <Play aria-hidden="true" />
                    从头连播本系列
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onOpenDrawer(series)}>
                    <Layers aria-hidden="true" />
                    展开全部章节
                  </DropdownMenuItem>
                  {onOpenProject && (
                    <DropdownMenuItem onClick={() => onOpenProject(series.projectId)}>
                      <BookOpen aria-hidden="true" />
                      查看所属章节本
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => onDeleteSeries(series)}>
                    <Trash2 aria-hidden="true" />
                    删除整套系列音频（共 {series.episodeCount} 期）
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </Card>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={() => onPlaySeries(series)}>
          <Play aria-hidden="true" />
          从头连播本系列
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onOpenDrawer(series)}>
          <Layers aria-hidden="true" />
          展开全部章节
        </ContextMenuItem>
        {onOpenProject && (
          <ContextMenuItem onClick={() => onOpenProject(series.projectId)}>
            <BookOpen aria-hidden="true" />
            查看所属章节本
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => onDeleteSeries(series)}>
          <Trash2 aria-hidden="true" />
          删除整套系列音频（共 {series.episodeCount} 期）
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
