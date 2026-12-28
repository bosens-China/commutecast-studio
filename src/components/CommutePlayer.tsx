import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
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
import type { PodcastEpisode } from '../types';
import { formatFileSize, formatTimestamp } from '../utils/podcastPipeline';

interface CommutePlayerProps {
  episode: PodcastEpisode;
  compact?: boolean;
}

const SPEED_OPTIONS = [0.8, 1, 1.25, 1.5, 2] as const;

export function CommutePlayer({ episode, compact = false }: CommutePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [prevEpisodeId, setPrevEpisodeId] = useState(episode.id);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(episode.durationSec || 0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [volume, setVolume] = useState<number>(1);
  const [muted, setMuted] = useState(false);
  const [revealNote, setRevealNote] = useState<string | null>(null);

  if (episode.id !== prevEpisodeId) {
    setPrevEpisodeId(episode.id);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(episode.durationSec || 0);
    setRevealNote(null);
  }

  const blobUrl = useMemo(() => {
    if (episode.audioUrl) return null;
    if (!episode.audioBlob) return null;
    return URL.createObjectURL(episode.audioBlob);
  }, [episode.audioUrl, episode.audioBlob]);

  const audioSrc = episode.audioUrl || blobUrl || `/api/episodes/${encodeURIComponent(episode.id)}/audio`;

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
  const progressPct = Math.min(100, (currentTime / safeDuration) * 100);
  const formatExt = episode.audioMimeType.includes('mpeg') || episode.audioMimeType.includes('mp3') ? 'MP3' : 'WAV';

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
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-base truncate">{episode.title}</CardTitle>
          <CardDescription className="text-xs flex flex-wrap items-center gap-1.5">
            <span>{episode.engineLabel}</span>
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

        <div className="flex items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleRevealInFolder()}>
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            在文件夹中显示
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            下载 {formatExt}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={safeDuration}
            step={0.1}
            value={currentTime}
            aria-label="音频播放进度"
            onChange={(e) => handleScrub(Number(e.target.value))}
            className="w-full studio-range"
            style={{
              background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${progressPct}%, var(--muted) ${progressPct}%, var(--muted) 100%)`,
              borderRadius: '999px',
              height: '6px',
            }}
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
            className="h-10 font-mono tabular-nums text-xs"
          >
            {playbackRate.toFixed(playbackRate % 1 === 0 ? 1 : 2)}x
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => seekBy(-15)}
              aria-label="后退 15 秒"
              className="h-10"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              -15s
            </Button>

            <Button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? '暂停播放' : '开始播放'}
              className="h-11 px-5"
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
              className="h-10"
            >
              +15s
              <RotateCw className="h-4 w-4" aria-hidden="true" />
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
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="音量调节"
              onChange={(e) => {
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && muted) setMuted(false);
              }}
              className="w-20 studio-range"
            />
            <span className="text-xs font-mono tabular-nums text-muted-foreground w-9 text-right shrink-0">
              {muted || volume === 0 ? '静音' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>
      </CardContent>

      {!compact && episode.outline.length > 0 && (
        <CardFooter className="flex-col items-start gap-1.5">
          <p className="text-xs font-medium text-muted-foreground">本期核心看点</p>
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
