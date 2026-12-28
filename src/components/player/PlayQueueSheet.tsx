import { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eraser,
  GripVertical,
  Headphones,
  ListMusic,
  Play,
  Repeat,
  Repeat1,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from 'cn';
import type { AudioPlayerController } from '../../hooks/useAudioPlayer';
import { PLAY_MODE_LABELS, type PlayMode } from '../../hooks/playQueueUtils';
import { formatTimestamp } from '../../utils/podcastPipeline';

interface PlayQueueSheetProps {
  player: AudioPlayerController;
}

function PlayModeIcon({ mode, className }: { mode: PlayMode; className?: string }) {
  if (mode === 'loop-one') return <Repeat1 className={className} aria-hidden="true" />;
  if (mode === 'loop-all') return <Repeat className={className} aria-hidden="true" />;
  return <ArrowRight className={className} aria-hidden="true" />;
}

export function PlayQueueSheet({ player }: PlayQueueSheetProps) {
  const {
    playingEpisode,
    playQueue,
    playMode,
    playQueueOpen,
    setPlayQueueOpen,
    playEpisode,
    cyclePlayMode,
    reorderQueue,
    removeFromQueue,
    clearUpcomingQueue,
  } = player;

  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const upcomingCount = playingEpisode
    ? playQueue.filter((item) => item.id !== playingEpisode.id).length
    : playQueue.length;
  const modeInfo = PLAY_MODE_LABELS[playMode];

  const handleDrop = (targetIdx: number) => {
    if (dragIdx !== null && dragIdx !== targetIdx) {
      reorderQueue(dragIdx, targetIdx);
    }
    setDragIdx(null);
    setOverIdx(null);
  };

  return (
    <Sheet open={playQueueOpen} onOpenChange={setPlayQueueOpen}>
      <SheetContent
        side="right"
        overlayClassName="z-[60]"
        className="z-[60] data-[side=right]:w-full data-[side=right]:sm:max-w-md p-0 gap-0 flex flex-col"
      >
        <SheetHeader className="border-b border-border px-4 py-3.5 pr-12 flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ListMusic className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <SheetTitle className="text-sm font-semibold tabular-nums truncate">
              待播列表（共 {playQueue.length} 集）
            </SheetTitle>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={cyclePlayMode}
              className="h-7 px-2.5 text-xs gap-1.5"
            >
              <PlayModeIcon mode={playMode} className="h-3.5 w-3.5" />
              <span>{modeInfo.label}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={upcomingCount === 0}
              onClick={clearUpcomingQueue}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              清空后续
            </Button>
          </div>
        </SheetHeader>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {playQueue.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-16 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Headphones className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-foreground">待播列表为空</p>
              <p className="text-xs text-muted-foreground max-w-[240px]">
                播放长视频系列任意章会自动载入整套章节，也可在播客库把任意单集「加入待播」。
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border" aria-label="待播单集列表">
              {playQueue.map((ep, idx) => {
                const isCurrent = playingEpisode?.id === ep.id;
                const isDropTarget = overIdx === idx && dragIdx !== null && dragIdx !== idx;
                const authorText = ep.sourceAuthor?.trim();

                return (
                  <li
                    key={ep.id}
                    draggable
                    onDragStart={(e) => {
                      setDragIdx(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (overIdx !== idx) setOverIdx(idx);
                    }}
                    onDragLeave={() => {
                      if (overIdx === idx) setOverIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDrop(idx);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setOverIdx(null);
                    }}
                    className={cn(
                      'px-3 py-2.5 flex items-center gap-2 transition-colors min-w-0',
                      isCurrent && 'bg-primary/[0.06]',
                      dragIdx === idx && 'opacity-50',
                      isDropTarget && 'border-t-2 border-t-primary'
                    )}
                  >
                    <span
                      className="hidden sm:inline-flex cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-muted-foreground shrink-0 p-0.5"
                      title="拖拽调整播放顺序"
                      aria-hidden="true"
                    >
                      <GripVertical className="h-4 w-4" />
                    </span>

                    <button
                      type="button"
                      onClick={() => playEpisode(ep, { queue: playQueue })}
                      className="flex items-start gap-2.5 min-w-0 flex-1 text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className={cn(
                          'mt-0.5 w-5 shrink-0 text-xs tabular-nums text-center',
                          isCurrent ? 'text-primary font-semibold' : 'text-muted-foreground'
                        )}
                      >
                        {isCurrent ? (
                          <Play className="h-3.5 w-3.5 mx-auto fill-current" aria-hidden="true" />
                        ) : (
                          idx + 1
                        )}
                      </span>
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span
                          className={cn(
                            'text-sm leading-snug line-clamp-2 break-words',
                            isCurrent
                              ? 'font-semibold text-foreground'
                              : 'font-medium text-foreground'
                          )}
                        >
                          {ep.title}
                        </span>
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
                          {isCurrent && (
                            <span className="text-primary font-medium shrink-0">正在播放</span>
                          )}
                          {isCurrent && <span aria-hidden="true">·</span>}
                          <span className="tabular-nums shrink-0">
                            {formatTimestamp(ep.durationSec)}
                          </span>
                          {authorText && (
                            <>
                              <span className="hidden sm:inline" aria-hidden="true">
                                ·
                              </span>
                              <span className="hidden sm:inline truncate min-w-0">
                                {authorText}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={idx === 0}
                        aria-label={`上移「${ep.title}」`}
                        title="上移"
                        onClick={() => reorderQueue(idx, idx - 1)}
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      >
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={idx === playQueue.length - 1}
                        aria-label={`下移「${ep.title}」`}
                        title="下移"
                        onClick={() => reorderQueue(idx, idx + 1)}
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={isCurrent}
                        aria-label={isCurrent ? `正在播放「${ep.title}」` : `移出「${ep.title}」`}
                        title={isCurrent ? '正在播放中，无法移出' : '移出待播'}
                        onClick={() => removeFromQueue(ep.id)}
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
