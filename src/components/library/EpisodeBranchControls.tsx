import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  ListPlus,
  Maximize2,
  MoreHorizontal,
  Pencil,
  PenLine,
  Share2,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { PodcastEpisode } from '../../types';
import { isSafeHttpUrl, openSafeExternalUrl } from './libraryGrouping';

interface BranchVersionStepperProps {
  currentIndex: number;
  totalCount: number;
  onStep: (delta: number) => void;
}

export function BranchVersionStepper({
  currentIndex,
  totalCount,
  onStep,
}: BranchVersionStepperProps) {
  return (
    <div className="inline-flex items-center shrink-0">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onClick={() => onStep(-1)}
        aria-label="上一分支版本"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <span className="text-xs tabular-nums text-muted-foreground px-1 select-none">
        {currentIndex + 1} / {totalCount}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        onClick={() => onStep(1)}
        aria-label="下一分支版本"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

interface EpisodeActionsDropdownProps {
  episode: PodcastEpisode;
  displayTitle: string;
  branchCount: number;
  deleteAllLabel: string;
  deleteSingleLabel: string;
  side?: 'top' | 'bottom';
  onOpenImmersive: () => void;
  onEditBranch: () => void;
  onAddToQueue?: () => void;
  onOpenProject?: () => void;
  onShare: () => void;
  onRequestRename: () => void;
  onReveal: () => void;
  onDownload: () => void;
  onDeleteCurrent: () => void;
  onDeleteAll: () => void;
}

export function EpisodeActionsDropdown({
  episode,
  displayTitle,
  branchCount,
  deleteAllLabel,
  deleteSingleLabel,
  side = 'top',
  onOpenImmersive,
  onEditBranch,
  onAddToQueue,
  onOpenProject,
  onShare,
  onRequestRename,
  onReveal,
  onDownload,
  onDeleteCurrent,
  onDeleteAll,
}: EpisodeActionsDropdownProps) {
  const hasMultipleBranches = branchCount > 1;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 shrink-0"
            aria-label={`更多操作「${displayTitle}」`}
            title="更多操作"
          />
        }
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side={side} className="w-auto min-w-44">
        <DropdownMenuItem onClick={onOpenImmersive}>
          <Maximize2 aria-hidden="true" />
          沉浸播放
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEditBranch}>
          <Pencil aria-hidden="true" />
          编辑 / 新建分支
        </DropdownMenuItem>
        {onAddToQueue && (
          <DropdownMenuItem onClick={onAddToQueue}>
            <ListPlus aria-hidden="true" />
            加入待播
          </DropdownMenuItem>
        )}
        {onOpenProject && (
          <DropdownMenuItem onClick={onOpenProject}>
            <BookOpen aria-hidden="true" />
            查看所属章节本
          </DropdownMenuItem>
        )}
        {isSafeHttpUrl(episode.sourceUrl) && (
          <DropdownMenuItem onClick={() => openSafeExternalUrl(episode.sourceUrl)}>
            <ExternalLink aria-hidden="true" />
            打开原网页
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onShare}>
          <Share2 aria-hidden="true" />
          分享播放链接
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onRequestRename}>
          <PenLine aria-hidden="true" />
          重命名
        </DropdownMenuItem>
        <DropdownMenuItem className="hidden lg:flex" onClick={onReveal}>
          <FolderOpen aria-hidden="true" />
          在文件夹中打开
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDownload}>
          <Download aria-hidden="true" />
          下载 MP3
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {hasMultipleBranches ? (
          <>
            <DropdownMenuItem variant="destructive" onClick={onDeleteCurrent}>
              <Trash2 aria-hidden="true" />
              删除当前分支
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onDeleteAll}>
              <Trash2 aria-hidden="true" />
              {deleteAllLabel}
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem variant="destructive" onClick={onDeleteCurrent}>
            <Trash2 aria-hidden="true" />
            {deleteSingleLabel}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
