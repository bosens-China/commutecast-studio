import { useState } from 'react';
import {
  ChevronLeft, ChevronRight, Download, FolderOpen, Headphones, Maximize2,
  MoreHorizontal, Pause, Pencil, PenLine, Play, Share2, Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { PodcastEpisode } from '../../types';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatFileSize, formatTimestamp } from '../../utils/podcastPipeline';

interface EpisodeBranchCardProps {
  branches: PodcastEpisode[];
  playingEpisodeId: string | null;
  isPlaying: boolean;
  onPlay: (ep: PodcastEpisode) => void;
  onTogglePlay: () => void;
  onOpenImmersive: (ep: PodcastEpisode) => void;
  onShare: (ep: PodcastEpisode) => void;
  onEditBranch: (ep: PodcastEpisode) => void;
  onRequestRename: (ep: PodcastEpisode) => void;
  onReveal: (ep: PodcastEpisode) => void;
  onDownload: (ep: PodcastEpisode) => void;
  onDeleteEpisode: (ep: PodcastEpisode, isMultiBranch: boolean) => void;
  onDeleteAllBranches: (branches: PodcastEpisode[]) => void;
}

const COVER_GRADIENTS = [
  'from-slate-800 via-zinc-900 to-indigo-950',
  'from-zinc-800 via-neutral-900 to-emerald-950',
  'from-stone-800 via-zinc-900 to-amber-950',
  'from-slate-900 via-indigo-950 to-sky-950',
];

function pickGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_GRADIENTS[Math.abs(hash) % COVER_GRADIENTS.length];
}

function formatShortDate(ts: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function compactEngineLabel(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('mimo')) return 'MiMo';
  if (lower.includes('gemini')) return 'Gemini TTS';
  if (lower.includes('mlx') || lower.includes('本地') || lower.includes('local')) return '本地 TTS';
  return label.split(/[（(]/)[0]?.trim() || label;
}

export function EpisodeBranchCard({
  branches, playingEpisodeId, isPlaying, onPlay, onTogglePlay, onOpenImmersive, onShare,
  onEditBranch, onRequestRename, onReveal, onDownload, onDeleteEpisode, onDeleteAllBranches,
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
  const rawBadgeText = current.branchLabel || current.engineLabel;
  const badgeText = current.branchLabel || compactEngineLabel(current.engineLabel);
  const gradientClass = pickGradient(current.groupId || current.id);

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
        <Card className="h-full overflow-hidden py-0 gap-0 flex flex-col transition-colors hover:border-foreground/25">
          {/* 16:9 Cover Area */}
          <div
            className={`relative aspect-video w-full overflow-hidden bg-gradient-to-br ${gradientClass}`}
          >
            {showCover ? (
              <img
                src={coverSrc!}
                alt={current.title}
                loading="lazy"
                onError={() => setFailedCoverIds((prev) => ({ ...prev, [current.id]: true }))}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-zinc-200/80 px-4">
                <Headphones className="h-7 w-7 opacity-85" aria-hidden="true" />
                <span className="text-xs tracking-wide text-zinc-300/80 truncate max-w-full">
                  {current.speakers.join(' · ') || '中文播客'}
                </span>
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/55 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/55 to-transparent" />

            {/* Top-left branch switcher pill */}
            {hasMultipleBranches && (
              <div className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-0.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/15 px-1 py-0.5 text-xs text-white">
                <button
                  type="button"
                  onClick={() => handleStep(-1)}
                  aria-label="上一分支版本"
                  className="p-0.5 rounded-full hover:bg-white/20 transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="tabular-nums px-1">
                  {safeIdx + 1} / {branches.length}
                </span>
                <button
                  type="button"
                  onClick={() => handleStep(1)}
                  aria-label="下一分支版本"
                  className="p-0.5 rounded-full hover:bg-white/20 transition-colors"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Top-right voice / branch badge */}
            <Badge
              variant="secondary"
              title={rawBadgeText}
              className="absolute top-2.5 right-2.5 z-10 max-w-[60%] border-white/15 bg-black/65 text-white backdrop-blur-sm text-xs"
            >
              <span className="truncate">{badgeText}</span>
            </Badge>

            {/* Bottom-left active status indicator */}
            {isCurrentActive && (
              <Badge
                variant="default"
                className="absolute bottom-2.5 left-2.5 z-10 bg-emerald-500/95 text-white border-transparent gap-1.5 text-xs"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
                {isCurrentPlaying ? '播放中' : '已暂停'}
              </Badge>
            )}

            {/* Bottom-right duration label */}
            <span className="absolute bottom-2.5 right-2.5 z-10 rounded bg-black/65 backdrop-blur-sm px-1.5 py-0.5 tabular-nums text-xs text-white">
              {formatTimestamp(current.durationSec)}
            </span>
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
              <span className="tabular-nums">{formatShortDate(current.createdAt)}</span>
            </div>
          </div>

          {/* Single Non-Wrapping Action Footer */}
          <div className="px-2.5 py-2.5 border-t border-border/70 bg-muted/20 flex flex-nowrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant={isCurrentActive ? 'default' : 'secondary'}
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={handlePlayToggle}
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
          {isCurrentPlaying ? (
            <>
              <Pause aria-hidden="true" />
              暂停
            </>
          ) : (
            <>
              <Play aria-hidden="true" />
              播放
            </>
          )}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onOpenImmersive(current)}>
          <Maximize2 aria-hidden="true" />
          进入沉浸模式
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onShare(current)}>
          <Share2 aria-hidden="true" />
          分享播放链接
        </ContextMenuItem>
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
            <ContextMenuItem
              variant="destructive"
              onClick={() => onDeleteEpisode(current, true)}
            >
              <Trash2 aria-hidden="true" />
              删除当前分支
            </ContextMenuItem>
            <ContextMenuItem
              variant="destructive"
              onClick={() => onDeleteAllBranches(branches)}
            >
              <Trash2 aria-hidden="true" />
              删除整组音频（共 {branches.length} 个分支）
            </ContextMenuItem>
          </>
        ) : (
          <ContextMenuItem
            variant="destructive"
            onClick={() => onDeleteEpisode(current, false)}
          >
            <Trash2 aria-hidden="true" />
            删除音频
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
