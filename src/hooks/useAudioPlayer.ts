import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PodcastEpisode, ScriptSegment } from '../types';

const PLAYBACK_RATES = [0.8, 1, 1.25, 1.5, 2] as const;
type PlaybackRate = (typeof PLAYBACK_RATES)[number];

interface SegmentTiming {
  startSec: number;
  endSec: number;
}

export function getEpisodeCoverSrc(episode: PodcastEpisode | null | undefined): string | null {
  if (!episode) return null;
  if (episode.coverUrl) return episode.coverUrl;
  if (episode.coverPath) return `/api/episodes/${encodeURIComponent(episode.id)}/cover`;
  return null;
}

function getEpisodeAudioSrc(episode: PodcastEpisode, blobUrl: string | null): string {
  return episode.audioUrl || blobUrl || `/api/episodes/${encodeURIComponent(episode.id)}/audio`;
}

/**
 * Computes startSec/endSec for every segment.
 * Prefers exact timestamps from synthesis; falls back to proportional char-length timing for legacy episodes.
 */
function computeSegmentTimings(
  segments: ScriptSegment[],
  totalDurationSec: number
): SegmentTiming[] {
  if (segments.length === 0) return [];
  const hasExact = segments.every(
    (s) =>
      typeof s.startSec === 'number' &&
      typeof s.endSec === 'number' &&
      Number.isFinite(s.startSec) &&
      Number.isFinite(s.endSec) &&
      s.endSec >= s.startSec
  );
  if (hasExact) {
    return segments.map((s) => ({ startSec: s.startSec as number, endSec: s.endSec as number }));
  }

  const safeTotal = Math.max(totalDurationSec, 0.1);
  const weights = segments.map((s) => Math.max(1, s.text.trim().length));
  const weightSum = weights.reduce((sum, w) => sum + w, 0) || 1;
  let cursor = 0;
  return weights.map((w, idx) => {
    const startSec = cursor;
    const endSec = idx === weights.length - 1 ? safeTotal : cursor + (w / weightSum) * safeTotal;
    cursor = endSec;
    return { startSec, endSec };
  });
}

function findActiveSegmentIndex(timings: SegmentTiming[], currentTime: number): number {
  if (timings.length === 0) return -1;
  if (currentTime <= timings[0].startSec) return 0;
  let lastStarted = 0;
  for (let i = 0; i < timings.length; i++) {
    const { startSec, endSec } = timings[i];
    if (currentTime >= startSec - 0.08 && currentTime <= endSec + 0.05) return i;
    if (currentTime >= startSec - 0.08) lastStarted = i;
  }
  return lastStarted;
}

export interface AudioPlayerController {
  playingEpisode: PodcastEpisode | null;
  episodeBranches: PodcastEpisode[];
  isPlaying: boolean;
  autoplayBlocked: boolean;
  currentTime: number;
  duration: number;
  playbackRate: PlaybackRate;
  volume: number;
  muted: boolean;
  immersiveOpen: boolean;
  segmentTimings: SegmentTiming[];
  activeSegmentIndex: number;
  activeSegment: ScriptSegment | null;
  playEpisode: (ep: PodcastEpisode, options?: { openImmersive?: boolean }) => void;
  switchEpisodeKeepingTime: (ep: PodcastEpisode) => void;
  togglePlay: () => void;
  seekTo: (sec: number) => void;
  seekBy: (delta: number) => void;
  cycleSpeed: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  openImmersive: () => void;
  closeImmersive: () => void;
  closePlayer: () => void;
}

export function useAudioPlayer(episodes: PodcastEpisode[]): AudioPlayerController {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const pendingAutoPlayRef = useRef<boolean>(false);

  const [playingEpisodeId, setPlayingEpisodeId] = useState<string | null>(null);
  const [fallbackEpisode, setFallbackEpisode] = useState<PodcastEpisode | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<PlaybackRate>(1);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [immersiveOpen, setImmersiveOpen] = useState(false);

  const playingEpisode = useMemo(() => {
    if (!playingEpisodeId) return null;
    const live = episodes.find((e) => e.id === playingEpisodeId);
    return live ?? (fallbackEpisode?.id === playingEpisodeId ? fallbackEpisode : null);
  }, [episodes, playingEpisodeId, fallbackEpisode]);

  const episodeBranches = useMemo(() => {
    if (!playingEpisode) return [];
    const groupKey = playingEpisode.groupId || playingEpisode.id;
    const matches = episodes.filter((e) => (e.groupId || e.id) === groupKey);
    return matches.length > 0 ? [...matches].sort((a, b) => b.createdAt - a.createdAt) : [playingEpisode];
  }, [episodes, playingEpisode]);

  const blobUrl = useMemo(() => {
    if (!playingEpisode || playingEpisode.audioUrl || !playingEpisode.audioBlob) return null;
    return URL.createObjectURL(playingEpisode.audioBlob);
  }, [playingEpisode]);

  useEffect(() => () => { if (blobUrl) URL.revokeObjectURL(blobUrl); }, [blobUrl]);

  const audioSrc = useMemo(
    () => (playingEpisode ? getEpisodeAudioSrc(playingEpisode, blobUrl) : ''),
    [playingEpisode, blobUrl]
  );

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = 'metadata';
      audioRef.current = el;
    }
    return audioRef.current;
  }, []);

  useEffect(() => {
    const el = ensureAudio();
    const onTimeUpdate = () => setCurrentTime(el.currentTime || 0);
    const onDuration = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onLoadedMetadata = () => {
      onDuration();
      if (pendingSeekRef.current !== null) {
        const cap = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : pendingSeekRef.current;
        const target = Math.min(Math.max(0, pendingSeekRef.current), cap);
        el.currentTime = target;
        setCurrentTime(target);
        pendingSeekRef.current = null;
      }
      if (pendingAutoPlayRef.current) {
        pendingAutoPlayRef.current = false;
        void el.play().catch(() => {
          setIsPlaying(false);
          setAutoplayBlocked(true);
        });
      }
    };
    const onPlay = () => {
      setIsPlaying(true);
      setAutoplayBlocked(false);
    };
    const onPause = () => setIsPlaying(false);

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('durationchange', onDuration);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onPause);
    return () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('durationchange', onDuration);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onPause);
      el.pause();
      el.removeAttribute('src');
    };
  }, [ensureAudio]);

  useEffect(() => {
    const el = ensureAudio();
    if (!audioSrc) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      return;
    }
    if (el.getAttribute('src') !== audioSrc) {
      el.src = audioSrc;
      el.playbackRate = playbackRate;
      el.volume = muted ? 0 : volume;
      el.muted = muted;
      el.load();
      if (pendingAutoPlayRef.current && el.readyState >= 1) {
        if (pendingSeekRef.current !== null) {
          el.currentTime = pendingSeekRef.current;
          pendingSeekRef.current = null;
        }
        pendingAutoPlayRef.current = false;
        void el.play().catch(() => {
          setIsPlaying(false);
          setAutoplayBlocked(true);
        });
      }
    }
  }, [audioSrc, ensureAudio, playbackRate, volume, muted]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  const playEpisode = useCallback(
    (ep: PodcastEpisode, options?: { openImmersive?: boolean }) => {
      const el = ensureAudio();
      setAutoplayBlocked(false);
      if (playingEpisodeId === ep.id) {
        if (options?.openImmersive) setImmersiveOpen(true);
        if (el.paused) {
          void el.play().catch(() => {
            setIsPlaying(false);
            setAutoplayBlocked(true);
          });
        }
        return;
      }
      pendingSeekRef.current = 0;
      pendingAutoPlayRef.current = true;
      setFallbackEpisode(ep);
      setPlayingEpisodeId(ep.id);
      setCurrentTime(0);
      setDuration(ep.durationSec || 0);
      if (options?.openImmersive) setImmersiveOpen(true);
    },
    [ensureAudio, playingEpisodeId]
  );

  const switchEpisodeKeepingTime = useCallback(
    (ep: PodcastEpisode) => {
      if (playingEpisodeId === ep.id) return;
      const el = ensureAudio();
      const wasPlaying = !el.paused;
      const maxTarget = ep.durationSec > 1 ? ep.durationSec - 0.5 : currentTime;
      const targetTime = Math.max(0, Math.min(currentTime, maxTarget));
      pendingSeekRef.current = targetTime;
      pendingAutoPlayRef.current = wasPlaying;
      setFallbackEpisode(ep);
      setPlayingEpisodeId(ep.id);
      setCurrentTime(targetTime);
      setDuration(ep.durationSec || 0);
    },
    [ensureAudio, playingEpisodeId, currentTime]
  );

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !playingEpisode) return;
    if (!el.paused) el.pause();
    else void el.play().catch(() => setIsPlaying(false));
  }, [playingEpisode]);

  const seekTo = useCallback(
    (sec: number) => {
      const el = audioRef.current;
      if (!el || !playingEpisode) return;
      const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      const clamped = Math.min(Math.max(0, sec), maxDur || sec);
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [playingEpisode, duration]
  );

  const seekBy = useCallback(
    (delta: number) => {
      const el = audioRef.current;
      if (el && playingEpisode) seekTo((el.currentTime || currentTime) + delta);
    },
    [playingEpisode, currentTime, seekTo]
  );

  const cycleSpeed = useCallback(() => {
    setPlaybackRate((prev) => PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(prev) + 1) % PLAYBACK_RATES.length]);
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.min(1, Math.max(0, v));
    setVolumeState(clamped);
    if (clamped > 0) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  const openImmersive = useCallback(() => { if (playingEpisode) setImmersiveOpen(true); }, [playingEpisode]);
  const closeImmersive = useCallback(() => setImmersiveOpen(false), []);
  const closePlayer = useCallback(() => {
    pendingSeekRef.current = null;
    pendingAutoPlayRef.current = false;
    audioRef.current?.pause();
    setImmersiveOpen(false);
    setPlayingEpisodeId(null);
    setFallbackEpisode(null);
    setIsPlaying(false);
    setAutoplayBlocked(false);
    setCurrentTime(0);
    setDuration(0);
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!playingEpisode) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const coverSrc = getEpisodeCoverSrc(playingEpisode);
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: playingEpisode.title,
        artist: playingEpisode.sourceAuthor || '晨途播客工坊',
        album: playingEpisode.branchLabel || 'CommuteCast Studio',
        artwork: coverSrc ? [{ src: coverSrc }] : [],
      });
    }
    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported actions on older browsers
      }
    };
    setHandler('play', () => {
      const el = audioRef.current;
      if (el?.paused) void el.play().catch(() => setIsPlaying(false));
    });
    setHandler('pause', () => audioRef.current?.pause());
    setHandler('seekbackward', () => seekBy(-15));
    setHandler('seekforward', () => seekBy(15));
    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
    };
  }, [playingEpisode, seekBy]);

  const effectiveDuration = duration > 0 ? duration : playingEpisode?.durationSec || 0;
  const segmentTimings = useMemo(
    () => computeSegmentTimings(playingEpisode?.segments ?? [], effectiveDuration),
    [playingEpisode?.segments, effectiveDuration]
  );
  const activeSegmentIndex = useMemo(
    () => findActiveSegmentIndex(segmentTimings, currentTime),
    [segmentTimings, currentTime]
  );
  const activeSegment =
    playingEpisode && activeSegmentIndex >= 0 ? playingEpisode.segments[activeSegmentIndex] ?? null : null;

  return {
    playingEpisode, episodeBranches, isPlaying, autoplayBlocked, currentTime, duration: effectiveDuration,
    playbackRate, volume, muted, immersiveOpen, segmentTimings, activeSegmentIndex, activeSegment,
    playEpisode, switchEpisodeKeepingTime, togglePlay, seekTo, seekBy, cycleSpeed,
    setVolume, toggleMute, openImmersive, closeImmersive, closePlayer,
  };
}
