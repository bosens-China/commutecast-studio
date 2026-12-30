import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import type { LibraryTab, PodcastEpisode, SourceProjectSummary } from '../types';
import type { PlayEpisodeOptions } from '../hooks/useAudioPlayer';
import { shareEpisodeLink } from '../utils/shareEpisode';
import { LongVideoProjectsCard } from './studio/LongVideoProjectsCard';
import { EpisodeBranchCard } from './library/EpisodeBranchCard';
import {
  LibraryBatchToolbar,
  LibraryEmptyState,
  LibraryHeaderBar,
  LibraryProjectsEmptyState,
} from './library/LibraryBatchToolbar';
import {
  LibraryDeleteDialog,
  getDeleteTargetEpisodes,
  narrowDeleteTarget,
  type LibraryDeleteTarget,
} from './library/LibraryDeleteDialog';
import {
  buildLibraryDisplayItems,
  downloadEpisodeAudio,
  filterEpisodesByQuery,
  revealEpisodeInFolder,
  type SeriesLibraryItem,
} from './library/libraryGrouping';
import { RenameEpisodeDialog } from './library/RenameEpisodeDialog';
import { SeriesAlbumCard } from './library/SeriesAlbumCard';
import { SeriesDrawer } from './library/SeriesDrawer';

interface LibraryViewProps {
  activeTab: LibraryTab;
  onChangeTab: (tab: LibraryTab) => void;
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
  activeTab,
  onChangeTab,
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
  const [renamingEpisode, setRenamingEpisode] = useState<PodcastEpisode | null>(null);
  const [openSeriesProjectId, setOpenSeriesProjectId] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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

  const projectTitleMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  const filtered = useMemo(
    () => filterEpisodesByQuery(episodes, projectTitleMap, search),
    [episodes, projectTitleMap, search]
  );

  const displayItems = useMemo(
    () => buildLibraryDisplayItems(filtered, projects),
    [filtered, projects]
  );

  const filteredIdSet = useMemo(() => new Set(filtered.map((ep) => ep.id)), [filtered]);
  const selectedSet = useMemo(
    () => new Set(selectedIds.filter((id) => filteredIdSet.has(id))),
    [selectedIds, filteredIdSet]
  );
  const selectedEpisodes = useMemo(
    () => filtered.filter((ep) => selectedSet.has(ep.id)),
    [filtered, selectedSet]
  );

  const activeSeries = useMemo<SeriesLibraryItem | null>(() => {
    if (!openSeriesProjectId) return null;
    return (
      displayItems.find(
        (item): item is SeriesLibraryItem =>
          item.kind === 'series' && item.projectId === openSeriesProjectId
      ) ?? null
    );
  }, [displayItems, openSeriesProjectId]);

  const toggleEpisodeIds = (ids: string[]) => {
    const allChecked = ids.every((id) => selectedSet.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev.filter((id) => filteredIdSet.has(id)));
      for (const id of ids) {
        if (allChecked) next.delete(id);
        else next.add(id);
      }
      return Array.from(next);
    });
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const handleShare = (ep: PodcastEpisode) =>
    void shareEpisodeLink(ep).then((r) => r.message && showNotice(r.message));

  const handleAddToQueue = (ep: PodcastEpisode) => {
    if (!onAddToQueue) return;
    showNotice(
      onAddToQueue(ep) ? `已加入待播列表「${ep.title}」` : `「${ep.title}」已在待播列表中`
    );
  };

  const handlePlaySeries = (series: SeriesLibraryItem) => {
    const queue = series.chapters.map((ch) => ch.primaryEpisode);
    if (queue[0]) onPlayEpisode(queue[0], { queue });
  };

  const handleConfirmRename = async (patch: { title: string; branchLabel?: string }) => {
    if (!renamingEpisode) return;
    if (onRenameEpisode) return onRenameEpisode(renamingEpisode.id, patch);
    const res = await fetch(`/api/episodes/${encodeURIComponent(renamingEpisode.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('重命名接口暂不可用，请刷新页面或检查服务状态');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const deletedIds = new Set<string>();
    try {
      for (const ep of getDeleteTargetEpisodes(deleteTarget)) {
        await onDeleteEpisode(ep.id);
        deletedIds.add(ep.id);
      }
      if (deleteTarget.mode === 'batch') {
        exitBatchMode();
        showNotice(`已批量删除 ${deletedIds.size} 期播客`);
      }
      if (deleteTarget.mode === 'series') {
        setOpenSeriesProjectId(null);
      } else if (openSeriesProjectId) {
        const remainingChapters = new Set(
          episodes
            .filter((ep) => ep.projectId === openSeriesProjectId && !deletedIds.has(ep.id))
            .map((ep) => ep.chapterId || ep.groupId || ep.id)
        );
        if (remainingChapters.size < 2) setOpenSeriesProjectId(null);
      }
      setDeleteTarget(null);
    } catch (err) {
      if (deletedIds.size > 0) {
        setSelectedIds((prev) => prev.filter((id) => !deletedIds.has(id)));
        setDeleteTarget((prev) => (prev ? narrowDeleteTarget(prev, deletedIds) : null));
      }
      const msg = err instanceof Error ? err.message : '删除失败，请稍后重试';
      setDeleteError(
        deletedIds.size > 0 ? `已删除 ${deletedIds.size} 期，剩余项删除失败：${msg}` : msg
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="w-full flex flex-col gap-5 min-w-0">
      <LibraryHeaderBar
        activeTab={activeTab}
        episodeCount={episodes.length}
        projectCount={projects.length}
        search={search}
        batchMode={batchMode}
        onChangeTab={(tab) => {
          exitBatchMode();
          onChangeTab(tab);
        }}
        onChangeSearch={(value) => {
          setSearch(value);
          setSelectedIds([]);
        }}
        onToggleBatchMode={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
      />

      {activeTab === 'projects' ? (
        projects.length === 0 ? (
          <LibraryProjectsEmptyState onGoCreateNew={onGoCreateNew} />
        ) : (
          <LongVideoProjectsCard projects={projects} onOpenProject={(id) => onOpenProject?.(id)} />
        )
      ) : (
        <>
          {batchMode && episodes.length > 0 && (
            <LibraryBatchToolbar
              selectedCount={selectedEpisodes.length}
              totalCount={filtered.length}
              allSelected={filtered.length > 0 && selectedEpisodes.length === filtered.length}
              onToggleSelectAll={(checked) =>
                setSelectedIds(checked ? filtered.map((ep) => ep.id) : [])
              }
              onRequestBatchDelete={() => {
                setDeleteError(null);
                setDeleteTarget({ mode: 'batch', episodes: selectedEpisodes });
              }}
              onExitBatchMode={exitBatchMode}
            />
          )}

          {(branchNotice || inlineNotice) && (
            <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{inlineNotice || branchNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => (inlineNotice ? setInlineNotice(null) : onDismissBranchNotice?.())}
                aria-label="关闭提示"
                className="opacity-70 hover:opacity-100 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {episodes.length === 0 ? (
            <LibraryEmptyState kind="empty" onGoCreateNew={onGoCreateNew} />
          ) : displayItems.length === 0 ? (
            <LibraryEmptyState
              kind="no-match"
              search={search}
              onClearSearch={() => setSearch('')}
            />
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
                    selectionMode={batchMode}
                    selectedCount={item.allEpisodes.filter((ep) => selectedSet.has(ep.id)).length}
                    onToggleSelect={() => toggleEpisodeIds(item.allEpisodes.map((ep) => ep.id))}
                    onOpenDrawer={(s) => setOpenSeriesProjectId(s.projectId)}
                    onPlaySeries={handlePlaySeries}
                    onOpenProject={onOpenProject}
                    onDeleteSeries={(s) => {
                      setDeleteError(null);
                      setDeleteTarget({
                        mode: 'series',
                        title: s.title,
                        episodes: s.allEpisodes,
                      });
                    }}
                  />
                ) : (
                  <EpisodeBranchCard
                    key={item.groupId}
                    branches={item.branches}
                    playingEpisodeId={playingEpisodeId}
                    isPlaying={isPlaying}
                    selectionMode={batchMode}
                    selectedCount={item.branches.filter((ep) => selectedSet.has(ep.id)).length}
                    onToggleSelect={() => toggleEpisodeIds(item.branches.map((ep) => ep.id))}
                    onPlay={(ep) => onPlayEpisode(ep)}
                    onTogglePlay={onTogglePlay}
                    onOpenImmersive={(ep) => onOpenImmersive(ep)}
                    onOpenProject={onOpenProject}
                    onAddToQueue={onAddToQueue ? handleAddToQueue : undefined}
                    onShare={handleShare}
                    onEditBranch={onEditBranch}
                    onRequestRename={(ep) => setRenamingEpisode(ep)}
                    onReveal={revealEpisodeInFolder}
                    onDownload={downloadEpisodeAudio}
                    onDeleteEpisode={(ep, isMultiBranch) => {
                      setDeleteError(null);
                      setDeleteTarget(
                        isMultiBranch
                          ? {
                              mode: 'branch',
                              episode: ep,
                              siblingCount: item.branches.length - 1,
                            }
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
        </>
      )}

      <SeriesDrawer
        series={activeSeries}
        open={Boolean(activeSeries)}
        playingEpisodeId={playingEpisodeId}
        isPlaying={isPlaying}
        onOpenChange={(open) => !open && setOpenSeriesProjectId(null)}
        onPlayEpisode={onPlayEpisode}
        onTogglePlay={onTogglePlay}
        onOpenImmersive={onOpenImmersive}
        onAddToQueue={onAddToQueue ? handleAddToQueue : undefined}
        onOpenProject={onOpenProject}
        onEditBranch={onEditBranch}
        onRequestRename={setRenamingEpisode}
        onShare={handleShare}
        onReveal={revealEpisodeInFolder}
        onDownload={downloadEpisodeAudio}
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
        onOpenChange={(open) => !open && setRenamingEpisode(null)}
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
