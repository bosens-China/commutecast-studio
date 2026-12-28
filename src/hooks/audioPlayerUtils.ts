import type { PodcastEpisode, ScriptSegment } from '../types';

export const PLAYBACK_RATES = [0.8, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export interface SegmentTiming {
  startSec: number;
  endSec: number;
}

export function getEpisodeCoverSrc(episode: PodcastEpisode | null | undefined): string | null {
  if (!episode) return null;
  if (episode.coverUrl) return episode.coverUrl;
  if (episode.coverPath) return `/api/episodes/${encodeURIComponent(episode.id)}/cover`;
  return null;
}

export function getEpisodeAudioSrc(episode: PodcastEpisode, blobUrl: string | null): string {
  return episode.audioUrl || blobUrl || `/api/episodes/${encodeURIComponent(episode.id)}/audio`;
}

/**
 * Computes startSec/endSec for every segment.
 * Prefers exact timestamps from synthesis; falls back to proportional char-length timing for legacy episodes.
 */
export function computeSegmentTimings(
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

export function findActiveSegmentIndex(timings: SegmentTiming[], currentTime: number): number {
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
