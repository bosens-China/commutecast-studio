import {
  Download,
  FolderOpen,
  ListChecks,
  Minimize2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import type { PodcastEpisode } from '../../types';
import { formatTimestamp } from '../../utils/podcastPipeline';
import { ImmersiveBranchPill } from './ImmersiveBranchPill';

const SLIDER_CLS =
  '[&_[data-slot=slider-track]]:bg-foreground/15 [&_[data-slot=slider-range]]:bg-foreground [&_[data-slot=slider-thumb]]:border-foreground [&_[data-slot=slider-thumb]]:bg-background';
export const GHOST_ICON_CLS =
  'text-foreground/70 hover:text-foreground hover:bg-foreground/8 shrink-0';
const GHOST_TEXT_CLS =
  'h-8 px-2 text-xs text-foreground/75 hover:text-foreground hover:bg-foreground/8 shrink-0';

interface ImmersiveControlDockProps {
  episode: PodcastEpisode;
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
  engineMeta: string;
  branchIdx: number;
  branchCount: number;
  onCloseImmersive: () => void;
  onEditBranch: () => void;
  onReveal: () => void;
  onDownload: () => void;
  onCycleSpeed: () => void;
  onSeekBy: (delta: number) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onSeekSlider: (val: number | readonly number[]) => void;
  onVolumeSlider: (val: number | readonly number[]) => void;
  onRightTabChange: (tab: 'lyrics' | 'outline') => void;
  onStepBranch: (delta: number) => void;
}

export function ImmersiveControlDock({
  episode,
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
  engineMeta,
  branchIdx,
  branchCount,
  onCloseImmersive,
  onEditBranch,
  onReveal,
  onDownload,
  onCycleSpeed,
  onSeekBy,
  onTogglePlay,
  onToggleMute,
  onSeekSlider,
  onVolumeSlider,
  onRightTabChange,
  onStepBranch,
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
        {/* Desktop 3-zone row */}
        <div className="hidden lg:grid grid-cols-12 items-center gap-4 px-6 xl:px-10 py-4">
          <div className="col-span-3 flex items-center gap-2 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onCloseImmersive}
              aria-label="收起播放器"
              title="收起播放器"
              className={GHOST_ICON_CLS}
            >
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            </Button>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate text-foreground">{episode.title}</p>
              <p className="text-xs truncate text-foreground/55">
                {episode.sourceAuthor || '未知来源'}
              </p>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onEditBranch}
                aria-label="编辑分支"
                title="编辑分支"
                className={GHOST_ICON_CLS}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onReveal}
                aria-label="打开文件夹"
                title="打开文件夹"
                className={GHOST_ICON_CLS}
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onDownload}
                aria-label="下载 MP3"
                title="下载 MP3"
                className={GHOST_ICON_CLS}
              >
                <Download className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="col-span-6 flex flex-col items-center gap-2">
            <div className="flex items-center justify-center gap-2.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCycleSpeed}
                aria-label={`当前倍速 ${speedLabel}`}
                className={`tabular-nums ${GHOST_TEXT_CLS}`}
              >
                {speedLabel}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onSeekBy(-15)}
                aria-label="后退 15 秒"
                className={GHOST_TEXT_CLS}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                -15s
              </Button>
              <Button
                type="button"
                size="icon"
                onClick={onTogglePlay}
                aria-label={isPlaying ? '暂停播放' : '开始播放'}
                className="h-10 w-10 max-sm:size-10 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shadow-md p-0"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[0.5px]" aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onSeekBy(15)}
                aria-label="前进 15 秒"
                className={GHOST_TEXT_CLS}
              >
                +15s
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <div className="flex items-center gap-1.5 pl-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onToggleMute}
                  aria-label={muted ? '取消静音' : '静音'}
                  className={GHOST_ICON_CLS}
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </Button>
                <div className="w-20 shrink-0">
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
            </div>
            <div className="w-full max-w-xl flex items-center gap-3">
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
          </div>

          <div className="col-span-3 flex items-center justify-end gap-1.5 min-w-0">
            <div className="inline-flex items-center rounded-full bg-foreground/[0.07] border border-foreground/[0.08] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onRightTabChange('lyrics')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'lyrics' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}
              >
                <span>词</span>
                <span>台词</span>
              </button>
              <button
                type="button"
                onClick={() => onRightTabChange('outline')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${rightTab === 'outline' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-foreground/65 hover:text-foreground'}`}
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                <span>提纲</span>
              </button>
            </div>
            <ImmersiveBranchPill
              branchIdx={branchIdx}
              branchCount={branchCount}
              onStepBranch={onStepBranch}
            />
            <span className="hidden xl:inline text-xs text-foreground/50 truncate max-w-[110px]">
              {engineMeta}
            </span>
          </div>
        </div>

        {/* Mobile H5 Dock */}
        <div className="flex lg:hidden flex-col gap-2 px-4 pt-2.5 pb-4">
          <div className="space-y-1">
            <Slider
              min={0}
              max={safeDuration}
              step={0.1}
              value={[clampedTime]}
              aria-label="沉浸播放进度条"
              onValueChange={onSeekSlider}
              className={`w-full [&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-thumb]]:size-3 ${SLIDER_CLS}`}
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
              size="sm"
              onClick={onCycleSpeed}
              aria-label={`当前倍速 ${speedLabel}`}
              className={`tabular-nums ${GHOST_TEXT_CLS}`}
            >
              {speedLabel}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onSeekBy(-15)}
              aria-label="后退 15 秒"
              className={GHOST_TEXT_CLS}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              -15s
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
              className={GHOST_TEXT_CLS}
            >
              +15s
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onRightTabChange(rightTab === 'lyrics' ? 'outline' : 'lyrics')}
              aria-label={rightTab === 'lyrics' ? '切换至核心提纲' : '切换至同步台词'}
              className="h-8 px-2.5 text-xs font-medium rounded-full bg-foreground/[0.07] text-foreground/80 hover:text-foreground hover:bg-foreground/12 shrink-0"
            >
              {rightTab === 'lyrics' ? '词' : '提纲'}
            </Button>
          </div>
        </div>
      </footer>
    </>
  );
}
