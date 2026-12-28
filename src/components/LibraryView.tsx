import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Headphones, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { PodcastEpisode } from '../types';
import { shareEpisodeLink } from '../utils/shareEpisode';
import { EpisodeBranchCard } from './library/EpisodeBranchCard';
import { RenameEpisodeDialog } from './library/RenameEpisodeDialog';

interface LibraryViewProps {
  episodes: PodcastEpisode[];
  playingEpisodeId: string | null;
  isPlaying: boolean;
  branchNotice?: string | null;
  onDismissBranchNotice?: () => void;
  onPlayEpisode: (ep: PodcastEpisode) => void;
  onTogglePlay: () => void;
  onOpenImmersive: (ep: PodcastEpisode) => void;
  onEditBranch: (ep: PodcastEpisode) => void;
  onRenameEpisode?: (id: string, patch: { title: string; branchLabel?: string }) => Promise<void>;
  onDeleteEpisode: (id: string) => Promise<void>;
  onGoCreateNew: () => void;
}

export function LibraryView({
  episodes,
  playingEpisodeId,
  isPlaying,
  branchNotice,
  onDismissBranchNotice,
  onPlayEpisode,
  onTogglePlay,
  onOpenImmersive,
  onEditBranch,
  onRenameEpisode,
  onDeleteEpisode,
  onGoCreateNew,
}: LibraryViewProps) {
  const [search, setSearch] = useState('');
  const [outputDir, setOutputDir] = useState<string>('~/Music/CommuteCast');
  const [renamingEpisode, setRenamingEpisode] = useState<PodcastEpisode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { mode: 'audio'; episode: PodcastEpisode }
    | { mode: 'branch'; episode: PodcastEpisode; siblingCount: number }
    | { mode: 'group'; branches: PodcastEpisode[] }
    | null
  >(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { outputDir?: string } | null) => {
        if (!cancelled && data?.outputDir) setOutputDir(data.outputDir);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        (ep.originalTitle?.toLowerCase().includes(q) ?? false) ||
        ep.sourceAuthor.toLowerCase().includes(q) ||
        (ep.branchLabel?.toLowerCase().includes(q) ?? false) ||
        ep.engineLabel.toLowerCase().includes(q) ||
        ep.speakers.some((s) => s.toLowerCase().includes(q))
    );
  }, [episodes, search]);

  const groupedEpisodes = useMemo(() => {
    const groupMap = new Map<string, PodcastEpisode[]>();
    for (const ep of filtered) {
      const key = ep.groupId || ep.id;
      const list = groupMap.get(key);
      if (list) list.push(ep);
      else groupMap.set(key, [ep]);
    }
    const groups = Array.from(groupMap.entries()).map(([groupId, list]) => {
      const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
      return {
        groupId,
        latestCreatedAt: sorted[0]?.createdAt ?? 0,
        branches: sorted,
      };
    });
    groups.sort((a, b) => b.latestCreatedAt - a.latestCreatedAt);
    return groups;
  }, [filtered]);

  const handleReveal = (ep: PodcastEpisode) => {
    void fetch(`/api/episodes/${encodeURIComponent(ep.id)}/reveal`, { method: 'POST' }).catch(
      () => {}
    );
  };

  const handleShare = (ep: PodcastEpisode) => {
    void shareEpisodeLink(ep).then((result) => {
      if (!result.message) return;
      setShareNotice(result.message);
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = window.setTimeout(() => setShareNotice(null), 3500);
    });
  };

  const handleDownload = (ep: PodcastEpisode) => {
    const isMp3 = ep.audioMimeType.includes('mpeg') || ep.audioMimeType.includes('mp3');
    const ext = isMp3 ? 'mp3' : 'wav';
    const safeTitle = ep.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
    const link = document.createElement('a');
    link.href = ep.audioUrl || `/api/episodes/${encodeURIComponent(ep.id)}/audio`;
    link.download = `${safeTitle || 'commutecast-episode'}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleConfirmRename = async (patch: { title: string; branchLabel?: string }) => {
    if (!renamingEpisode) return;
    if (onRenameEpisode) {
      await onRenameEpisode(renamingEpisode.id, patch);
      return;
    }
    const res = await fetch(`/api/episodes/${encodeURIComponent(renamingEpisode.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      throw new Error('重命名接口暂不可用，请刷新页面或检查服务状态');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      if (deleteTarget.mode === 'group') {
        for (const ep of deleteTarget.branches) {
          await onDeleteEpisode(ep.id);
        }
      } else {
        await onDeleteEpisode(deleteTarget.episode.id);
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除失败，请稍后重试');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">播客库</h1>
            {episodes.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                {groupedEpisodes.length} 组 · {episodes.length} 期
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            成品 MP3 已持久化至 <code className="text-foreground text-xs">{outputDir}</code>
            <span className="hidden lg:inline">，支持右键卡片快速重命名、打开文件夹或删除。</span>
            <span className="lg:hidden">，点卡片右下角菜单可重命名或删除。</span>
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="搜索播客库"
            placeholder="搜索标题、作者、角色或版本"
            className="pl-8"
          />
        </div>
      </div>

      {(branchNotice || shareNotice) && (
        <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="truncate">{shareNotice || branchNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (shareNotice) setShareNotice(null);
              else onDismissBranchNotice?.();
            }}
            aria-label="关闭提示"
            className="opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {episodes.length === 0 ? (
        <Card className="py-12 text-center">
          <CardContent className="space-y-4">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Headphones className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-medium">播客库里还没有单集</h2>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                在制作台粘贴 YouTube 链接、上传音视频或文本，一键生成后会自动保存至 {outputDir}{' '}
                并展示在这里。
              </p>
            </div>
            <Button type="button" onClick={onGoCreateNew}>
              前往制作第一期播客
            </Button>
          </CardContent>
        </Card>
      ) : groupedEpisodes.length === 0 ? (
        <Card className="py-10 text-center">
          <CardContent className="space-y-2">
            <p className="text-sm font-medium">未找到匹配「{search}」的播客</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSearch('')}>
              清空搜索关键词
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
          {groupedEpisodes.map((group) => (
            <EpisodeBranchCard
              key={group.groupId}
              branches={group.branches}
              playingEpisodeId={playingEpisodeId}
              isPlaying={isPlaying}
              onPlay={onPlayEpisode}
              onTogglePlay={onTogglePlay}
              onOpenImmersive={onOpenImmersive}
              onShare={handleShare}
              onEditBranch={onEditBranch}
              onRequestRename={(ep) => setRenamingEpisode(ep)}
              onReveal={handleReveal}
              onDownload={handleDownload}
              onDeleteEpisode={(ep, isMultiBranch) => {
                setDeleteError(null);
                setDeleteTarget(
                  isMultiBranch
                    ? { mode: 'branch', episode: ep, siblingCount: group.branches.length - 1 }
                    : { mode: 'audio', episode: ep }
                );
              }}
              onDeleteAllBranches={(branches) => {
                setDeleteError(null);
                setDeleteTarget({ mode: 'group', branches });
              }}
            />
          ))}
        </div>
      )}

      <RenameEpisodeDialog
        open={Boolean(renamingEpisode)}
        episode={renamingEpisode}
        onOpenChange={(open) => {
          if (!open) setRenamingEpisode(null);
        }}
        onConfirm={handleConfirmRename}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.mode === 'group'
                ? '删除整组音频'
                : deleteTarget?.mode === 'branch'
                  ? '删除当前分支'
                  : '删除音频'}
            </DialogTitle>
            <DialogDescription>
              {deleteTarget?.mode === 'group'
                ? `确定要删除「${deleteTarget.branches[0]?.title}」及其全部 ${deleteTarget.branches.length} 个分支吗？对应的本地音频文件都会被永久移除，且无法撤销。`
                : deleteTarget?.mode === 'branch'
                  ? `确定要删除分支「${deleteTarget.episode.branchLabel || deleteTarget.episode.title}」吗？该分支的本地音频文件将被移除，其余 ${deleteTarget.siblingCount} 个分支会保留。`
                  : `确定要删除音频「${deleteTarget?.episode.title}」吗？此操作会移除该期播客及本地音频文件，且无法撤销。`}
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="text-xs text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteError(null);
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? '删除中...' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
