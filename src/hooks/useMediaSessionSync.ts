import { useEffect, useRef, type RefObject } from 'react';
import type { PodcastEpisode } from '../types';
import { getEpisodeCoverSrc } from './audioPlayerUtils';

type AudioSessionType = 'auto' | 'playback';

interface AudioSessionLike {
  type?: string;
}

interface NavigatorWithAudioSession {
  audioSession?: AudioSessionLike;
}

interface MediaPositionInput {
  duration: number;
  fallbackDuration?: number;
  position: number;
  playbackRate: number;
}

export function buildMediaPositionState({
  duration,
  fallbackDuration,
  position,
  playbackRate,
}: MediaPositionInput): MediaPositionState | null {
  const safeDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : Number.isFinite(fallbackDuration) && (fallbackDuration ?? 0) > 0
        ? (fallbackDuration as number)
        : 0;
  if (safeDuration <= 0) return null;
  const safePosition = Number.isFinite(position)
    ? Math.min(Math.max(0, position), safeDuration)
    : 0;
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  return {
    duration: safeDuration,
    playbackRate: safeRate,
    position: safePosition,
  };
}

export function setAudioSessionType(
  nav: NavigatorWithAudioSession | undefined,
  type: AudioSessionType
): boolean {
  const session = nav?.audioSession;
  if (!session) return false;
  try {
    if (session.type !== type) session.type = type;
    return true;
  } catch {
    return false;
  }
}

export function useMediaSessionSync(
  playingEpisode: PodcastEpisode | null,
  audioRef: RefObject<HTMLAudioElement | null>,
  setIsPlaying: (playing: boolean) => void,
  seekBy: (delta: number) => void,
  seekTo: (sec: number) => void,
  queueControls?: {
    hasMultiple: boolean;
    onPrev: () => void;
    onNext: () => void;
  }
): void {
  const hasMultiple = Boolean(queueControls?.hasMultiple);
  const callbacksRef = useRef({
    setIsPlaying,
    seekBy,
    seekTo,
    onPrev: queueControls?.onPrev,
    onNext: queueControls?.onNext,
  });

  useEffect(() => {
    callbacksRef.current = {
      setIsPlaying,
      seekBy,
      seekTo,
      onPrev: queueControls?.onPrev,
      onNext: queueControls?.onNext,
    };
  }, [setIsPlaying, seekBy, seekTo, queueControls?.onPrev, queueControls?.onNext]);

  useEffect(() => {
    return () => {
      if (typeof navigator !== 'undefined') {
        setAudioSessionType(navigator as NavigatorWithAudioSession, 'auto');
      }
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const navWithSession = navigator as NavigatorWithAudioSession;
    const hasMediaSession = 'mediaSession' in navigator;

    if (!playingEpisode) {
      setAudioSessionType(navWithSession, 'auto');
      if (hasMediaSession) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
        try {
          navigator.mediaSession.setPositionState?.();
        } catch {
          // Ignore browsers that do not accept empty setPositionState
        }
      }
      return;
    }

    // Tell iOS Safari this is primary media playback so the physical mute switch won't silence audio
    setAudioSessionType(navWithSession, 'playback');
    if (!hasMediaSession) return;

    const coverSrc = getEpisodeCoverSrc(playingEpisode);
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: playingEpisode.title,
        artist: playingEpisode.sourceAuthor || '耳畔播客',
        album: playingEpisode.branchLabel || '耳畔播客',
        artwork: coverSrc ? [{ src: coverSrc }] : [],
      });
    }

    const syncPlaybackAndPosition = () => {
      const el = audioRef.current;
      navigator.mediaSession.playbackState = el && !el.paused && !el.ended ? 'playing' : 'paused';
      if (typeof navigator.mediaSession.setPositionState !== 'function') return;
      const posState = buildMediaPositionState({
        duration: el?.duration ?? 0,
        fallbackDuration: playingEpisode.durationSec,
        position: el?.currentTime ?? 0,
        playbackRate: el?.playbackRate ?? 1,
      });
      if (!posState) {
        try {
          navigator.mediaSession.setPositionState();
        } catch {
          // Ignore browsers that do not accept empty setPositionState
        }
        return;
      }
      try {
        navigator.mediaSession.setPositionState(posState);
      } catch {
        // Ignore transient invalid position/duration states on mobile browsers
      }
    };

    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported actions on older browsers
      }
    };

    setHandler('play', () => {
      setAudioSessionType(navWithSession, 'playback');
      const el = audioRef.current;
      if (el?.paused) void el.play().catch(() => callbacksRef.current.setIsPlaying(false));
    });
    setHandler('pause', () => audioRef.current?.pause());
    const resolveSeekOffset = (details?: MediaSessionActionDetails) =>
      typeof details?.seekOffset === 'number' &&
      Number.isFinite(details.seekOffset) &&
      details.seekOffset > 0
        ? details.seekOffset
        : 15;

    setHandler('seekbackward', (details) => {
      callbacksRef.current.seekBy(-resolveSeekOffset(details));
      syncPlaybackAndPosition();
    });
    setHandler('seekforward', (details) => {
      callbacksRef.current.seekBy(resolveSeekOffset(details));
      syncPlaybackAndPosition();
    });
    setHandler('seekto', (details) => {
      if (typeof details?.seekTime !== 'number' || !Number.isFinite(details.seekTime)) return;
      callbacksRef.current.seekTo(details.seekTime);
      syncPlaybackAndPosition();
    });
    setHandler('previoustrack', hasMultiple ? () => callbacksRef.current.onPrev?.() : null);
    setHandler('nexttrack', hasMultiple ? () => callbacksRef.current.onNext?.() : null);

    syncPlaybackAndPosition();

    const el = audioRef.current;
    const onPlay = () => {
      setAudioSessionType(navWithSession, 'playback');
      syncPlaybackAndPosition();
    };
    const syncEvents = [
      'playing',
      'pause',
      'ended',
      'loadedmetadata',
      'durationchange',
      'ratechange',
      'seeked',
    ] as const;

    if (el) {
      el.addEventListener('play', onPlay);
      for (const evt of syncEvents) el.addEventListener(evt, syncPlaybackAndPosition);
    }

    return () => {
      if (el) {
        el.removeEventListener('play', onPlay);
        for (const evt of syncEvents) el.removeEventListener(evt, syncPlaybackAndPosition);
      }
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
      setHandler('seekto', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
    };
  }, [playingEpisode, audioRef, hasMultiple]);
}
