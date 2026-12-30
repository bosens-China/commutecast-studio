import { useEffect, useRef, useState } from 'react';
import { FileText, ListChecks } from 'lucide-react';
import type { PodcastEpisode } from '../../types';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { shareEpisodeLink } from '../../utils/shareEpisode';
import { downloadEpisodeAudio } from '../library/libraryGrouping';
import { ImmersiveContentPanel } from './ImmersiveContentPanel';
import { ImmersiveControlDock } from './ImmersiveControlDock';
import { ImmersiveTopBar } from './ImmersiveTopBar';
import { SpinningVinylDisc } from './SpinningVinylDisc';

interface ImmersivePlayerOverlayProps {
  player: AudioPlayerController;
  onEditBranch: (episode: PodcastEpisode) => void;
}

export function ImmersivePlayerOverlay({ player, onEditBranch }: ImmersivePlayerOverlayProps) {
  const {
    playingEpisode,
    episodeBranches,
    playQueue,
    playMode,
    playQueueOpen,
    setPlayQueueOpen,
    isPlaying,
    autoplayBlocked,
    currentTime,
    duration,
    playbackRate,
    volume,
    muted,
    immersiveOpen,
    segmentTimings,
    activeSegmentIndex,
    switchEpisodeFromStart,
    playPrev,
    playNext,
    cyclePlayMode,
    togglePlay,
    seekTo,
    seekBy,
    cycleSpeed,
    setVolume,
    toggleMute,
    closeImmersive,
  } = player;

  const [rightTab, setRightTab] = useState<'lyrics' | 'outline'>('lyrics');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [failedCoverId, setFailedCoverId] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const desktopScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const pauseAutoScrollUntilRef = useRef<number>(0);
  const prevEpisodeIdRef = useRef<string | null>(null);

  useEffect(() => {
    const nextId = playingEpisode?.id ?? null;
    if (nextId && prevEpisodeIdRef.current && nextId !== prevEpisodeIdRef.current) {
      pauseAutoScrollUntilRef.current = 0;
      for (const container of [desktopScrollRef.current, mobileScrollRef.current]) {
        if (container) container.scrollTop = 0;
      }
    }
    prevEpisodeIdRef.current = nextId;
  }, [playingEpisode?.id]);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    []
  );

  const showToast = (msg: string) => {
    setActionToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setActionToast(null), 3200);
  };

  useEffect(() => {
    if (!immersiveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) ||
        target?.isContentEditable;
      if (e.key === 'Escape' && !playQueueOpen && !moreMenuOpen) {
        e.preventDefault();
        closeImmersive();
      } else if (!isTyping && e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [immersiveOpen, playQueueOpen, moreMenuOpen, closeImmersive, togglePlay]);

  useEffect(() => {
    if (!immersiveOpen || rightTab !== 'lyrics' || activeSegmentIndex < 0) return;
    if (Date.now() < pauseAutoScrollUntilRef.current) return;
    for (const container of [desktopScrollRef.current, mobileScrollRef.current]) {
      if (!container || container.clientHeight === 0) continue;
      const activeEl = container.querySelector<HTMLElement>(
        `[data-lyric-idx="${activeSegmentIndex}"]`
      );
      if (!activeEl) continue;
      const targetTop = activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }, [activeSegmentIndex, immersiveOpen, rightTab, playingEpisode?.id]);

  if (!immersiveOpen || !playingEpisode) return null;

  const coverSrc = getEpisodeCoverSrc(playingEpisode);
  const showCover = Boolean(coverSrc && failedCoverId !== playingEpisode.id);
  const safeDuration = Math.max(duration, 0.1);
  const clampedTime = Math.min(Math.max(0, currentTime), safeDuration);
  const branchIdx = Math.max(
    0,
    episodeBranches.findIndex((b) => b.id === playingEpisode.id)
  );
  const speedLabel = `${playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x`;
  const engineMeta = playingEpisode.branchLabel || playingEpisode.engineLabel;
  const hasOriginalTitle = Boolean(
    playingEpisode.originalTitle && playingEpisode.originalTitle !== playingEpisode.title
  );

  const handleStepBranch = (delta: number) => {
    if (episodeBranches.length <= 1) return;
    switchEpisodeFromStart(
      episodeBranches[(branchIdx + delta + episodeBranches.length) % episodeBranches.length]
    );
  };
  const handleSeekSlider = (val: number | readonly number[]) => {
    const next = Array.isArray(val) ? val[0] : val;
    if (typeof next === 'number' && Number.isFinite(next)) seekTo(next);
  };
  const handleVolumeSlider = (val: number | readonly number[]) => {
    const next = Array.isArray(val) ? val[0] : val;
    if (typeof next === 'number' && Number.isFinite(next)) setVolume(next);
  };
  const handleDownload = () => {
    downloadEpisodeAudio(playingEpisode);
    showToast('已开始下载 MP3，可在设备「文件 / 下载」中查看');
  };
  const handleReveal = async () => {
    try {
      const res = await fetch(`/api/episodes/${encodeURIComponent(playingEpisode.id)}/reveal`, {
        method: 'POST',
      });
      showToast(res.ok ? '已在文件管理器中定位' : '无法定位文件');
    } catch {
      showToast('无法定位文件');
    }
  };
  const handleShare = async () => {
    const result = await shareEpisodeLink(playingEpisode);
    if (result.message) showToast(result.message);
  };
  const pauseAutoScroll = () => {
    pauseAutoScrollUntilRef.current = Date.now() + 4000;
  };
  const handleEditBranchClick = () => {
    closeImmersive();
    onEditBranch(playingEpisode);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`沉浸播放：${playingEpisode.title}`}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#f5f7fc] text-zinc-900 dark:bg-[#0b0d14] dark:text-zinc-50"
    >
      {/* Atmospheric ambient backdrop (adapts to Light & Dark theme) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 h-[52vh] w-[52vw] rounded-full bg-sky-200/60 dark:bg-indigo-600/20 blur-3xl" />
        <div className="absolute top-1/4 -right-24 h-[56vh] w-[48vw] rounded-full bg-violet-200/50 dark:bg-sky-500/15 blur-3xl" />
        <div className="absolute -bottom-24 left-1/4 h-[46vh] w-[48vw] rounded-full bg-rose-200/45 dark:bg-emerald-500/12 blur-3xl" />
        {showCover && (
          <img
            src={coverSrc!}
            alt=""
            aria-hidden="true"
            onError={() => setFailedCoverId(playingEpisode.id)}
            className="absolute inset-0 h-full w-full object-cover scale-125 blur-3xl opacity-25 dark:opacity-30 saturate-150"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-white/55 via-white/40 to-white/70 dark:from-zinc-950/60 dark:via-zinc-950/65 dark:to-zinc-950/88" />
      </div>

      <ImmersiveTopBar
        actionToast={actionToast}
        branchIdx={branchIdx}
        branchCount={episodeBranches.length}
        engineMeta={engineMeta}
        moreMenuOpen={moreMenuOpen}
        onMoreMenuOpenChange={setMoreMenuOpen}
        onCloseImmersive={closeImmersive}
        onStepBranch={handleStepBranch}
        onShare={() => void handleShare()}
        onEditBranch={handleEditBranchClick}
        onReveal={() => void handleReveal()}
        onDownload={handleDownload}
      />

      {/* PC Main Stage */}
      <div className="hidden lg:grid lg:grid-cols-12 flex-1 min-h-0 relative z-10 overflow-hidden">
        <section className="lg:col-span-7 flex flex-col min-h-0 pl-12 xl:pl-20 pr-8 pt-6 pb-4">
          <div className="shrink-0 pb-3 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-xl xl:text-2xl font-semibold tracking-tight leading-snug text-foreground break-words">
                {playingEpisode.title}
              </h2>
              <p className="text-sm text-foreground/60 mt-1 leading-relaxed break-words">
                <span>{playingEpisode.sourceAuthor || '未知来源'}</span>
                {hasOriginalTitle && (
                  <>
                    <span className="mx-2 opacity-50" aria-hidden="true">
                      ·
                    </span>
                    <span>{playingEpisode.originalTitle}</span>
                  </>
                )}
              </p>
            </div>
            <div className="inline-flex items-center rounded-full bg-foreground/[0.07] border border-foreground/[0.08] p-0.5 shrink-0 mt-0.5">
              <button
                type="button"
                onClick={() => setRightTab('lyrics')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'lyrics' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>台词</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('outline')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'outline' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                <span>提纲</span>
              </button>
            </div>
          </div>
          <div
            ref={desktopScrollRef}
            onWheel={pauseAutoScroll}
            onTouchMove={pauseAutoScroll}
            className="relative lyric-fade-mask no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-4"
          >
            <ImmersiveContentPanel
              episode={playingEpisode}
              rightTab={rightTab}
              activeSegmentIndex={activeSegmentIndex}
              segmentTimings={segmentTimings}
              mobile={false}
              onSeekTo={seekTo}
            />
          </div>
        </section>
        <div className="lg:col-span-5 relative flex items-center justify-end pointer-events-none select-none overflow-hidden">
          <SpinningVinylDisc
            coverSrc={coverSrc}
            showCover={showCover}
            title={playingEpisode.title}
            isPlaying={isPlaying}
            onCoverError={() => setFailedCoverId(playingEpisode.id)}
            sizeClassName="w-[440px] h-[440px] xl:w-[520px] xl:h-[520px] -mr-24 xl:-mr-20 -mt-8"
          />
        </div>
      </div>

      {/* H5 Mobile Stage */}
      <div className="flex lg:hidden flex-1 min-h-0 flex-col px-5 pt-2 pb-2 relative z-10 overflow-hidden">
        <SpinningVinylDisc
          coverSrc={coverSrc}
          showCover={showCover}
          title={playingEpisode.title}
          isPlaying={isPlaying}
          onCoverError={() => setFailedCoverId(playingEpisode.id)}
          sizeClassName="w-40 h-40 mx-auto"
          compact
        />
        <div className="shrink-0 text-center mt-3 mb-2 px-1">
          <h2 className="text-lg font-semibold tracking-tight leading-snug text-foreground line-clamp-2 break-words">
            {playingEpisode.title}
          </h2>
          <p className="text-xs text-foreground/60 truncate mt-1">
            {playingEpisode.sourceAuthor || '未知来源'}
            {hasOriginalTitle ? ` · ${playingEpisode.originalTitle}` : ''}
          </p>
        </div>
        <div
          ref={mobileScrollRef}
          onWheel={pauseAutoScroll}
          onTouchMove={pauseAutoScroll}
          className="relative lyric-fade-mask no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-1"
        >
          <ImmersiveContentPanel
            episode={playingEpisode}
            rightTab={rightTab}
            activeSegmentIndex={activeSegmentIndex}
            segmentTimings={segmentTimings}
            mobile
            onSeekTo={seekTo}
          />
        </div>
      </div>

      <ImmersiveControlDock
        isPlaying={isPlaying}
        autoplayBlocked={autoplayBlocked}
        currentTime={currentTime}
        duration={duration}
        safeDuration={safeDuration}
        clampedTime={clampedTime}
        speedLabel={speedLabel}
        volume={volume}
        muted={muted}
        rightTab={rightTab}
        playQueueCount={playQueue.length}
        playMode={playMode}
        onCycleSpeed={cycleSpeed}
        onSeekBy={seekBy}
        onTogglePlay={togglePlay}
        onPlayPrev={playPrev}
        onPlayNext={playNext}
        onCyclePlayMode={cyclePlayMode}
        onOpenPlayQueue={() => setPlayQueueOpen(true)}
        onToggleMute={toggleMute}
        onSeekSlider={handleSeekSlider}
        onVolumeSlider={handleVolumeSlider}
        onRightTabChange={setRightTab}
      />
    </div>
  );
}
