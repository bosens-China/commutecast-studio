import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, ChevronLeft, ChevronRight, Download, ExternalLink, FolderOpen,
  Headphones, ListChecks, Minimize2, Pause, Pencil, Play, RotateCcw, RotateCw,
  Volume2, VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import type { PodcastEpisode } from '../../types';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatFileSize, formatTimestamp } from '../../utils/podcastPipeline';

interface ImmersivePlayerOverlayProps {
  player: AudioPlayerController;
  onEditBranch: (episode: PodcastEpisode) => void;
}

const SLIDER_CLS =
  '[&_[data-slot=slider-track]]:bg-foreground/15 [&_[data-slot=slider-range]]:bg-foreground [&_[data-slot=slider-thumb]]:border-foreground [&_[data-slot=slider-thumb]]:bg-background';
const GHOST_ICON_CLS = 'text-foreground/70 hover:text-foreground hover:bg-foreground/8 shrink-0';
const GHOST_TEXT_CLS = 'h-8 px-2 text-xs text-foreground/75 hover:text-foreground hover:bg-foreground/8 shrink-0';

function SpinningVinylDisc({
  coverSrc, showCover, title, isPlaying, onCoverError, sizeClassName, compact = false,
}: {
  coverSrc: string | null; showCover: boolean; title: string; isPlaying: boolean;
  onCoverError: () => void; sizeClassName: string; compact?: boolean;
}) {
  return (
    <div className={`relative rounded-full shrink-0 ${sizeClassName}`} aria-hidden="true">
      <div className="absolute inset-4 rounded-full bg-gradient-to-tr from-sky-400/25 via-violet-400/20 to-rose-300/25 dark:from-indigo-500/25 dark:via-sky-500/15 dark:to-emerald-500/20 blur-2xl" />
      <div className={`relative h-full w-full rounded-full border border-white/70 dark:border-white/15 bg-white/45 dark:bg-white/[0.06] backdrop-blur-md shadow-[0_24px_70px_-14px_rgba(15,23,42,0.16)] dark:shadow-[0_28px_80px_-14px_rgba(0,0,0,0.65)] animate-vinyl-spin ${isPlaying ? '' : '[animation-play-state:paused]'}`}>
        <div className="vinyl-grooves absolute inset-2 rounded-full opacity-90" />
        <div className="absolute inset-[7%] rounded-full border border-zinc-900/[0.06] dark:border-white/[0.08]" />
        <div className="absolute inset-[12%] rounded-full border border-zinc-900/[0.04] dark:border-white/[0.06]" />
        <div className="absolute inset-[16%] rounded-full overflow-hidden ring-1 ring-black/10 dark:ring-white/15 shadow-lg">
          {showCover && coverSrc ? (
            <img src={coverSrc} alt={title} onError={onCoverError} className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-sky-500/85 via-indigo-500/85 to-rose-400/80 dark:from-indigo-600/85 dark:via-slate-800 dark:to-emerald-700/80 flex flex-col items-center justify-center gap-2 text-white/90">
              <Headphones className={compact ? 'h-7 w-7' : 'h-16 w-16'} />
              {!compact && (
                <div className="flex items-end gap-1 h-5">
                  <span className="w-1 h-2.5 rounded-full bg-white/60" />
                  <span className="w-1 h-5 rounded-full bg-white/90" />
                  <span className="w-1 h-3.5 rounded-full bg-white/75" />
                  <span className="w-1 h-4.5 rounded-full bg-white/85" />
                  <span className="w-1 h-2 rounded-full bg-white/60" />
                </div>
              )}
            </div>
          )}
        </div>
        <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/75 dark:border-white/25 bg-white/65 dark:bg-zinc-950/75 backdrop-blur-sm shadow-inner ${compact ? 'h-3.5 w-3.5' : 'h-8 w-8'}`} />
      </div>
    </div>
  );
}

export function ImmersivePlayerOverlay({ player, onEditBranch }: ImmersivePlayerOverlayProps) {
  const {
    playingEpisode, episodeBranches, isPlaying, currentTime, duration, playbackRate,
    volume, muted, immersiveOpen, segmentTimings, activeSegmentIndex,
    switchEpisodeKeepingTime, togglePlay, seekTo, seekBy, cycleSpeed, setVolume, toggleMute, closeImmersive,
  } = player;

  const [rightTab, setRightTab] = useState<'lyrics' | 'outline'>('lyrics');
  const [failedCoverId, setFailedCoverId] = useState<string | null>(null);
  const [revealToast, setRevealToast] = useState<string | null>(null);
  const desktopScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const pauseAutoScrollUntilRef = useRef<number>(0);

  useEffect(() => {
    if (!immersiveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) || target?.isContentEditable;
      if (e.key === 'Escape') { e.preventDefault(); closeImmersive(); }
      else if (!isTyping && e.code === 'Space') { e.preventDefault(); togglePlay(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [immersiveOpen, closeImmersive, togglePlay]);

  useEffect(() => {
    if (!immersiveOpen || rightTab !== 'lyrics' || activeSegmentIndex < 0) return;
    if (Date.now() < pauseAutoScrollUntilRef.current) return;
    for (const container of [desktopScrollRef.current, mobileScrollRef.current]) {
      if (!container || container.clientHeight === 0) continue;
      const activeEl = container.querySelector<HTMLElement>(`[data-lyric-idx="${activeSegmentIndex}"]`);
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
  const branchIdx = Math.max(0, episodeBranches.findIndex((b) => b.id === playingEpisode.id));
  const hasMultipleBranches = episodeBranches.length > 1;
  const speedLabel = `${playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x`;
  const engineMeta = playingEpisode.branchLabel || playingEpisode.engineLabel;
  const hasOriginalTitle = Boolean(
    playingEpisode.originalTitle && playingEpisode.originalTitle !== playingEpisode.title
  );

  const handleStepBranch = (delta: number) => {
    if (!hasMultipleBranches) return;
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
      playingEpisode.audioMimeType.includes('mpeg') || playingEpisode.audioMimeType.includes('mp3') ? 'mp3' : 'wav';
    const safeTitle = playingEpisode.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
    const link = document.createElement('a');
    link.href = playingEpisode.audioUrl || `/api/episodes/${encodeURIComponent(playingEpisode.id)}/audio`;
    link.download = `${safeTitle || 'commutecast-episode'}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };
  const handleReveal = async () => {
    setRevealToast(null);
    try {
      const res = await fetch(`/api/episodes/${encodeURIComponent(playingEpisode.id)}/reveal`, { method: 'POST' });
      setRevealToast(res.ok ? '已在文件管理器中定位' : '无法定位文件');
      window.setTimeout(() => setRevealToast(null), 2400);
    } catch {
      setRevealToast('无法定位文件');
    }
  };
  const pauseAutoScroll = () => { pauseAutoScrollUntilRef.current = Date.now() + 4000; };
  const handleEditBranchClick = () => { closeImmersive(); onEditBranch(playingEpisode); };

  const renderBranchPill = () =>
    hasMultipleBranches ? (
      <div className="inline-flex items-center gap-0.5 rounded-full bg-foreground/[0.06] border border-foreground/10 px-1.5 py-0.5 text-xs shrink-0">
        <button type="button" onClick={() => handleStepBranch(-1)} aria-label="上一分支版本" className="p-0.5 rounded-full hover:bg-foreground/10 text-foreground/75 transition-colors">
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="tabular-nums px-1 text-foreground/85 font-medium">{branchIdx + 1}/{episodeBranches.length}</span>
        <button type="button" onClick={() => handleStepBranch(1)} aria-label="下一分支版本" className="p-0.5 rounded-full hover:bg-foreground/10 text-foreground/75 transition-colors">
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    ) : null;

  const renderLyrics = (mobile: boolean) =>
    playingEpisode.segments.length === 0 ? (
      <p className="text-sm text-foreground/50 py-16">该单集暂无可同步的台词记录。</p>
    ) : (
      <div className={mobile ? 'space-y-3.5 py-[14vh]' : 'space-y-4 py-[22vh]'}>
        {playingEpisode.segments.map((seg, idx) => {
          const isActive = idx === activeSegmentIndex;
          const timing = segmentTimings[idx];
          return (
            <button
              key={seg.id || idx}
              data-lyric-idx={idx}
              type="button"
              onClick={() => { if (timing) seekTo(timing.startSec); }}
              className="group/line block w-full text-left py-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors duration-200"
            >
              <div className="flex items-center gap-2 mb-0.5">
                <span className={`text-xs font-medium transition-colors duration-200 ${isActive ? 'text-foreground/70' : 'text-foreground/35 group-hover/line:text-foreground/60'}`}>
                  {seg.speaker}
                </span>
                {timing && (
                  <span className={`text-xs tabular-nums transition-opacity duration-200 text-foreground ${isActive ? 'opacity-55' : 'opacity-0 group-hover/line:opacity-45'}`}>
                    {formatTimestamp(timing.startSec)}
                  </span>
                )}
              </div>
              <p className={`leading-relaxed break-words transition-colors duration-200 ${mobile ? (isActive ? 'text-base font-semibold text-foreground' : 'text-sm text-foreground/45 group-hover/line:text-foreground/80') : (isActive ? 'text-xl xl:text-[22px] font-semibold text-foreground' : 'text-base xl:text-lg text-foreground/45 group-hover/line:text-foreground/80')}`}>
                {seg.text}
              </p>
            </button>
          );
        })}
      </div>
    );

  const renderOutline = (mobile: boolean) => (
    <div className={mobile ? 'py-6 space-y-4' : 'py-8 space-y-5 max-w-[65ch]'}>
      {playingEpisode.outline.length > 0 ? (
        <ol className="space-y-4">
          {playingEpisode.outline.map((item, idx) => (
            <li key={idx} className={`flex items-baseline gap-3 leading-relaxed text-foreground/85 ${mobile ? 'text-sm' : 'text-base xl:text-lg'}`}>
              <span className="tabular-nums text-xs font-medium text-foreground/40 shrink-0 w-5">{idx + 1}.</span>
              <span className="break-words">{item}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-foreground/50">该单集暂无提纲摘要。</p>
      )}
      <div className="pt-4 border-t border-foreground/10 space-y-2 text-xs text-foreground/55">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{playingEpisode.speakers.join(' / ')}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatFileSize(playingEpisode.byteSize)}</span>
        </div>
        {playingEpisode.sourceUrl && (
          <a href={playingEpisode.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground/75 hover:text-foreground underline underline-offset-4 max-w-full">
            <span className="truncate">{playingEpisode.sourceUrl}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}
      </div>
    </div>
  );

  return (
    <div
      role="dialog" aria-modal="true" aria-label={`沉浸播放：${playingEpisode.title}`}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#f5f7fc] text-zinc-900 dark:bg-[#0b0d14] dark:text-zinc-50"
    >
      {/* Atmospheric ambient backdrop (adapts to Light & Dark theme) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 h-[52vh] w-[52vw] rounded-full bg-sky-200/60 dark:bg-indigo-600/20 blur-3xl" />
        <div className="absolute top-1/4 -right-24 h-[56vh] w-[48vw] rounded-full bg-violet-200/50 dark:bg-sky-500/15 blur-3xl" />
        <div className="absolute -bottom-24 left-1/4 h-[46vh] w-[48vw] rounded-full bg-rose-200/45 dark:bg-emerald-500/12 blur-3xl" />
        {showCover && (
          <img
            src={coverSrc!} alt="" aria-hidden="true"
            onError={() => setFailedCoverId(playingEpisode.id)}
            className="absolute inset-0 h-full w-full object-cover scale-125 blur-3xl opacity-25 dark:opacity-30 saturate-150"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-white/55 via-white/40 to-white/70 dark:from-zinc-950/60 dark:via-zinc-950/65 dark:to-zinc-950/88" />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 shrink-0 h-14 px-4 sm:px-8 flex items-center justify-between gap-2 min-w-0">
        <Button type="button" variant="ghost" size="icon-sm" onClick={closeImmersive} aria-label="收起至底栏" title="收起至底栏 (Esc)" className={`h-9 w-9 rounded-full ${GHOST_ICON_CLS}`}>
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </Button>
        <div className="flex items-center gap-2 min-w-0">
          {revealToast && <span className="text-xs text-emerald-700 dark:text-emerald-300 truncate">{revealToast}</span>}
          {renderBranchPill()}
          <span className="hidden sm:inline-block text-xs text-foreground/55 truncate max-w-[200px]">{engineMeta}</span>
          <div className="flex lg:hidden items-center gap-0.5 shrink-0">
            <Button type="button" variant="ghost" size="icon-sm" onClick={handleEditBranchClick} aria-label="编辑分支" className={GHOST_ICON_CLS}><Pencil className="h-3.5 w-3.5" /></Button>
            <Button type="button" variant="ghost" size="icon-sm" onClick={handleDownload} aria-label="下载 MP3" className={GHOST_ICON_CLS}><Download className="h-3.5 w-3.5" /></Button>
          </div>
        </div>
      </header>

      {/* PC Main Stage */}
      <div className="hidden lg:grid lg:grid-cols-12 flex-1 min-h-0 relative z-10 overflow-hidden">
        <section className="lg:col-span-7 flex flex-col min-h-0 pl-12 xl:pl-20 pr-8 pt-6 pb-4">
          <div className="shrink-0 pb-3">
            <h2 className="text-2xl xl:text-3xl font-semibold tracking-tight leading-snug text-foreground break-words">{playingEpisode.title}</h2>
            <p className="text-sm text-foreground/60 mt-1 leading-relaxed break-words">
              <span>{playingEpisode.sourceAuthor || '未知来源'}</span>
              {hasOriginalTitle && <><span className="mx-2 opacity-50" aria-hidden="true">·</span><span>{playingEpisode.originalTitle}</span></>}
            </p>
          </div>
          <div ref={desktopScrollRef} onWheel={pauseAutoScroll} onTouchMove={pauseAutoScroll} className="relative lyric-fade-mask no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-4">
            {rightTab === 'lyrics' ? renderLyrics(false) : renderOutline(false)}
          </div>
        </section>
        <div className="lg:col-span-5 relative flex items-center justify-end pointer-events-none select-none overflow-hidden">
          <SpinningVinylDisc
            coverSrc={coverSrc} showCover={showCover} title={playingEpisode.title} isPlaying={isPlaying}
            onCoverError={() => setFailedCoverId(playingEpisode.id)}
            sizeClassName="w-[480px] h-[480px] xl:w-[560px] xl:h-[560px] -mr-28 xl:-mr-24 -mt-12"
          />
        </div>
      </div>

      {/* H5 Mobile Stage */}
      <div className="flex lg:hidden flex-1 min-h-0 flex-col px-5 pt-2 pb-2 relative z-10 overflow-hidden">
        <SpinningVinylDisc
          coverSrc={coverSrc} showCover={showCover} title={playingEpisode.title} isPlaying={isPlaying}
          onCoverError={() => setFailedCoverId(playingEpisode.id)} sizeClassName="w-40 h-40 mx-auto" compact
        />
        <div className="shrink-0 text-center mt-3 mb-2 px-1">
          <h2 className="text-lg font-semibold tracking-tight leading-snug text-foreground line-clamp-2 break-words">{playingEpisode.title}</h2>
          <p className="text-xs text-foreground/60 truncate mt-1">
            {playingEpisode.sourceAuthor || '未知来源'}{hasOriginalTitle ? ` · ${playingEpisode.originalTitle}` : ''}
          </p>
        </div>
        <div ref={mobileScrollRef} onWheel={pauseAutoScroll} onTouchMove={pauseAutoScroll} className="relative lyric-fade-mask no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-1">
          {rightTab === 'lyrics' ? renderLyrics(true) : renderOutline(true)}
        </div>
      </div>

      {/* Floating Bottom Control Dock */}
      <footer className="relative z-10 shrink-0 bg-background/40 dark:bg-zinc-950/40 backdrop-blur-xl border-t border-foreground/[0.06]">
        {/* Desktop 3-zone row */}
        <div className="hidden lg:grid grid-cols-12 items-center gap-4 px-6 xl:px-10 py-4">
          <div className="col-span-3 flex items-center gap-2 min-w-0">
            <Button type="button" variant="ghost" size="icon-sm" onClick={closeImmersive} aria-label="收起播放器" title="收起播放器" className={GHOST_ICON_CLS}>
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            </Button>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate text-foreground">{playingEpisode.title}</p>
              <p className="text-xs truncate text-foreground/55">{playingEpisode.sourceAuthor || '未知来源'}</p>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <Button type="button" variant="ghost" size="icon-sm" onClick={handleEditBranchClick} aria-label="编辑分支" title="编辑分支" className={GHOST_ICON_CLS}><Pencil className="h-3.5 w-3.5" /></Button>
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => void handleReveal()} aria-label="打开文件夹" title="打开文件夹" className={GHOST_ICON_CLS}><FolderOpen className="h-3.5 w-3.5" /></Button>
              <Button type="button" variant="ghost" size="icon-sm" onClick={handleDownload} aria-label="下载 MP3" title="下载 MP3" className={GHOST_ICON_CLS}><Download className="h-3.5 w-3.5" /></Button>
            </div>
          </div>

          <div className="col-span-6 flex flex-col items-center gap-2">
            <div className="flex items-center justify-center gap-2.5">
              <Button type="button" variant="ghost" size="sm" onClick={cycleSpeed} aria-label={`当前倍速 ${speedLabel}`} className={`tabular-nums ${GHOST_TEXT_CLS}`}>{speedLabel}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => seekBy(-15)} aria-label="后退 15 秒" className={GHOST_TEXT_CLS}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />-15s</Button>
              <Button type="button" size="icon" onClick={togglePlay} aria-label={isPlaying ? '暂停播放' : '开始播放'} className="h-10 w-10 max-sm:size-10 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shadow-md p-0">
                {isPlaying ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4 translate-x-[0.5px]" aria-hidden="true" />}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => seekBy(15)} aria-label="前进 15 秒" className={GHOST_TEXT_CLS}>+15s<RotateCw className="h-3.5 w-3.5" aria-hidden="true" /></Button>
              <div className="flex items-center gap-1.5 pl-1">
                <Button type="button" variant="ghost" size="icon-sm" onClick={toggleMute} aria-label={muted ? '取消静音' : '静音'} className={GHOST_ICON_CLS}>
                  {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </Button>
                <div className="w-20 shrink-0">
                  <Slider min={0} max={1} step={0.05} value={[muted ? 0 : volume]} aria-label="音量调节" onValueChange={handleVolumeSlider} className={SLIDER_CLS} />
                </div>
              </div>
            </div>
            <div className="w-full max-w-xl flex items-center gap-3">
              <span className="text-xs tabular-nums text-foreground/55 w-11 text-right shrink-0">{formatTimestamp(currentTime)}</span>
              <Slider min={0} max={safeDuration} step={0.1} value={[clampedTime]} aria-label="沉浸播放进度条" onValueChange={handleSeekSlider} className={`flex-1 [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-thumb]]:size-3.5 ${SLIDER_CLS}`} />
              <span className="text-xs tabular-nums text-foreground/55 w-11 shrink-0">{formatTimestamp(duration)}</span>
            </div>
          </div>

          <div className="col-span-3 flex items-center justify-end gap-1.5 min-w-0">
            <div className="inline-flex items-center rounded-full bg-foreground/[0.07] border border-foreground/[0.08] p-0.5 shrink-0">
              <button type="button" onClick={() => setRightTab('lyrics')} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'lyrics' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}>
                <span>词</span><span>台词</span>
              </button>
              <button type="button" onClick={() => setRightTab('outline')} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'outline' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}>
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" /><span>提纲</span>
              </button>
            </div>
            {renderBranchPill()}
            <span className="hidden xl:inline text-xs text-foreground/50 truncate max-w-[110px]">{engineMeta}</span>
          </div>
        </div>

        {/* Mobile H5 Dock */}
        <div className="flex lg:hidden flex-col gap-2 px-4 pt-2.5 pb-4">
          <div className="space-y-1">
            <Slider min={0} max={safeDuration} step={0.1} value={[clampedTime]} aria-label="沉浸播放进度条" onValueChange={handleSeekSlider} className={`w-full [&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-thumb]]:size-3 ${SLIDER_CLS}`} />
            <div className="flex items-center justify-between text-xs tabular-nums text-foreground/55">
              <span>{formatTimestamp(currentTime)}</span>
              <span>{formatTimestamp(duration)}</span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={cycleSpeed} aria-label={`当前倍速 ${speedLabel}`} className={`tabular-nums ${GHOST_TEXT_CLS}`}>{speedLabel}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => seekBy(-15)} aria-label="后退 15 秒" className={GHOST_TEXT_CLS}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />-15s</Button>
            <Button type="button" size="icon" onClick={togglePlay} aria-label={isPlaying ? '暂停播放' : '开始播放'} className="h-11 w-11 max-sm:size-11 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shadow-md p-0 shrink-0">
              {isPlaying ? <Pause className="h-4.5 w-4.5" aria-hidden="true" /> : <Play className="h-4.5 w-4.5 translate-x-[0.5px]" aria-hidden="true" />}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => seekBy(15)} aria-label="前进 15 秒" className={GHOST_TEXT_CLS}>+15s<RotateCw className="h-3.5 w-3.5" aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRightTab((t) => (t === 'lyrics' ? 'outline' : 'lyrics'))} aria-label={rightTab === 'lyrics' ? '切换至核心提纲' : '切换至同步台词'} className="h-8 px-2.5 text-xs font-medium rounded-full bg-foreground/[0.07] text-foreground/80 hover:text-foreground hover:bg-foreground/12 shrink-0">
              {rightTab === 'lyrics' ? '词' : '提纲'}
            </Button>
          </div>
        </div>
      </footer>
    </div>
  );
}
