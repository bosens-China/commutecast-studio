import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PodcastEpisode, ScriptSegment } from '../types';
import {
  PLAYBACK_RATES,
  computeSegmentTimings,
  findActiveSegmentIndex,
  getEpisodeAudioSrc,
  getEpisodeCoverSrc,
  type PlaybackRate,
  type SegmentTiming,
} from './audioPlayerUtils';
import type { PlayMode } from './playQueueUtils';
import { useMediaSessionSync } from './useMediaSessionSync';
import { usePlayQueueState } from './usePlayQueueState';

export { getEpisodeCoverSrc };

export interface PlayEpisodeOptions {
  openImmersive?: boolean;
  queue?: PodcastEpisode[];
}

export interface AudioPlayerController {
  playingEpisode: PodcastEpisode | null;
  episodeBranches: PodcastEpisode[];
  playQueue: PodcastEpisode[];
  playMode: PlayMode;
  playQueueOpen: boolean;
  setPlayQueueOpen: (open: boolean) => void;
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
  playEpisode: (ep: PodcastEpisode, options?: PlayEpisodeOptions) => void;
  addToQueue: (ep: PodcastEpisode) => boolean;
  playNext: () => void;
  playPrev: () => void;
  cyclePlayMode: () => void;
  reorderQueue: (fromIdx: number, toIdx: number) => void;
  removeFromQueue: (episodeId: string) => void;
  clearUpcomingQueue: () => void;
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

  const episodeMap = useMemo(() => new Map(episodes.map((e) => [e.id, e])), [episodes]);

  const playingEpisode = useMemo(() => {
    if (!playingEpisodeId) return null;
    const live = episodeMap.get(playingEpisodeId);
    return live ?? (fallbackEpisode?.id === playingEpisodeId ? fallbackEpisode : null);
  }, [episodeMap, playingEpisodeId, fallbackEpisode]);

  const episodeBranches = useMemo(() => {
    if (!playingEpisode) return [];
    const groupKey = playingEpisode.groupId || playingEpisode.id;
    const matches = episodes.filter((e) => (e.groupId || e.id) === groupKey);
    return matches.length > 0
      ? [...matches].sort((a, b) => b.createdAt - a.createdAt)
      : [playingEpisode];
  }, [episodes, playingEpisode]);

  const blobUrl = useMemo(() => {
    if (!playingEpisode || playingEpisode.audioUrl || !playingEpisode.audioBlob) return null;
    return URL.createObjectURL(playingEpisode.audioBlob);
  }, [playingEpisode]);

  useEffect(
    () => () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    },
    [blobUrl]
  );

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

  const startEpisodePlayback = useCallback(
    (ep: PodcastEpisode, openImm?: boolean) => {
      const el = ensureAudio();
      setAutoplayBlocked(false);
      if (playingEpisodeId === ep.id) {
        if (openImm) setImmersiveOpen(true);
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
      if (openImm) setImmersiveOpen(true);
    },
    [ensureAudio, playingEpisodeId]
  );

  const queue = usePlayQueueState({
    episodes,
    episodeMap,
    playingEpisodeId,
    playingEpisode,
    startEpisodePlayback,
  });

  const endedHandlerRef = useRef<() => void>(() => {});
  useEffect(() => {
    endedHandlerRef.current = () => {
      queue.handleTrackEnded(
        audioRef.current,
        () => setCurrentTime(0),
        () => setIsPlaying(false)
      );
    };
  }, [queue]);

  useEffect(() => {
    const el = ensureAudio();
    const onTimeUpdate = () => setCurrentTime(el.currentTime || 0);
    const onDuration = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onLoadedMetadata = () => {
      onDuration();
      if (pendingSeekRef.current !== null) {
        const cap =
          Number.isFinite(el.duration) && el.duration > 0 ? el.duration : pendingSeekRef.current;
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
    const onEnded = () => endedHandlerRef.current();

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('durationchange', onDuration);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnded);
    return () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('durationchange', onDuration);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnded);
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

  const { applyQueueForPlay, replaceQueueEntry, resetQueueState } = queue;

  const playEpisode = useCallback(
    (ep: PodcastEpisode, options?: PlayEpisodeOptions) => {
      applyQueueForPlay(ep, options?.queue);
      startEpisodePlayback(ep, options?.openImmersive);
    },
    [applyQueueForPlay, startEpisodePlayback]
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
      replaceQueueEntry(playingEpisodeId, ep);
      setFallbackEpisode(ep);
      setPlayingEpisodeId(ep.id);
      setCurrentTime(targetTime);
      setDuration(ep.durationSec || 0);
    },
    [ensureAudio, playingEpisodeId, currentTime, replaceQueueEntry]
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
    setPlaybackRate(
      (prev) => PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(prev) + 1) % PLAYBACK_RATES.length]
    );
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.min(1, Math.max(0, v));
    setVolumeState(clamped);
    if (clamped > 0) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  const openImmersive = useCallback(() => {
    if (playingEpisode) setImmersiveOpen(true);
  }, [playingEpisode]);
  const closeImmersive = useCallback(() => setImmersiveOpen(false), []);
  const closePlayer = useCallback(() => {
    pendingSeekRef.current = null;
    pendingAutoPlayRef.current = false;
    audioRef.current?.pause();
    setImmersiveOpen(false);
    resetQueueState();
    setPlayingEpisodeId(null);
    setFallbackEpisode(null);
    setIsPlaying(false);
    setAutoplayBlocked(false);
    setCurrentTime(0);
    setDuration(0);
  }, [resetQueueState]);

  useMediaSessionSync(playingEpisode, audioRef, setIsPlaying, seekBy, {
    hasMultiple: queue.playQueue.length > 1,
    onPrev: queue.playPrev,
    onNext: queue.playNext,
  });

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
    playingEpisode && activeSegmentIndex >= 0
      ? (playingEpisode.segments[activeSegmentIndex] ?? null)
      : null;

  return {
    playingEpisode,
    episodeBranches,
    playQueue: queue.playQueue,
    playMode: queue.playMode,
    playQueueOpen: queue.playQueueOpen,
    setPlayQueueOpen: queue.setPlayQueueOpen,
    isPlaying,
    autoplayBlocked,
    currentTime,
    duration: effectiveDuration,
    playbackRate,
    volume,
    muted,
    immersiveOpen,
    segmentTimings,
    activeSegmentIndex,
    activeSegment,
    playEpisode,
    addToQueue: queue.addToQueue,
    playNext: queue.playNext,
    playPrev: queue.playPrev,
    cyclePlayMode: queue.cyclePlayMode,
    reorderQueue: queue.reorderQueue,
    removeFromQueue: queue.removeFromQueue,
    clearUpcomingQueue: queue.clearUpcomingQueue,
    switchEpisodeKeepingTime,
    togglePlay,
    seekTo,
    seekBy,
    cycleSpeed,
    setVolume,
    toggleMute,
    openImmersive,
    closeImmersive,
    closePlayer,
  };
}
