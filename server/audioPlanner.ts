import type { AudioChunkPlan, SilenceInterval } from './types.ts';

/**
 * Parses FFmpeg `silencedetect` stderr output into structured silence intervals.
 */
export function parseSilenceDetectOutput(stderr: string): SilenceInterval[] {
  const intervals: SilenceInterval[] = [];
  let pendingStart: number | null = null;

  for (const rawLine of stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*([-\d.]+)/.exec(rawLine);
    if (startMatch) {
      const val = Number.parseFloat(startMatch[1]);
      if (Number.isFinite(val)) {
        pendingStart = Math.max(0, val);
      }
      continue;
    }

    const endMatch = /silence_end:\s*([-\d.]+)(?:\s*\|\s*silence_duration:\s*([-\d.]+))?/.exec(
      rawLine
    );
    if (endMatch) {
      const endSec = Number.parseFloat(endMatch[1]);
      const durParsed = endMatch[2] ? Number.parseFloat(endMatch[2]) : NaN;
      if (Number.isFinite(endSec)) {
        const startSec =
          pendingStart !== null
            ? pendingStart
            : Number.isFinite(durParsed)
              ? Math.max(0, endSec - durParsed)
              : endSec;
        const durationSec = Number.isFinite(durParsed)
          ? durParsed
          : Math.max(0, endSec - startSec);
        intervals.push({ startSec, endSec, durationSec });
      }
      pendingStart = null;
    }
  }

  return intervals;
}

/**
 * Plans 10-15 min (default 12 min = 720s) silence-aware audio chunks.
 * Looks for a silence interval >= minSilenceSec (0.5s) within +/- searchRadiusSec (30s) of each target boundary.
 * When no silence gap exists, falls back to an overlap of overlapSec (2.5s) so spoken words are never sliced mid-syllable.
 */
export function planSilenceAwareChunks(
  totalDurationSec: number,
  silences: SilenceInterval[],
  options?: {
    targetChunkSec?: number;
    minSilenceSec?: number;
    searchRadiusSec?: number;
    overlapSec?: number;
  }
): AudioChunkPlan[] {
  const safeTotal = Math.max(0.1, totalDurationSec);
  const targetChunkSec = Math.min(900, Math.max(2, options?.targetChunkSec ?? 720));
  const minSilenceSec = Math.max(0.1, options?.minSilenceSec ?? 0.5);
  const searchRadiusSec =
    options?.searchRadiusSec ?? Math.min(30, Math.max(1, targetChunkSec * 0.35));
  const fallbackOverlapSec =
    options?.overlapSec ?? (targetChunkSec >= 15 ? 2.5 : Math.min(2.5, targetChunkSec * 0.2));
  const minTailSec = Math.min(60, targetChunkSec * 0.2);

  if (safeTotal <= targetChunkSec + minTailSec) {
    return [
      {
        index: 0,
        startSec: 0,
        endSec: Number(safeTotal.toFixed(3)),
        durationSec: Number(safeTotal.toFixed(3)),
        cutBySilence: false,
        overlapSec: 0,
      },
    ];
  }

  const eligibleSilences = silences.filter((s) => s.durationSec >= minSilenceSec);
  const chunks: AudioChunkPlan[] = [];
  let cursor = 0;

  while (cursor < safeTotal - 0.1) {
    const remaining = safeTotal - cursor;
    if (remaining <= targetChunkSec + minTailSec) {
      chunks.push({
        index: chunks.length,
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(safeTotal.toFixed(3)),
        durationSec: Number((safeTotal - cursor).toFixed(3)),
        cutBySilence: false,
        overlapSec: chunks.length > 0 ? chunks[chunks.length - 1].overlapSec : 0,
      });
      break;
    }

    const idealCut = cursor + targetChunkSec;
    const minCut = Math.max(cursor + targetChunkSec * 0.4, idealCut - searchRadiusSec);
    const maxCut = Math.min(safeTotal - minTailSec * 0.5, idealCut + searchRadiusSec);

    let bestSilence: SilenceInterval | null = null;
    let bestScore = Infinity;

    for (const s of eligibleSilences) {
      const midpoint = (s.startSec + s.endSec) / 2;
      if (midpoint < minCut || midpoint > maxCut) continue;
      const distance = Math.abs(midpoint - idealCut) - Math.min(s.durationSec, 2.0) * 1.5;
      if (distance < bestScore) {
        bestScore = distance;
        bestSilence = s;
      }
    }

    if (bestSilence) {
      const cutAt = Number(((bestSilence.startSec + bestSilence.endSec) / 2).toFixed(3));
      chunks.push({
        index: chunks.length,
        startSec: Number(cursor.toFixed(3)),
        endSec: cutAt,
        durationSec: Number((cutAt - cursor).toFixed(3)),
        cutBySilence: true,
        overlapSec: 0,
      });
      cursor = cutAt;
    } else {
      const cutAt = Number(idealCut.toFixed(3));
      const nextOverlap = Number(fallbackOverlapSec.toFixed(3));
      chunks.push({
        index: chunks.length,
        startSec: Number(cursor.toFixed(3)),
        endSec: cutAt,
        durationSec: Number((cutAt - cursor).toFixed(3)),
        cutBySilence: false,
        overlapSec: nextOverlap,
      });
      cursor = Math.max(cursor + 0.5, cutAt - nextOverlap);
    }
  }

  return chunks;
}

/**
 * Deduplicates overlapping boundary text between adjacent ASR chunks when overlap fallback was used.
 */
export function deduplicateOverlapText(prevText: string, nextText: string): string {
  const prev = prevText.trim();
  const next = nextText.trim();
  if (!prev || !next) return next;

  const maxCheck = Math.min(120, prev.length, next.length);
  const tail = prev.slice(-maxCheck);

  for (let len = maxCheck; len >= 6; len--) {
    const candidate = next.slice(0, len);
    const normalizedCand = candidate.replace(/[\s，。！？,.\-—]+/g, '').toLowerCase();
    if (normalizedCand.length < 4) continue;
    const tailSlice = tail.slice(-len);
    const normalizedTail = tailSlice.replace(/[\s，。！？,.\-—]+/g, '').toLowerCase();
    if (normalizedTail === normalizedCand) {
      return next.slice(len).trimStart();
    }
  }

  return next;
}
