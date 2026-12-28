import { useEffect, type RefObject } from 'react';
import type { PodcastEpisode } from '../types';
import { getEpisodeCoverSrc } from './audioPlayerUtils';

export function useMediaSessionSync(
  playingEpisode: PodcastEpisode | null,
  audioRef: RefObject<HTMLAudioElement | null>,
  setIsPlaying: (playing: boolean) => void,
  seekBy: (delta: number) => void,
  queueControls?: {
    hasMultiple: boolean;
    onPrev: () => void;
    onNext: () => void;
  }
): void {
  const hasMultiple = Boolean(queueControls?.hasMultiple);
  const onPrev = queueControls?.onPrev;
  const onNext = queueControls?.onNext;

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
    setHandler('previoustrack', hasMultiple && onPrev ? () => onPrev() : null);
    setHandler('nexttrack', hasMultiple && onNext ? () => onNext() : null);
    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
    };
  }, [playingEpisode, audioRef, setIsPlaying, seekBy, hasMultiple, onPrev, onNext]);
}
