import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Loader2, Pause, Play } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';

const COMPACT_AUDIO_PLAY_EVENT = 'commutecast:compact-audio-play';

interface CompactAudioPlayerProps {
  src: string;
  preload?: 'none' | 'metadata' | 'auto';
  fallbackDurationSec?: number;
  ariaLabel?: string;
  meta?: ReactNode;
  className?: string;
}

function formatCompactTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return '--:--';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function readFiniteDuration(audio: HTMLAudioElement): number | null {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return audio.duration;
  }
  try {
    if (audio.seekable.length > 0) {
      const end = audio.seekable.end(audio.seekable.length - 1);
      if (Number.isFinite(end) && end > 0) return end;
    }
  } catch {
    // Ignore transient seekable errors while metadata is loading
  }
  return null;
}

export function CompactAudioPlayer({
  src,
  preload = 'metadata',
  fallbackDurationSec,
  ariaLabel,
  meta,
  className,
}: CompactAudioPlayerProps) {
  const instanceId = useId();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wantPlayRef = useRef(false);

  const [prevSrc, setPrevSrc] = useState(src);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (src !== prevSrc) {
    setPrevSrc(src);
    setIsPlaying(false);
    setIsLoading(false);
    setError(null);
    setCurrentTime(0);
    setMediaDuration(null);
  }

  const validFallback =
    typeof fallbackDurationSec === 'number' &&
    Number.isFinite(fallbackDurationSec) &&
    fallbackDurationSec > 0
      ? fallbackDurationSec
      : null;

  const baseDuration = mediaDuration ?? validFallback;
  const effectiveDuration = baseDuration !== null ? Math.max(baseDuration, currentTime) : null;
  const canSeek = effectiveDuration !== null && effectiveDuration > 0 && !error;
  const sliderMax = canSeek ? effectiveDuration : 1;
  const clampedTime = canSeek ? Math.min(Math.max(0, currentTime), sliderMax) : 0;

  const dispatchMutexPlay = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent<{ id: string }>(COMPACT_AUDIO_PLAY_EVENT, {
        detail: { id: instanceId },
      })
    );
  }, [instanceId]);

  useEffect(() => {
    const handleOtherPlay = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string }>).detail;
      if (detail?.id === instanceId) return;
      const audio = audioRef.current;
      wantPlayRef.current = false;
      if (audio && !audio.paused) {
        audio.pause();
      }
      setIsPlaying(false);
      setIsLoading(false);
    };
    window.addEventListener(COMPACT_AUDIO_PLAY_EVENT, handleOtherPlay);
    return () => window.removeEventListener(COMPACT_AUDIO_PLAY_EVENT, handleOtherPlay);
  }, [instanceId]);

  useEffect(() => {
    const audio = audioRef.current;
    wantPlayRef.current = false;

    if (audio && audio.getAttribute('src') !== src) {
      audio.src = src;
    }

    return () => {
      wantPlayRef.current = false;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
    };
  }, [src]);

  const syncDuration = useCallback((audio: HTMLAudioElement) => {
    const resolved = readFiniteDuration(audio);
    if (resolved !== null) {
      setMediaDuration(resolved);
    }
  }, []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying || isLoading || !audio.paused) {
      wantPlayRef.current = false;
      audio.pause();
      setIsPlaying(false);
      setIsLoading(false);
      return;
    }

    if (error) {
      setError(null);
      audio.src = src;
      audio.load();
    } else if (audio.ended || (mediaDuration !== null && currentTime >= mediaDuration - 0.05)) {
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore if not seekable yet
      }
      setCurrentTime(0);
    }

    wantPlayRef.current = true;
    setIsLoading(audio.readyState < 2);
    dispatchMutexPlay();

    void audio.play().catch((err: unknown) => {
      if (!wantPlayRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      wantPlayRef.current = false;
      setIsPlaying(false);
      setIsLoading(false);
      setError('音频播放失败，请点击重试');
    });
  }, [currentTime, dispatchMutexPlay, error, isLoading, isPlaying, mediaDuration, src]);

  const handleSeek = useCallback(
    (val: number | readonly number[]) => {
      const audio = audioRef.current;
      const next = Array.isArray(val) ? val[0] : val;
      if (!audio || typeof next !== 'number' || !Number.isFinite(next) || !canSeek) return;
      const clamped = Math.min(Math.max(0, next), sliderMax);
      try {
        audio.currentTime = clamped;
      } catch {
        // Ignore transient seek errors on streaming/unbuffered blobs
      }
      setCurrentTime(clamped);
    },
    [canSeek, sliderMax]
  );

  const timeLabel =
    effectiveDuration !== null
      ? `${formatCompactTime(clampedTime)} / ${formatCompactTime(effectiveDuration)}`
      : currentTime > 0
        ? `${formatCompactTime(currentTime)} / --:--`
        : '--:--';

  const buttonLabel = ariaLabel
    ? `${isPlaying ? '暂停' : '播放'} · ${ariaLabel}`
    : isPlaying
      ? '暂停播放'
      : '开始播放';

  return (
    <div
      role="group"
      aria-label={ariaLabel || '音频播放器'}
      className={cn(
        'flex items-center gap-2.5 rounded-lg border border-border/70 bg-background/90 dark:bg-muted/40 px-2.5 py-1.5 min-w-0',
        className
      )}
    >
      <audio
        ref={audioRef}
        preload={preload}
        className="hidden"
        onLoadedMetadata={(ev) => syncDuration(ev.currentTarget)}
        onDurationChange={(ev) => syncDuration(ev.currentTarget)}
        onCanPlay={(ev) => {
          syncDuration(ev.currentTarget);
          if (!wantPlayRef.current) setIsLoading(false);
        }}
        onWaiting={() => {
          if (wantPlayRef.current) setIsLoading(true);
        }}
        onPlay={() => {
          dispatchMutexPlay();
          setIsPlaying(true);
        }}
        onPlaying={(ev) => {
          syncDuration(ev.currentTarget);
          setIsLoading(false);
          setIsPlaying(true);
          setError(null);
        }}
        onPause={() => {
          wantPlayRef.current = false;
          setIsPlaying(false);
          setIsLoading(false);
        }}
        onTimeUpdate={(ev) => {
          const audio = ev.currentTarget;
          setCurrentTime(audio.currentTime);
          syncDuration(audio);
        }}
        onEnded={(ev) => {
          const audio = ev.currentTarget;
          wantPlayRef.current = false;
          setIsPlaying(false);
          setIsLoading(false);
          const resolved = readFiniteDuration(audio);
          if (resolved !== null) {
            setMediaDuration(resolved);
            setCurrentTime(resolved);
          } else if (Number.isFinite(audio.currentTime) && audio.currentTime > 0) {
            setMediaDuration(audio.currentTime);
            setCurrentTime(audio.currentTime);
          }
        }}
        onError={(ev) => {
          if (!ev.currentTarget.getAttribute('src')) return;
          wantPlayRef.current = false;
          setIsPlaying(false);
          setIsLoading(false);
          setError('音频加载失败，请点击重试');
        }}
      />

      <Button
        type="button"
        variant={isPlaying ? 'default' : 'secondary'}
        size="icon-sm"
        onClick={togglePlay}
        aria-label={buttonLabel}
        className="h-7 w-7 max-sm:h-8 max-sm:w-8 rounded-full shrink-0 p-0 hover:bg-primary hover:text-primary-foreground"
      >
        {isLoading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : isPlaying ? (
          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Play className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
        )}
      </Button>

      {error ? (
        <div
          className="flex items-center gap-1.5 min-w-0 flex-1 text-xs text-destructive"
          title={error}
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{error}</span>
        </div>
      ) : (
        <div className="min-w-0 flex-1 flex items-center">
          <Slider
            min={0}
            max={sliderMax}
            step={0.05}
            value={[clampedTime]}
            disabled={!canSeek}
            aria-label={ariaLabel ? `${ariaLabel}播放进度` : '音频播放进度'}
            onValueChange={handleSeek}
            className="w-full [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-track]]:bg-foreground/12 [&_[data-slot=slider-thumb]]:size-3 [&_[data-slot=slider-thumb]]:border-primary [&_[data-slot=slider-thumb]]:bg-background"
          />
        </div>
      )}

      {!error && (
        <span className="text-xs tabular-nums text-muted-foreground shrink-0 whitespace-nowrap">
          {timeLabel}
        </span>
      )}

      {meta !== undefined && meta !== null && (
        <span className="text-xs tabular-nums text-muted-foreground shrink-0 whitespace-nowrap border-l border-border/70 pl-2">
          {meta}
        </span>
      )}
    </div>
  );
}
