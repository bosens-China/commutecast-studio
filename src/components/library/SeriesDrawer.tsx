import { useState } from 'react';
import { BookOpen, ExternalLink, Headphones, Pause, Play } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from 'cn';
import type { PodcastEpisode } from '../../types';
import { getEpisodeCoverSrc, type PlayEpisodeOptions } from '../../hooks/useAudioPlayer';
import { formatFileSize, formatTimestamp } from '../../utils/podcastPipeline';
import { BranchVersionStepper, EpisodeActionsDropdown } from './EpisodeBranchControls';
import {
  compactEngineLabel,
  formatBranchLabel,
  formatSeriesChapterTitle,
  isSafeHttpUrl,
  openSafeExternalUrl,
  type SeriesLibraryItem,
} from './libraryGrouping';

interface SeriesDrawerProps {
  series: SeriesLibraryItem | null;
  open: boolean;
  playingEpisodeId: string | null;
  isPlaying: boolean;
  onOpenChange: (open: boolean) => void;
  onPlayEpisode: (ep: PodcastEpisode, options?: PlayEpisodeOptions) => void;
  onTogglePlay: () => void;
  onOpenImmersive: (ep: PodcastEpisode, options?: PlayEpisodeOptions) => void;
  onAddToQueue?: (ep: PodcastEpisode) => void;
  onOpenProject?: (projectId: string) => void;
  onEditBranch: (ep: PodcastEpisode) => void;
  onRequestRename: (ep: PodcastEpisode) => void;
  onShare: (ep: PodcastEpisode) => void;
  onReveal: (ep: PodcastEpisode) => void;
  onDownload: (ep: PodcastEpisode) => void;
  onDeleteEpisode: (ep: PodcastEpisode, siblingCount: number) => void;
  onDeleteGroup: (branches: PodcastEpisode[]) => void;
}

export function SeriesDrawer({
  series,
  open,
  playingEpisodeId,
  isPlaying,
  onOpenChange,
  onPlayEpisode,
  onTogglePlay,
  onOpenImmersive,
  onAddToQueue,
  onOpenProject,
  onEditBranch,
  onRequestRename,
  onShare,
  onReveal,
  onDownload,
  onDeleteEpisode,
  onDeleteGroup,
}: SeriesDrawerProps) {
  const [branchIdxByGroup, setBranchIdxByGroup] = useState<Record<string, number>>({});
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);

  const getCurrentBranch = (groupId: string, branches: PodcastEpisode[]): PodcastEpisode => {
    const rawIdx = branchIdxByGroup[groupId] ?? 0;
    const safeIdx = Math.min(rawIdx, Math.max(0, branches.length - 1));
    return branches[safeIdx] ?? branches[0];
  };

  const buildCurrentSeriesQueue = (): PodcastEpisode[] => {
    if (!series) return [];
    return series.chapters.map((ch) => getCurrentBranch(ch.groupId, ch.branches));
  };

  const coverSrc = series ? series.coverUrl || getEpisodeCoverSrc(series.coverEpisode) : null;
  const showCover = Boolean(coverSrc && failedCoverSrc !== coverSrc);

  return (
    <Sheet open={open && Boolean(series)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg p-0 gap-0 flex flex-col overflow-hidden"
      >
        {series && (
          <>
            <SheetHeader className="border-b border-border p-4 pr-12 flex flex-col gap-3 shrink-0 bg-muted/20">
              <div className="flex items-start gap-3 min-w-0">
                <div className="h-14 w-24 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-slate-800 via-zinc-900 to-indigo-950 text-zinc-200">
                  {showCover ? (
                    <img
                      src={coverSrc!}
                      alt=""
                      onError={() => setFailedCoverSrc(coverSrc)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center">
                      <Headphones className="h-4 w-4 opacity-80" aria-hidden="true" />
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <SheetTitle className="text-sm font-semibold leading-snug line-clamp-2 break-words">
                    {series.title}
                  </SheetTitle>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                    <span className="truncate max-w-[140px]">{series.author}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {series.totalChapterCount
                        ? `已生成 ${series.generatedChapterCount} / ${series.totalChapterCount} 章`
                        : `${series.generatedChapterCount} 章`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      共 {formatTimestamp(series.totalDurationSec)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    const queue = buildCurrentSeriesQueue();
                    if (queue[0]) onPlayEpisode(queue[0], { queue });
                  }}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  从头连播本系列
                </Button>
                {onOpenProject && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenProject(series.projectId);
                    }}
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    去章节本继续生成
                  </Button>
                )}
                {isSafeHttpUrl(series.sourceUrl) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openSafeExternalUrl(series.sourceUrl)}
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    打开原网页
                  </Button>
                )}
              </div>
            </SheetHeader>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border">
              {series.chapters.map((chapter, chIdx) => {
                const rawIdx = branchIdxByGroup[chapter.groupId] ?? 0;
                const safeIdx = Math.min(rawIdx, Math.max(0, chapter.branches.length - 1));
                const current = chapter.branches[safeIdx] ?? chapter.primaryEpisode;
                const isActive = playingEpisodeId === current.id;
                const isCurrentPlaying = isActive && isPlaying;
                const hasMultiBranch = chapter.branches.length > 1;
                const chapterBadge =
                  chapter.chapterIndex !== undefined
                    ? `第 ${chapter.chapterIndex} 章`
                    : `第 ${chIdx + 1} 集`;
                const displayTitle = formatSeriesChapterTitle(current.title, series.title);
                const shortEngine = compactEngineLabel(current.engineLabel);
                const branchLabelText = current.branchLabel
                  ? formatBranchLabel(current.branchLabel)
                  : '';
                const showEngineInMeta =
                  Boolean(shortEngine) &&
                  (!branchLabelText ||
                    (!branchLabelText.toLowerCase().includes(shortEngine.toLowerCase()) &&
                      !shortEngine.toLowerCase().includes(branchLabelText.toLowerCase())));

                const stepBranch = (delta: number) => {
                  const next =
                    (safeIdx + delta + chapter.branches.length) % chapter.branches.length;
                  setBranchIdxByGroup((prev) => ({ ...prev, [chapter.groupId]: next }));
                };

                const handlePlay = () => {
                  if (isActive) {
                    onTogglePlay();
                  } else {
                    onPlayEpisode(current, { queue: buildCurrentSeriesQueue() });
                  }
                };

                return (
                  <div
                    key={chapter.groupId}
                    className={cn(
                      'p-4 flex flex-col gap-2.5 transition-colors',
                      isActive && 'bg-primary/[0.05]'
                    )}
                  >
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <Badge variant="secondary" className="tabular-nums shrink-0">
                            {chapterBadge}
                          </Badge>
                          {branchLabelText && (
                            <Badge variant="outline" className="min-w-0 shrink max-w-[180px]">
                              <span className="truncate">{branchLabelText}</span>
                            </Badge>
                          )}
                        </div>
                        {hasMultiBranch && (
                          <div className="rounded-md border border-border bg-background shrink-0">
                            <BranchVersionStepper
                              currentIndex={safeIdx}
                              totalCount={chapter.branches.length}
                              onStep={stepBranch}
                            />
                          </div>
                        )}
                      </div>
                      <p className="text-sm font-medium leading-snug text-foreground break-words">
                        {displayTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums">
                        <span>{formatTimestamp(current.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(current.byteSize)}</span>
                        {showEngineInMeta && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{shortEngine}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        className="h-8 px-3.5 text-xs"
                        onClick={handlePlay}
                      >
                        {isCurrentPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            暂停
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            播放
                          </>
                        )}
                      </Button>

                      <EpisodeActionsDropdown
                        episode={current}
                        displayTitle={displayTitle}
                        branchCount={chapter.branches.length}
                        deleteAllLabel={`删除本章全部 ${chapter.branches.length} 个分支`}
                        deleteSingleLabel="删除本章音频"
                        side="bottom"
                        onOpenImmersive={() =>
                          onOpenImmersive(current, { queue: buildCurrentSeriesQueue() })
                        }
                        onEditBranch={() => onEditBranch(current)}
                        onAddToQueue={onAddToQueue ? () => onAddToQueue(current) : undefined}
                        onShare={() => onShare(current)}
                        onRequestRename={() => onRequestRename(current)}
                        onReveal={() => onReveal(current)}
                        onDownload={() => onDownload(current)}
                        onDeleteCurrent={() =>
                          onDeleteEpisode(current, hasMultiBranch ? chapter.branches.length - 1 : 0)
                        }
                        onDeleteAll={() => onDeleteGroup(chapter.branches)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
