import { ChevronDown, Download, FolderOpen, MoreHorizontal, Pencil, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ImmersiveBranchPill } from './ImmersiveBranchPill';
import { GHOST_ICON_CLS } from './ImmersiveControlDock';

interface ImmersiveTopBarProps {
  actionToast: string | null;
  branchIdx: number;
  branchCount: number;
  engineMeta: string;
  moreMenuOpen: boolean;
  onMoreMenuOpenChange: (open: boolean) => void;
  onCloseImmersive: () => void;
  onStepBranch: (delta: number) => void;
  onShare: () => void;
  onEditBranch: () => void;
  onReveal: () => void;
  onDownload: () => void;
}

export function ImmersiveTopBar({
  actionToast,
  branchIdx,
  branchCount,
  engineMeta,
  moreMenuOpen,
  onMoreMenuOpenChange,
  onCloseImmersive,
  onStepBranch,
  onShare,
  onEditBranch,
  onReveal,
  onDownload,
}: ImmersiveTopBarProps) {
  return (
    <header className="relative z-10 shrink-0 h-14 px-4 sm:px-8 flex items-center justify-between gap-2 min-w-0">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onCloseImmersive}
        aria-label="收起至底栏"
        title="收起至底栏（Esc）"
        className={`h-9 w-9 rounded-full ${GHOST_ICON_CLS}`}
      >
        <ChevronDown className="h-5 w-5" aria-hidden="true" />
      </Button>
      <div className="flex items-center gap-2 min-w-0">
        {actionToast && (
          <span className="text-xs text-emerald-700 dark:text-emerald-300 truncate max-w-[180px] sm:max-w-xs">
            {actionToast}
          </span>
        )}
        <ImmersiveBranchPill
          branchIdx={branchIdx}
          branchCount={branchCount}
          onStepBranch={onStepBranch}
        />
        <span className="hidden sm:inline-block text-xs text-foreground/55 truncate max-w-[200px]">
          {engineMeta}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onShare}
          aria-label="分享播放链接"
          title="分享播放链接"
          className={GHOST_ICON_CLS}
        >
          <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
        <DropdownMenu open={moreMenuOpen} onOpenChange={onMoreMenuOpenChange}>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="更多操作"
                title="更多操作"
                className={GHOST_ICON_CLS}
              />
            }
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-auto min-w-40">
            <DropdownMenuItem onClick={onEditBranch}>
              <Pencil aria-hidden="true" />
              编辑分支
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onReveal} className="hidden lg:flex">
              <FolderOpen aria-hidden="true" />
              打开文件夹
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDownload}>
              <Download aria-hidden="true" />
              下载 MP3
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
