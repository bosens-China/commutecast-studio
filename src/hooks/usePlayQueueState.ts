import { useCallback, useMemo, useState } from 'react';
import type { PodcastEpisode } from '../types';
import {
  PLAY_MODES,
  collectSeriesPlayQueue,
  dedupeEpisodesById,
  reorderQueueItems,
  type PlayMode,
} from './playQueueUtils';

interface UsePlayQueueParams {
  episodes: PodcastEpisode[];
  episodeMap: Map<string, PodcastEpisode>;
  playingEpisodeId: string | null;
  playingEpisode: PodcastEpisode | null;
  startEpisodePlayback: (ep: PodcastEpisode, openImm?: boolean) => void;
}

export function usePlayQueueState({
  episodes,
  episodeMap,
  playingEpisodeId,
  playingEpisode,
  startEpisodePlayback,
}: UsePlayQueueParams) {
  const [rawQueue, setRawQueue] = useState<PodcastEpisode[]>([]);
  const [playMode, setPlayMode] = useState<PlayMode>('sequence');
  const [playQueueOpen, setPlayQueueOpen] = useState(false);

  const playQueue = useMemo(
    () => rawQueue.map((item) => episodeMap.get(item.id) ?? item),
    [rawQueue, episodeMap]
  );

  const applyQueueForPlay = useCallback(
    (ep: PodcastEpisode, explicitQueue?: PodcastEpisode[]) => {
      if (explicitQueue && explicitQueue.length > 0) {
        const deduped = dedupeEpisodesById(explicitQueue);
        setRawQueue(deduped.some((i) => i.id === ep.id) ? deduped : [ep, ...deduped]);
        return;
      }
      if (ep.projectId) {
        const seriesQueue = collectSeriesPlayQueue(ep, episodes);
        if (seriesQueue.length >= 2) {
          setRawQueue(seriesQueue);
          return;
        }
      }
      setRawQueue((prev) => (prev.some((i) => i.id === ep.id) ? prev : [ep]));
    },
    [episodes]
  );

  const addToQueue = useCallback(
    (ep: PodcastEpisode): boolean => {
      if (rawQueue.some((item) => item.id === ep.id)) return false;
      if (!playingEpisode) {
        setRawQueue([ep]);
        startEpisodePlayback(ep);
        return true;
      }
      setRawQueue((prev) => {
        if (prev.some((item) => item.id === ep.id)) return prev;
        if (prev.length === 0 && playingEpisode.id !== ep.id) {
          return [playingEpisode, ep];
        }
        return [...prev, ep];
      });
      return true;
    },
    [rawQueue, playingEpisode, startEpisodePlayback]
  );

  const playNext = useCallback(() => {
    if (playQueue.length <= 1) return;
    const idx = playQueue.findIndex((item) => item.id === playingEpisodeId);
    const nextIdx = idx < 0 ? 0 : (idx + 1) % playQueue.length;
    startEpisodePlayback(playQueue[nextIdx]);
  }, [playQueue, playingEpisodeId, startEpisodePlayback]);

  const playPrev = useCallback(() => {
    if (playQueue.length <= 1) return;
    const idx = playQueue.findIndex((item) => item.id === playingEpisodeId);
    const prevIdx = idx <= 0 ? playQueue.length - 1 : idx - 1;
    startEpisodePlayback(playQueue[prevIdx]);
  }, [playQueue, playingEpisodeId, startEpisodePlayback]);

  const cyclePlayMode = useCallback(() => {
    setPlayMode((prev) => PLAY_MODES[(PLAY_MODES.indexOf(prev) + 1) % PLAY_MODES.length]);
  }, []);

  const reorderQueue = useCallback((fromIdx: number, toIdx: number) => {
    setRawQueue((prev) => reorderQueueItems(prev, fromIdx, toIdx));
  }, []);

  const removeFromQueue = useCallback((episodeId: string) => {
    setRawQueue((prev) => prev.filter((item) => item.id !== episodeId));
  }, []);

  const clearUpcomingQueue = useCallback(() => {
    setRawQueue((prev) => {
      if (!playingEpisodeId) return [];
      const current = prev.find((item) => item.id === playingEpisodeId) ?? playingEpisode;
      return current ? [current] : [];
    });
  }, [playingEpisodeId, playingEpisode]);

  const replaceQueueEntry = useCallback((oldId: string | null, nextEp: PodcastEpisode) => {
    if (!oldId) return;
    setRawQueue((prev) =>
      dedupeEpisodesById(prev.map((item) => (item.id === oldId ? nextEp : item)))
    );
  }, []);

  const handleTrackEnded = useCallback(
    (audioEl: HTMLAudioElement | null, onReplayStart: () => void, onStop: () => void) => {
      if (playMode === 'loop-one') {
        if (audioEl) {
          audioEl.currentTime = 0;
          onReplayStart();
          void audioEl.play().catch(onStop);
        }
        return;
      }
      const idx = playQueue.findIndex((item) => item.id === playingEpisodeId);
      if (playQueue.length > 1 && idx >= 0) {
        if (idx + 1 < playQueue.length) {
          startEpisodePlayback(playQueue[idx + 1]);
          return;
        }
        if (playMode === 'loop-all') {
          startEpisodePlayback(playQueue[0]);
          return;
        }
      } else if (playMode === 'loop-all' && audioEl && playingEpisodeId) {
        audioEl.currentTime = 0;
        onReplayStart();
        void audioEl.play().catch(onStop);
        return;
      }
      onStop();
    },
    [playMode, playQueue, playingEpisodeId, startEpisodePlayback]
  );

  const resetQueueState = useCallback(() => {
    setPlayQueueOpen(false);
    setRawQueue([]);
  }, []);

  return {
    playQueue,
    playMode,
    playQueueOpen,
    setPlayQueueOpen,
    applyQueueForPlay,
    addToQueue,
    playNext,
    playPrev,
    cyclePlayMode,
    reorderQueue,
    removeFromQueue,
    clearUpcomingQueue,
    replaceQueueEntry,
    handleTrackEnded,
    resetQueueState,
  };
}
