import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Pencil, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PodcastEpisode } from '../../types';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { shareEpisodeLink } from '../../utils/shareEpisode';
import { ImmersiveBranchPill } from './ImmersiveBranchPill';
import { ImmersiveContentPanel } from './ImmersiveContentPanel';
import { GHOST_ICON_CLS, ImmersiveControlDock } from './ImmersiveControlDock';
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
    switchEpisodeKeepingTime,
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
  const [failedCoverId, setFailedCoverId] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const desktopScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const pauseAutoScrollUntilRef = useRef<number>(0);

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
      if (e.key === 'Escape' && !playQueueOpen) {
        e.preventDefault();
        closeImmersive();
      } else if (!isTyping && e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [immersiveOpen, playQueueOpen, closeImmersive, togglePlay]);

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
    switchEpisodeKeepingTime(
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
    const ext =
      playingEpisode.audioMimeType.includes('mpeg') || playingEpisode.audioMimeType.includes('mp3')
        ? 'mp3'
        : 'wav';
    const safeTitle = playingEpisode.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
    const link = document.createElement('a');
    link.href =
      playingEpisode.audioUrl || `/api/episodes/${encodeURIComponent(playingEpisode.id)}/audio`;
    link.download = `${safeTitle || 'commutecast-episode'}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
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

      {/* Top Bar */}
      <header className="relative z-10 shrink-0 h-14 px-4 sm:px-8 flex items-center justify-between gap-2 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={closeImmersive}
          aria-label="收起至底栏"
          title="收起至底栏（Esc）"
          className={`h-9 w-9 rounded-full ${GHOST_ICON_CLS}`}
        >
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </Button>
        <div className="flex items-center gap-2 min-w-0">
          {actionToast && (
            <span className="text-xs text-emerald-700 dark:text-emerald-300 truncate max-w-[240px] sm:max-w-xs">
              {actionToast}
            </span>
          )}
          <ImmersiveBranchPill
            branchIdx={branchIdx}
            branchCount={episodeBranches.length}
            onStepBranch={handleStepBranch}
          />
          <span className="hidden sm:inline-block text-xs text-foreground/55 truncate max-w-[200px]">
            {engineMeta}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => void handleShare()}
            aria-label="分享播放链接"
            title="分享播放链接"
            className={GHOST_ICON_CLS}
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <div className="flex lg:hidden items-center gap-0.5 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleEditBranchClick}
              aria-label="编辑分支"
              className={GHOST_ICON_CLS}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleDownload}
              aria-label="下载 MP3"
              className={GHOST_ICON_CLS}
            >
              <Download className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      {/* PC Main Stage */}
      <div className="hidden lg:grid lg:grid-cols-12 flex-1 min-h-0 relative z-10 overflow-hidden">
        <section className="lg:col-span-7 flex flex-col min-h-0 pl-12 xl:pl-20 pr-8 pt-6 pb-4">
          <div className="shrink-0 pb-3">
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
            sizeClassName="w-[480px] h-[480px] xl:w-[560px] xl:h-[560px] -mr-28 xl:-mr-24 -mt-12"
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
        episode={playingEpisode}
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
        engineMeta={engineMeta}
        branchIdx={branchIdx}
        branchCount={episodeBranches.length}
        playQueueCount={playQueue.length}
        playMode={playMode}
        onCloseImmersive={closeImmersive}
        onEditBranch={handleEditBranchClick}
        onReveal={() => void handleReveal()}
        onDownload={handleDownload}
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
        onStepBranch={handleStepBranch}
      />
    </div>
  );
}
