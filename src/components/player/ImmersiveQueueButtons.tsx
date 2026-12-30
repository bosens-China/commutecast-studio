import {
  ArrowRight,
  FileText,
  ListChecks,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { PLAY_MODE_LABELS, type PlayMode } from '../../hooks/playQueueUtils';
import { formatTimestamp } from '../../utils/podcastPipeline';

interface ImmersivePlayModeButtonProps {
  playMode: PlayMode;
  onCyclePlayMode: () => void;
  iconOnly?: boolean;
  className?: string;
}

export function ImmersivePlayModeButton({
  playMode,
  onCyclePlayMode,
  iconOnly = false,
  className,
}: ImmersivePlayModeButtonProps) {
  const info = PLAY_MODE_LABELS[playMode];
  const Icon = playMode === 'loop-one' ? Repeat1 : playMode === 'loop-all' ? Repeat : ArrowRight;

  return (
    <Button
      type="button"
      variant="ghost"
      size={iconOnly ? 'icon-sm' : 'sm'}
      onClick={onCyclePlayMode}
      aria-label={`播放模式：${info.label}，点击切换`}
      title={`播放模式：${info.label}`}
      className={className}
    >
      <Icon className={iconOnly ? 'h-4 w-4' : 'h-3.5 w-3.5'} aria-hidden="true" />
      {!iconOnly && <span>{info.shortLabel}</span>}
    </Button>
  );
}

interface ImmersiveQueueButtonProps {
  count: number;
  onOpenQueue: () => void;
  className?: string;
}

export function ImmersiveQueueButton({ count, onOpenQueue, className }: ImmersiveQueueButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onOpenQueue}
      aria-label={`打开待播列表（共 ${count} 集）`}
      title="待播列表"
      className={className}
    >
      <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="tabular-nums">{count > 1 ? `待播 ${count}` : '待播'}</span>
    </Button>
  );
}

interface ImmersiveMobileDockProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  safeDuration: number;
  clampedTime: number;
  speedLabel: string;
  rightTab: 'lyrics' | 'outline';
  playQueueCount: number;
  playMode: PlayMode;
  sliderClassName: string;
  ghostIconClassName: string;
  ghostTextClassName: string;
  onSeekSlider: (val: number | readonly number[]) => void;
  onSeekBy: (delta: number) => void;
  onTogglePlay: () => void;
  onPlayPrev: () => void;
  onPlayNext: () => void;
  onCycleSpeed: () => void;
  onCyclePlayMode: () => void;
  onRightTabChange: (tab: 'lyrics' | 'outline') => void;
  onOpenPlayQueue: () => void;
}

export function ImmersiveMobileDock({
  isPlaying,
  currentTime,
  duration,
  safeDuration,
  clampedTime,
  speedLabel,
  rightTab,
  playQueueCount,
  playMode,
  sliderClassName,
  ghostIconClassName,
  ghostTextClassName,
  onSeekSlider,
  onSeekBy,
  onTogglePlay,
  onPlayPrev,
  onPlayNext,
  onCycleSpeed,
  onCyclePlayMode,
  onRightTabChange,
  onOpenPlayQueue,
}: ImmersiveMobileDockProps) {
  return (
    <div className="flex lg:hidden flex-col gap-2 px-4 pt-2.5 pb-4">
      <div className="flex flex-col gap-1">
        <Slider
          min={0}
          max={safeDuration}
          step={0.1}
          value={[clampedTime]}
          aria-label="沉浸播放进度条"
          onValueChange={onSeekSlider}
          className={`w-full [&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-thumb]]:size-3 ${sliderClassName}`}
        />
        <div className="flex items-center justify-between text-xs tabular-nums text-foreground/55">
          <span>{formatTimestamp(currentTime)}</span>
          <span>{formatTimestamp(duration)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={playQueueCount <= 1}
          onClick={onPlayPrev}
          aria-label="上一集"
          className={ghostIconClassName}
        >
          <SkipBack className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSeekBy(-15)}
          aria-label="后退 15 秒"
          className={ghostTextClassName}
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
            <Pause className="h-4.5 w-4.5" aria-hidden="true" />
          ) : (
            <Play className="h-4.5 w-4.5 translate-x-[0.5px]" aria-hidden="true" />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSeekBy(15)}
          aria-label="前进 15 秒"
          className={ghostTextClassName}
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
          className={ghostIconClassName}
        >
          <SkipForward className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex items-center justify-between gap-1 pt-0.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCycleSpeed}
          aria-label={`当前倍速 ${speedLabel}`}
          className={`tabular-nums ${ghostTextClassName}`}
        >
          {speedLabel}
        </Button>
        <ImmersivePlayModeButton
          playMode={playMode}
          onCyclePlayMode={onCyclePlayMode}
          className={ghostTextClassName}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onRightTabChange(rightTab === 'lyrics' ? 'outline' : 'lyrics')}
          aria-label={rightTab === 'lyrics' ? '切换至核心提纲' : '切换至同步台词'}
          className="h-8 px-2.5 text-xs font-normal rounded-full border border-foreground/15 bg-transparent text-foreground/75 hover:text-foreground hover:bg-foreground/[0.06] shrink-0"
        >
          {rightTab === 'lyrics' ? (
            <>
              <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
              <span>看提纲</span>
            </>
          ) : (
            <>
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>看台词</span>
            </>
          )}
        </Button>
        <ImmersiveQueueButton
          count={playQueueCount}
          onOpenQueue={onOpenPlayQueue}
          className={ghostTextClassName}
        />
      </div>
    </div>
  );
}
