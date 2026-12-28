import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Headphones,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Slider } from '@/components/ui/slider';
import type { PodcastEpisode } from '../types';
import { getEpisodeCoverSrc } from '../hooks/useAudioPlayer';
import { formatFileSize, formatTimestamp } from '../utils/podcastPipeline';

interface CommutePlayerProps {
  episode: PodcastEpisode;
  compact?: boolean;
  onOpenImmersive?: (episode: PodcastEpisode) => void;
}

const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5, 2] as const;

export function CommutePlayer({
  episode,
  compact = false,
  onOpenImmersive,
}: CommutePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [prevEpisodeId, setPrevEpisodeId] = useState(episode.id);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(episode.durationSec || 0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [volume, setVolume] = useState<number>(1);
  const [muted, setMuted] = useState(false);
  const [revealNote, setRevealNote] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);

  if (episode.id !== prevEpisodeId) {
    setPrevEpisodeId(episode.id);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(episode.durationSec || 0);
    setRevealNote(null);
    setCoverFailed(false);
  }

  const blobUrl = useMemo(() => {
    if (episode.audioUrl) return null;
    if (!episode.audioBlob) return null;
    return URL.createObjectURL(episode.audioBlob);
  }, [episode.audioUrl, episode.audioBlob]);

  const audioSrc =
    episode.audioUrl || blobUrl || `/api/episodes/${encodeURIComponent(episode.id)}/audio`;
  const coverSrc = getEpisodeCoverSrc(episode);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const seekBy = (deltaSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    const target = Math.min(Math.max(0, el.currentTime + deltaSec), duration || el.duration || 0);
    el.currentTime = target;
    setCurrentTime(target);
  };

  const handleScrub = (value: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = value;
    setCurrentTime(value);
  };

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
  };

  const handleDownload = () => {
    const isMp3 = episode.audioMimeType.includes('mpeg') || episode.audioMimeType.includes('mp3');
    const ext = isMp3 ? 'mp3' : 'wav';
    const safeTitle = episode.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
    const link = document.createElement('a');
    link.href = audioSrc;
    link.download = `${safeTitle || 'commutecast-episode'}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleRevealInFolder = async () => {
    setRevealNote(null);
    try {
      const res = await fetch(`/api/episodes/${encodeURIComponent(episode.id)}/reveal`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setRevealNote(data.error || '无法在系统中定位文件');
        return;
      }
      setRevealNote('已在系统文件管理器中定位');
      window.setTimeout(() => setRevealNote(null), 2500);
    } catch {
      setRevealNote('无法在系统中定位文件');
    }
  };

  const safeDuration = Math.max(duration, 0.1);
  const clampedTime = Math.min(Math.max(0, currentTime), safeDuration);
  const formatExt =
    episode.audioMimeType.includes('mpeg') || episode.audioMimeType.includes('mp3') ? 'MP3' : 'WAV';

  return (
    <Card>
      <audio
        ref={audioRef}
        src={audioSrc}
        preload="metadata"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => setIsPlaying(false)}
      />

      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="h-11 w-16 shrink-0 rounded-md overflow-hidden border border-border bg-gradient-to-br from-slate-800 via-zinc-900 to-indigo-950 flex items-center justify-center">
            {coverSrc && !coverFailed ? (
              <img
                src={coverSrc}
                alt={episode.title}
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <Headphones className="h-4 w-4 text-zinc-200" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 space-y-0.5">
            <CardTitle className="text-sm sm:text-base truncate">{episode.title}</CardTitle>
            {episode.originalTitle && episode.originalTitle !== episode.title && (
              <p className="text-xs text-muted-foreground truncate">{episode.originalTitle}</p>
            )}
            <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
              <span>{episode.branchLabel || episode.engineLabel}</span>
              <span aria-hidden="true">·</span>
              <span>角色：{episode.speakers.join('、')}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatFileSize(episode.byteSize)}</span>
              {revealNote && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-600">{revealNote}</span>
                </>
              )}
            </CardDescription>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onOpenImmersive && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8"
              onClick={() => {
                if (audioRef.current && !audioRef.current.paused) {
                  audioRef.current.pause();
                  setIsPlaying(false);
                }
                onOpenImmersive(episode);
              }}
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              沉浸播放
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => void handleRevealInFolder()}
            aria-label="在文件夹中定位"
            title="在文件夹中定位"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleDownload}
            aria-label={`下载 ${formatExt}`}
            title={`下载 ${formatExt}`}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3.5">
        <div className="space-y-2">
          <Slider
            min={0}
            max={safeDuration}
            step={0.1}
            value={[clampedTime]}
            aria-label="音频播放进度"
            onValueChange={(val) => {
              const next = Array.isArray(val) ? val[0] : val;
              if (typeof next === 'number' && Number.isFinite(next)) handleScrub(next);
            }}
            className="w-full [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-thumb]]:size-3.5"
          />
          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-muted-foreground">
            <span>{formatTimestamp(currentTime)}</span>
            <span>{formatTimestamp(duration)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={cycleSpeed}
            aria-label={`当前倍速 ${playbackRate}x，点击切换`}
            className="h-8 px-2.5 font-mono tabular-nums text-xs"
          >
            {playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => seekBy(-15)}
              aria-label="后退 15 秒"
              className="h-8 px-2.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              -15s
            </Button>

            <Button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? '暂停播放' : '开始播放'}
              className="h-9 px-4"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  暂停
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  播放播客
                </>
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => seekBy(15)}
              aria-label="前进 15 秒"
              className="h-8 px-2.5 text-xs"
            >
              +15s
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? '取消静音' : '静音'}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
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
                  if (typeof next === 'number' && Number.isFinite(next)) {
                    setVolume(next);
                    if (next > 0 && muted) setMuted(false);
                  }
                }}
              />
            </div>
            <span className="text-xs font-mono tabular-nums text-muted-foreground w-9 text-right shrink-0">
              {muted || volume === 0 ? '静音' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>
      </CardContent>

      {!compact && episode.outline.length > 0 && (
        <CardFooter className="flex-col items-start gap-1.5">
          <p className="text-xs font-medium text-muted-foreground">本期核心提纲</p>
          <ol className="space-y-1 text-xs text-foreground/85 list-decimal list-inside">
            {episode.outline.map((item, idx) => (
              <li key={idx} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ol>
        </CardFooter>
      )}
    </Card>
  );
}
