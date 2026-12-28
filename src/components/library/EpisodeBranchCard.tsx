import { useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FolderOpen,
  ListPlus,
  Maximize2,
  MoreHorizontal,
  Pause,
  Pencil,
  PenLine,
  Play,
  Share2,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from 'cn';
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
import type { PodcastEpisode } from '../../types';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatFileSize } from '../../utils/podcastPipeline';
import { EpisodeBranchCardCover } from './EpisodeBranchCardCover';
import { formatShortEpisodeDate, isSafeHttpUrl, openSafeExternalUrl } from './libraryGrouping';

interface EpisodeBranchCardProps {
  branches: PodcastEpisode[];
  playingEpisodeId: string | null;
  isPlaying: boolean;
  selectionMode?: boolean;
  selectedCount?: number;
  onToggleSelect?: () => void;
  onPlay: (ep: PodcastEpisode) => void;
  onTogglePlay: () => void;
  onOpenImmersive: (ep: PodcastEpisode) => void;
  onOpenProject?: (projectId: string) => void;
  onAddToQueue?: (ep: PodcastEpisode) => void;
  onShare: (ep: PodcastEpisode) => void;
  onEditBranch: (ep: PodcastEpisode) => void;
  onRequestRename: (ep: PodcastEpisode) => void;
  onReveal: (ep: PodcastEpisode) => void;
  onDownload: (ep: PodcastEpisode) => void;
  onDeleteEpisode: (ep: PodcastEpisode, isMultiBranch: boolean) => void;
  onDeleteAllBranches: (branches: PodcastEpisode[]) => void;
}

export function EpisodeBranchCard({
  branches,
  playingEpisodeId,
  isPlaying,
  selectionMode = false,
  selectedCount = 0,
  onToggleSelect,
  onPlay,
  onTogglePlay,
  onOpenImmersive,
  onOpenProject,
  onAddToQueue,
  onShare,
  onEditBranch,
  onRequestRename,
  onReveal,
  onDownload,
  onDeleteEpisode,
  onDeleteAllBranches,
}: EpisodeBranchCardProps) {
  const [branchIdx, setBranchIdx] = useState(0);
  const [failedCoverIds, setFailedCoverIds] = useState<Record<string, boolean>>({});

  const safeIdx = Math.min(branchIdx, Math.max(0, branches.length - 1));
  const current = branches[safeIdx];
  if (!current) return null;

  const coverSrc = getEpisodeCoverSrc(current);
  const showCover = Boolean(coverSrc && !failedCoverIds[current.id]);
  const isCurrentActive = playingEpisodeId === current.id;
  const isCurrentPlaying = isCurrentActive && isPlaying;
  const hasMultipleBranches = branches.length > 1;
  const hasSourceUrl = isSafeHttpUrl(current.sourceUrl);
  const allSelected = selectedCount > 0 && selectedCount >= branches.length;
  const partiallySelected = selectedCount > 0 && selectedCount < branches.length;
  const PlayStateIcon = isCurrentPlaying ? Pause : Play;
  const playLabel = isCurrentPlaying ? '暂停' : '播放';

  const handleStep = (delta: number) => {
    setBranchIdx((safeIdx + delta + branches.length) % branches.length);
  };

  const handlePlayToggle = () => {
    if (isCurrentActive) onTogglePlay();
    else onPlay(current);
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        title="右键卡片可快速重命名、打开文件夹或删除"
      >
        <Card
          onClick={selectionMode ? onToggleSelect : undefined}
          className={cn(
            'h-full overflow-hidden py-0 gap-0 flex flex-col transition-colors hover:border-foreground/25',
            selectionMode && 'cursor-pointer select-none',
            selectionMode &&
              (allSelected || partiallySelected) &&
              'ring-2 ring-primary border-primary/50'
          )}
        >
          <div className="relative">
            {selectionMode && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-2.5 left-2.5 z-20 rounded-md bg-background/90 backdrop-blur-xs p-1 shadow-sm border border-border/70"
              >
                <Checkbox
                  checked={allSelected}
                  indeterminate={partiallySelected}
                  aria-label={`选择「${current.title}」`}
                  onCheckedChange={() => onToggleSelect?.()}
                />
              </div>
            )}
            <EpisodeBranchCardCover
              episode={current}
              coverSrc={coverSrc}
              showCover={showCover}
              safeIdx={safeIdx}
              branchCount={selectionMode ? 1 : branches.length}
              isCurrentActive={isCurrentActive}
              isCurrentPlaying={isCurrentPlaying}
              onCoverError={() => setFailedCoverIds((prev) => ({ ...prev, [current.id]: true }))}
              onStepBranch={handleStep}
            />
          </div>

          {/* Metadata Body */}
          <div className="p-4 flex-1 flex flex-col gap-1.5 min-w-0">
            <h2 className="text-sm font-semibold leading-snug text-foreground line-clamp-2">
              {current.title}
            </h2>
            {current.originalTitle && current.originalTitle !== current.title && (
              <p
                className="text-xs text-muted-foreground line-clamp-1"
                title={current.originalTitle}
              >
                {current.originalTitle}
              </p>
            )}
            <div className="mt-auto pt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <span className="truncate max-w-[140px]">{current.sourceAuthor || '自定义来源'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatFileSize(current.byteSize)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatShortEpisodeDate(current.createdAt)}</span>
            </div>
            {current.projectId && onOpenProject && (
              <button
                type="button"
                tabIndex={selectionMode ? -1 : undefined}
                onClick={selectionMode ? undefined : () => onOpenProject(current.projectId!)}
                className={cn(
                  'self-start inline-flex items-center gap-1 pt-0.5 text-xs text-muted-foreground hover:text-foreground transition-colors',
                  selectionMode && 'pointer-events-none opacity-60'
                )}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>查看所属章节本</span>
              </button>
            )}
          </div>

          {/* Single Non-Wrapping Action Footer */}
          <div
            className={cn(
              'px-2.5 py-2.5 border-t border-border/70 bg-muted/20 flex flex-nowrap items-center justify-between gap-2',
              selectionMode && 'pointer-events-none opacity-50'
            )}
          >
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant={isCurrentActive ? 'default' : 'secondary'}
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={handlePlayToggle}
              >
                <PlayStateIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {playLabel}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                title="编辑 / 新建分支"
                onClick={() => onEditBranch(current)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                编辑
              </Button>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onDownload(current)}
                aria-label={`下载 MP3「${current.title}」`}
                title="下载 MP3 到设备"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onOpenImmersive(current)}
                aria-label={`沉浸播放「${current.title}」`}
                title="沉浸播放"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`更多操作「${current.title}」`}
                      title="更多操作"
                    />
                  }
                >
                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="w-auto min-w-44">
                  {onAddToQueue && (
                    <DropdownMenuItem onClick={() => onAddToQueue(current)}>
                      <ListPlus aria-hidden="true" />
                      加入待播
                    </DropdownMenuItem>
                  )}
                  {current.projectId && onOpenProject && (
                    <DropdownMenuItem onClick={() => onOpenProject(current.projectId!)}>
                      <BookOpen aria-hidden="true" />
                      查看所属章节本
                    </DropdownMenuItem>
                  )}
                  {hasSourceUrl && (
                    <DropdownMenuItem onClick={() => openSafeExternalUrl(current.sourceUrl)}>
                      <ExternalLink aria-hidden="true" />
                      打开原网页
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => onShare(current)}>
                    <Share2 aria-hidden="true" />
                    分享播放链接
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onRequestRename(current)}>
                    <PenLine aria-hidden="true" />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onReveal(current)}>
                    <FolderOpen aria-hidden="true" />
                    在文件夹中打开
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onDownload(current)}>
                    <Download aria-hidden="true" />
                    下载 MP3
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {hasMultipleBranches ? (
                    <>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => onDeleteEpisode(current, true)}
                      >
                        <Trash2 aria-hidden="true" />
                        删除当前分支
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => onDeleteAllBranches(branches)}
                      >
                        <Trash2 aria-hidden="true" />
                        删除整组音频（共 {branches.length} 个分支）
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => onDeleteEpisode(current, false)}
                    >
                      <Trash2 aria-hidden="true" />
                      删除音频
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </Card>
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-44">
        <ContextMenuItem onClick={handlePlayToggle}>
          <PlayStateIcon aria-hidden="true" />
          {playLabel}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onOpenImmersive(current)}>
          <Maximize2 aria-hidden="true" />
          进入沉浸模式
        </ContextMenuItem>
        {onAddToQueue && (
          <ContextMenuItem onClick={() => onAddToQueue(current)}>
            <ListPlus aria-hidden="true" />
            加入待播
          </ContextMenuItem>
        )}
        <ContextMenuItem onClick={() => onShare(current)}>
          <Share2 aria-hidden="true" />
          分享播放链接
        </ContextMenuItem>
        {current.projectId && onOpenProject && (
          <ContextMenuItem onClick={() => onOpenProject(current.projectId!)}>
            <BookOpen aria-hidden="true" />
            查看所属章节本
          </ContextMenuItem>
        )}
        {hasSourceUrl && (
          <ContextMenuItem onClick={() => openSafeExternalUrl(current.sourceUrl)}>
            <ExternalLink aria-hidden="true" />
            打开原网页
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onRequestRename(current)}>
          <PenLine aria-hidden="true" />
          重命名
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onEditBranch(current)}>
          <Pencil aria-hidden="true" />
          编辑 / 新建分支
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onReveal(current)}>
          <FolderOpen aria-hidden="true" />
          在文件夹中打开
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onDownload(current)}>
          <Download aria-hidden="true" />
          下载 MP3
        </ContextMenuItem>
        <ContextMenuSeparator />
        {hasMultipleBranches ? (
          <>
            <ContextMenuItem variant="destructive" onClick={() => onDeleteEpisode(current, true)}>
              <Trash2 aria-hidden="true" />
              删除当前分支
            </ContextMenuItem>
            <ContextMenuItem variant="destructive" onClick={() => onDeleteAllBranches(branches)}>
              <Trash2 aria-hidden="true" />
              删除整组音频（共 {branches.length} 个分支）
            </ContextMenuItem>
          </>
        ) : (
          <ContextMenuItem variant="destructive" onClick={() => onDeleteEpisode(current, false)}>
            <Trash2 aria-hidden="true" />
            删除音频
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
