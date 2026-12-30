import { useState } from 'react';
import {
  Headphones,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { getEpisodeCoverSrc } from '../../hooks/useAudioPlayer';
import { formatTimestamp } from '../../utils/podcastPipeline';

interface MiniPlayerBarProps {
  player: AudioPlayerController;
}

export function MiniPlayerBar({ player }: MiniPlayerBarProps) {
  const {
    playingEpisode,
    playQueue,
    isPlaying,
    currentTime,
    duration,
    playbackRate,
    volume,
    muted,
    immersiveOpen,
    activeSegment,
    setPlayQueueOpen,
    togglePlay,
    seekTo,
    seekBy,
    cycleSpeed,
    setVolume,
    toggleMute,
    openImmersive,
    closePlayer,
  } = player;

  const [failedCoverId, setFailedCoverId] = useState<string | null>(null);

  if (!playingEpisode || immersiveOpen) return null;

  const coverSrc = getEpisodeCoverSrc(playingEpisode);
  const showCover = Boolean(coverSrc && failedCoverId !== playingEpisode.id);
  const safeDuration = Math.max(duration, 0.1);
  const clampedTime = Math.min(Math.max(0, currentTime), safeDuration);
  const speedLabel = `${playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x`;

  const subtitleText = activeSegment
    ? `${activeSegment.speaker}：${activeSegment.text}`
    : playingEpisode.branchLabel || playingEpisode.sourceAuthor || playingEpisode.engineLabel;

  return (
    <div
      role="region"
      aria-label="全局迷你播放器"
      className="fixed z-40 bottom-[calc(4.25rem+0.5rem+env(safe-area-inset-bottom))] left-3 right-3 rounded-2xl border border-black/[0.08] dark:border-white/[0.12] shadow-[0_8px_28px_rgba(0,0,0,0.1)] apple-glass overflow-hidden lg:bottom-0 lg:left-60 lg:right-0 lg:rounded-none lg:border-x-0 lg:border-b-0 lg:border-t lg:border-border/70 lg:shadow-[0_-4px_24px_rgba(0,0,0,0.06)] dark:lg:shadow-[0_-4px_24px_rgba(0,0,0,0.35)]"
    >
      {/* Slim interactive top-edge progress slider */}
      <div className="w-full">
        <Slider
          min={0}
          max={safeDuration}
          step={0.1}
          value={[clampedTime]}
          aria-label="播放进度"
          onValueChange={(val) => {
            const next = Array.isArray(val) ? val[0] : val;
            if (typeof next === 'number' && Number.isFinite(next)) seekTo(next);
          }}
          className="w-full [&_[data-slot=slider-track]]:h-[3px] [&_[data-slot=slider-track]]:rounded-none [&_[data-slot=slider-thumb]]:size-2.5 [&_[data-slot=slider-thumb]]:opacity-0 hover:[&_[data-slot=slider-thumb]]:opacity-100 focus-within:[&_[data-slot=slider-thumb]]:opacity-100 [&_[data-slot=slider-thumb]]:transition-opacity"
        />
      </div>

      <div className="px-3 lg:px-6 h-14 lg:h-16 flex items-center justify-between gap-2 lg:gap-4 min-w-0">
        {/* Left: Circular spinning cover thumb + Title + Live lyric snippet */}
        <button
          type="button"
          onClick={openImmersive}
          className="flex items-center gap-2.5 lg:gap-3 min-w-0 flex-1 lg:max-w-md text-left group/meta rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title="点击展开沉浸播放"
        >
          <div className="relative h-9 w-9 lg:h-10 lg:w-10 shrink-0 rounded-full p-[2px] border border-border/80 bg-muted/60">
            <div
              className={`h-full w-full rounded-full overflow-hidden bg-gradient-to-br from-sky-500/85 via-indigo-500/85 to-rose-400/80 dark:from-indigo-600/85 dark:via-slate-800 dark:to-emerald-700/80 flex items-center justify-center animate-vinyl-spin ${
                isPlaying ? '' : '[animation-play-state:paused]'
              }`}
            >
              {showCover ? (
                <img
                  src={coverSrc!}
                  alt={playingEpisode.title}
                  onError={() => setFailedCoverId(playingEpisode.id)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Headphones className="h-4 w-4 text-white/90" aria-hidden="true" />
              )}
            </div>
            <span className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover/meta:opacity-100 transition-opacity flex items-center justify-center">
              <Maximize2 className="h-3.5 w-3.5 text-white" aria-hidden="true" />
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-medium truncate text-foreground">
                {playingEpisode.title}
              </span>
              {playingEpisode.branchLabel && (
                <span className="hidden lg:inline-block shrink-0 max-w-[120px] truncate text-xs text-muted-foreground">
                  · {playingEpisode.branchLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground truncate mt-0.5">{subtitleText}</p>
          </div>
        </button>

        {/* Center: Playback controls (PC full, H5 Play/Pause) */}
        <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => seekBy(-15)}
            aria-label="后退 15 秒"
            className="h-8 px-2 text-xs hidden lg:inline-flex text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>-15s</span>
          </Button>

          <Button
            type="button"
            variant="default"
            size="icon"
            onClick={togglePlay}
            aria-label={isPlaying ? '暂停播放' : '开始播放'}
            className="h-8 w-8 lg:h-9 lg:w-9 rounded-full shrink-0"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => seekBy(15)}
            aria-label="前进 15 秒"
            className="h-8 px-2 text-xs hidden lg:inline-flex text-muted-foreground hover:text-foreground"
          >
            <span>+15s</span>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>

          <span className="hidden xl:inline-block ml-1.5 text-xs tabular-nums text-muted-foreground">
            {formatTimestamp(currentTime)} / {formatTimestamp(duration)}
          </span>
        </div>

        {/* Right: Speed, Volume (80px guaranteed on PC), Expand, Close */}
        <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={cycleSpeed}
            aria-label={`当前倍速 ${speedLabel}`}
            className="h-8 px-2 tabular-nums text-xs hidden lg:inline-flex text-muted-foreground hover:text-foreground"
          >
            {speedLabel}
          </Button>

          <div className="hidden lg:flex items-center gap-1.5 px-1 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={toggleMute}
              aria-label={muted ? '取消静音' : '静音'}
              className="text-muted-foreground hover:text-foreground"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
            <div className="w-20 shrink-0">
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={[muted ? 0 : volume]}
                aria-label="音量调节"
                onValueChange={(val) => {
                  const next = Array.isArray(val) ? val[0] : val;
                  if (typeof next === 'number' && Number.isFinite(next)) setVolume(next);
                }}
              />
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setPlayQueueOpen(true)}
            aria-label={`待播列表（共 ${playQueue.length} 集）`}
            title="待播列表"
            className="hidden sm:inline-flex relative h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
          >
            <ListMusic className="h-4 w-4" aria-hidden="true" />
            {playQueue.length > 1 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-xs leading-none tabular-nums flex items-center justify-center">
                {playQueue.length > 99 ? '99' : playQueue.length}
              </span>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={openImmersive}
            aria-label="沉浸播放"
            title="沉浸播放"
            className="h-8 w-8 lg:w-auto lg:px-2.5 lg:gap-1.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">沉浸播放</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={closePlayer}
            aria-label="关闭播放器"
            className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
