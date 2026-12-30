import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import type { PlayMode } from '../../hooks/playQueueUtils';
import { formatTimestamp } from '../../utils/podcastPipeline';
import {
  ImmersiveMobileDock,
  ImmersivePlayModeButton,
  ImmersiveQueueButton,
} from './ImmersiveQueueButtons';

const SLIDER_CLS =
  '[&_[data-slot=slider-track]]:bg-foreground/15 [&_[data-slot=slider-range]]:bg-foreground [&_[data-slot=slider-thumb]]:border-foreground [&_[data-slot=slider-thumb]]:bg-background';
export const GHOST_ICON_CLS =
  'text-foreground/70 hover:text-foreground hover:bg-foreground/8 shrink-0';
const GHOST_TEXT_CLS =
  'h-8 px-2 text-xs text-foreground/75 hover:text-foreground hover:bg-foreground/8 shrink-0';

interface ImmersiveControlDockProps {
  isPlaying: boolean;
  autoplayBlocked: boolean;
  currentTime: number;
  duration: number;
  safeDuration: number;
  clampedTime: number;
  speedLabel: string;
  volume: number;
  muted: boolean;
  rightTab: 'lyrics' | 'outline';
  playQueueCount: number;
  playMode: PlayMode;
  onCycleSpeed: () => void;
  onSeekBy: (delta: number) => void;
  onTogglePlay: () => void;
  onPlayPrev: () => void;
  onPlayNext: () => void;
  onCyclePlayMode: () => void;
  onOpenPlayQueue: () => void;
  onToggleMute: () => void;
  onSeekSlider: (val: number | readonly number[]) => void;
  onVolumeSlider: (val: number | readonly number[]) => void;
  onRightTabChange: (tab: 'lyrics' | 'outline') => void;
}

export function ImmersiveControlDock({
  isPlaying,
  autoplayBlocked,
  currentTime,
  duration,
  safeDuration,
  clampedTime,
  speedLabel,
  volume,
  muted,
  rightTab,
  playQueueCount,
  playMode,
  onCycleSpeed,
  onSeekBy,
  onTogglePlay,
  onPlayPrev,
  onPlayNext,
  onCyclePlayMode,
  onOpenPlayQueue,
  onToggleMute,
  onSeekSlider,
  onVolumeSlider,
  onRightTabChange,
}: ImmersiveControlDockProps) {
  return (
    <>
      {autoplayBlocked && !isPlaying && (
        <div className="relative z-10 flex justify-center px-4 pb-2.5">
          <Button
            type="button"
            size="sm"
            onClick={onTogglePlay}
            className="rounded-full shadow-md gap-1.5 px-4"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            点击开始播放
          </Button>
        </div>
      )}

      <footer className="relative z-10 shrink-0 bg-background/40 dark:bg-zinc-950/40 backdrop-blur-xl border-t border-foreground/[0.06]">
        {/* Desktop 2-tier mainstream podcast dock */}
        <div className="hidden lg:flex flex-col gap-3 max-w-4xl mx-auto px-8 py-3.5">
          <div className="w-full flex items-center gap-3">
            <span className="text-xs tabular-nums text-foreground/55 w-11 text-right shrink-0">
              {formatTimestamp(currentTime)}
            </span>
            <Slider
              min={0}
              max={safeDuration}
              step={0.1}
              value={[clampedTime]}
              aria-label="沉浸播放进度条"
              onValueChange={onSeekSlider}
              className={`flex-1 [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-thumb]]:size-3.5 ${SLIDER_CLS}`}
            />
            <span className="text-xs tabular-nums text-foreground/55 w-11 shrink-0">
              {formatTimestamp(duration)}
            </span>
          </div>

          <div className="grid grid-cols-3 items-center gap-4">
            <div className="flex items-center justify-start gap-1.5 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCycleSpeed}
                aria-label={`当前倍速 ${speedLabel}`}
                title={`倍速 ${speedLabel}`}
                className={`tabular-nums font-medium ${GHOST_TEXT_CLS}`}
              >
                {speedLabel}
              </Button>
              <ImmersivePlayModeButton
                playMode={playMode}
                onCyclePlayMode={onCyclePlayMode}
                iconOnly
                className={GHOST_ICON_CLS}
              />
            </div>

            <div className="flex items-center justify-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={playQueueCount <= 1}
                onClick={onPlayPrev}
                aria-label="上一集"
                title="上一集"
                className={GHOST_ICON_CLS}
              >
                <SkipBack className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onSeekBy(-15)}
                aria-label="后退 15 秒"
                title="后退 15 秒"
                className={GHOST_TEXT_CLS}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>-15s</span>
              </Button>
              <Button
                type="button"
                size="icon"
                onClick={onTogglePlay}
                aria-label={isPlaying ? '暂停播放' : '开始播放'}
                className="h-11 w-11 max-sm:size-11 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shadow-md p-0 shrink-0"
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Play className="h-5 w-5 translate-x-[0.5px]" aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onSeekBy(15)}
                aria-label="前进 15 秒"
                title="前进 15 秒"
                className={GHOST_TEXT_CLS}
              >
                <span>+15s</span>
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={playQueueCount <= 1}
                onClick={onPlayNext}
                aria-label="下一集"
                title="下一集"
                className={GHOST_ICON_CLS}
              >
                <SkipForward className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="flex items-center justify-end gap-2 min-w-0">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onToggleMute}
                  aria-label={muted ? '取消静音' : '静音'}
                  title={muted ? '取消静音' : '静音'}
                  className={GHOST_ICON_CLS}
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </Button>
                <div className="w-24 shrink-0">
                  <Slider
                    min={0}
                    max={1}
                    step={0.05}
                    value={[muted ? 0 : volume]}
                    aria-label="音量调节"
                    onValueChange={onVolumeSlider}
                    className={SLIDER_CLS}
                  />
                </div>
              </div>
              <ImmersiveQueueButton
                count={playQueueCount}
                onOpenQueue={onOpenPlayQueue}
                className={GHOST_TEXT_CLS}
              />
            </div>
          </div>
        </div>

        <ImmersiveMobileDock
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          safeDuration={safeDuration}
          clampedTime={clampedTime}
          speedLabel={speedLabel}
          rightTab={rightTab}
          playQueueCount={playQueueCount}
          playMode={playMode}
          sliderClassName={SLIDER_CLS}
          ghostIconClassName={GHOST_ICON_CLS}
          ghostTextClassName={GHOST_TEXT_CLS}
          onSeekSlider={onSeekSlider}
          onSeekBy={onSeekBy}
          onTogglePlay={onTogglePlay}
          onPlayPrev={onPlayPrev}
          onPlayNext={onPlayNext}
          onCycleSpeed={onCycleSpeed}
          onCyclePlayMode={onCyclePlayMode}
          onRightTabChange={onRightTabChange}
          onOpenPlayQueue={onOpenPlayQueue}
        />
      </footer>
    </>
  );
}
