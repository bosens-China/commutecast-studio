import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Headphones, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { PodcastEpisode, SourceProjectSummary } from '../types';
import type { PlayEpisodeOptions } from '../hooks/useAudioPlayer';
import { shareEpisodeLink } from '../utils/shareEpisode';
import { EpisodeBranchCard } from './library/EpisodeBranchCard';
import { LibraryDeleteDialog, type LibraryDeleteTarget } from './library/LibraryDeleteDialog';
import { buildLibraryDisplayItems, type SeriesLibraryItem } from './library/libraryGrouping';
import { RenameEpisodeDialog } from './library/RenameEpisodeDialog';
import { SeriesAlbumCard } from './library/SeriesAlbumCard';
import { SeriesDrawer } from './library/SeriesDrawer';

interface LibraryViewProps {
  episodes: PodcastEpisode[];
  projects: SourceProjectSummary[];
  playingEpisodeId: string | null;
  isPlaying: boolean;
  branchNotice?: string | null;
  onDismissBranchNotice?: () => void;
  onPlayEpisode: (ep: PodcastEpisode, options?: PlayEpisodeOptions) => void;
  onTogglePlay: () => void;
  onOpenImmersive: (ep: PodcastEpisode, options?: PlayEpisodeOptions) => void;
  onAddToQueue?: (ep: PodcastEpisode) => boolean;
  onOpenProject?: (projectId: string) => void;
  onEditBranch: (ep: PodcastEpisode) => void;
  onRenameEpisode?: (id: string, patch: { title: string; branchLabel?: string }) => Promise<void>;
  onDeleteEpisode: (id: string) => Promise<void>;
  onGoCreateNew: () => void;
}

export function LibraryView({
  episodes,
  projects,
  playingEpisodeId,
  isPlaying,
  branchNotice,
  onDismissBranchNotice,
  onPlayEpisode,
  onTogglePlay,
  onOpenImmersive,
  onAddToQueue,
  onOpenProject,
  onEditBranch,
  onRenameEpisode,
  onDeleteEpisode,
  onGoCreateNew,
}: LibraryViewProps) {
  const [search, setSearch] = useState('');
  const [outputDir, setOutputDir] = useState<string>('~/Music/CommuteCast');
  const [renamingEpisode, setRenamingEpisode] = useState<PodcastEpisode | null>(null);
  const [openSeriesProjectId, setOpenSeriesProjectId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LibraryDeleteTarget | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    },
    []
  );

  const showNotice = (msg: string) => {
    setInlineNotice(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setInlineNotice(null), 3500);
  };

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

  const projectTitleMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        (ep.originalTitle?.toLowerCase().includes(q) ?? false) ||
        (ep.projectId
          ? (projectTitleMap.get(ep.projectId)?.toLowerCase().includes(q) ?? false)
          : false) ||
        ep.sourceAuthor.toLowerCase().includes(q) ||
        (ep.branchLabel?.toLowerCase().includes(q) ?? false) ||
        ep.engineLabel.toLowerCase().includes(q) ||
        ep.speakers.some((s) => s.toLowerCase().includes(q))
    );
  }, [episodes, projectTitleMap, search]);

  const displayItems = useMemo(
    () => buildLibraryDisplayItems(filtered, projects),
    [filtered, projects]
  );

  const activeSeries = useMemo<SeriesLibraryItem | null>(() => {
    if (!openSeriesProjectId) return null;
    const found = displayItems.find(
      (item): item is SeriesLibraryItem =>
        item.kind === 'series' && item.projectId === openSeriesProjectId
    );
    return found ?? null;
  }, [displayItems, openSeriesProjectId]);

  const handleReveal = (ep: PodcastEpisode) => {
    void fetch(`/api/episodes/${encodeURIComponent(ep.id)}/reveal`, { method: 'POST' }).catch(
      () => {}
    );
  };

  const handleShare = (ep: PodcastEpisode) => {
    void shareEpisodeLink(ep).then((result) => {
      if (result.message) showNotice(result.message);
    });
  };

  const handleAddToQueue = (ep: PodcastEpisode) => {
    if (!onAddToQueue) return;
    const added = onAddToQueue(ep);
    showNotice(added ? `已加入待播列表「${ep.title}」` : `「${ep.title}」已在待播列表中`);
  };

  const handlePlaySeries = (series: SeriesLibraryItem) => {
    const queue = series.chapters.map((ch) => ch.primaryEpisode);
    if (queue[0]) onPlayEpisode(queue[0], { queue });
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
      const deletedIds = new Set<string>();
      if (deleteTarget.mode === 'series') {
        for (const ep of deleteTarget.episodes) {
          await onDeleteEpisode(ep.id);
          deletedIds.add(ep.id);
        }
        setOpenSeriesProjectId(null);
      } else if (deleteTarget.mode === 'group') {
        for (const ep of deleteTarget.branches) {
          await onDeleteEpisode(ep.id);
          deletedIds.add(ep.id);
        }
      } else {
        await onDeleteEpisode(deleteTarget.episode.id);
        deletedIds.add(deleteTarget.episode.id);
      }
      if (openSeriesProjectId && deleteTarget.mode !== 'series') {
        const remainingChapters = new Set(
          episodes
            .filter((ep) => ep.projectId === openSeriesProjectId && !deletedIds.has(ep.id))
            .map((ep) => ep.chapterId || ep.groupId || ep.id)
        );
        if (remainingChapters.size < 2) {
          setOpenSeriesProjectId(null);
        }
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除失败，请稍后重试');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">播客库</h1>
            {episodes.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                {displayItems.length} 项 · {episodes.length} 期
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            成品 MP3 已持久化至 <code className="text-foreground text-xs">{outputDir}</code>
            <span className="hidden lg:inline">，同系列多章自动折叠为合集，支持右键快捷管理。</span>
            <span className="lg:hidden">，同系列多章自动折叠为合集，点卡片可展开或管理。</span>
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
            placeholder="搜索标题、系列、作者或版本"
            className="pl-8"
          />
        </div>
      </div>

      {(branchNotice || inlineNotice) && (
        <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="truncate">{inlineNotice || branchNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (inlineNotice) setInlineNotice(null);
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
          <CardContent className="flex flex-col items-center gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Headphones className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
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
      ) : displayItems.length === 0 ? (
        <Card className="py-10 text-center">
          <CardContent className="flex flex-col items-center gap-2">
            <p className="text-sm font-medium">未找到匹配「{search}」的播客</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSearch('')}>
              清空搜索关键词
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
          {displayItems.map((item) =>
            item.kind === 'series' ? (
              <SeriesAlbumCard
                key={`series-${item.projectId}`}
                series={item}
                isSeriesPlaying={
                  Boolean(playingEpisodeId) &&
                  isPlaying &&
                  item.allEpisodes.some((ep) => ep.id === playingEpisodeId)
                }
                onOpenDrawer={(s) => setOpenSeriesProjectId(s.projectId)}
                onPlaySeries={handlePlaySeries}
                onOpenProject={onOpenProject}
                onDeleteSeries={(s) => {
                  setDeleteError(null);
                  setDeleteTarget({ mode: 'series', title: s.title, episodes: s.allEpisodes });
                }}
              />
            ) : (
              <EpisodeBranchCard
                key={item.groupId}
                branches={item.branches}
                playingEpisodeId={playingEpisodeId}
                isPlaying={isPlaying}
                onPlay={(ep) => onPlayEpisode(ep)}
                onTogglePlay={onTogglePlay}
                onOpenImmersive={(ep) => onOpenImmersive(ep)}
                onOpenProject={onOpenProject}
                onAddToQueue={onAddToQueue ? handleAddToQueue : undefined}
                onShare={handleShare}
                onEditBranch={onEditBranch}
                onRequestRename={(ep) => setRenamingEpisode(ep)}
                onReveal={handleReveal}
                onDownload={handleDownload}
                onDeleteEpisode={(ep, isMultiBranch) => {
                  setDeleteError(null);
                  setDeleteTarget(
                    isMultiBranch
                      ? { mode: 'branch', episode: ep, siblingCount: item.branches.length - 1 }
                      : { mode: 'audio', episode: ep }
                  );
                }}
                onDeleteAllBranches={(branches) => {
                  setDeleteError(null);
                  setDeleteTarget({ mode: 'group', branches });
                }}
              />
            )
          )}
        </div>
      )}

      <SeriesDrawer
        series={activeSeries}
        open={Boolean(activeSeries)}
        playingEpisodeId={playingEpisodeId}
        isPlaying={isPlaying}
        onOpenChange={(open) => {
          if (!open) setOpenSeriesProjectId(null);
        }}
        onPlayEpisode={onPlayEpisode}
        onTogglePlay={onTogglePlay}
        onOpenImmersive={onOpenImmersive}
        onAddToQueue={onAddToQueue ? handleAddToQueue : undefined}
        onOpenProject={onOpenProject}
        onEditBranch={onEditBranch}
        onRequestRename={(ep) => setRenamingEpisode(ep)}
        onShare={handleShare}
        onReveal={handleReveal}
        onDownload={handleDownload}
        onDeleteEpisode={(ep, siblingCount) => {
          setDeleteError(null);
          setDeleteTarget(
            siblingCount > 0
              ? { mode: 'branch', episode: ep, siblingCount }
              : { mode: 'audio', episode: ep }
          );
        }}
        onDeleteGroup={(branches) => {
          setDeleteError(null);
          setDeleteTarget({ mode: 'group', branches });
        }}
      />

      <RenameEpisodeDialog
        open={Boolean(renamingEpisode)}
        episode={renamingEpisode}
        onOpenChange={(open) => {
          if (!open) setRenamingEpisode(null);
        }}
        onConfirm={handleConfirmRename}
      />

      <LibraryDeleteDialog
        target={deleteTarget}
        isDeleting={isDeleting}
        error={deleteError}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
