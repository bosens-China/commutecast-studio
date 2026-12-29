import type { TranscriptLine } from '../types.ts';
import { estimateTextTokens } from '../usage.ts';
import { formatTimestamp } from '../windowing.ts';

export interface TimestampedTranscriptOptions {
  anchorIntervalSec?: number;
  maxCharsPerBlock?: number;
}

export interface TranscriptSliceResult {
  lines: TranscriptLine[];
  timestampedText: string;
  effectiveStartSec: number;
  effectiveEndSec: number;
  charCount: number;
}

interface TranscriptSegmentBase {
  startSec: number;
  endSec: number;
  charCount: number;
  timestampedText: string;
  lines: TranscriptLine[];
}

export interface TranscriptPlanChunk extends TranscriptSegmentBase {
  index: number;
  totalChunks: number;
}

export interface ChapterTranscriptSection extends TranscriptSegmentBase {
  sectionIndex: number;
  totalSections: number;
  timeRange: string;
}

export interface GeminiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

interface TimestampedBlock {
  startSec: number;
  endSec: number;
  formatted: string;
  lines: TranscriptLine[];
}

interface InteractionUsageLike {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_cached_tokens?: number;
  cached_tokens?: number;
  cached_tokens_by_modality?: Array<{ tokens?: number }>;
  input_tokens_by_modality?: Array<{ tokens?: number }>;
  output_tokens_by_modality?: Array<{ tokens?: number }>;
  promptTokenCount?: number;
  responseTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
}

export function formatTimeRange(startSec: number, endSec: number): string {
  const safeStart = Math.max(0, Math.floor(startSec));
  return `${formatTimestamp(safeStart)} - ${formatTimestamp(Math.max(safeStart, Math.ceil(endSec)))}`;
}

/** Losslessly groups non-empty subtitle lines into `[HH:MM:SS]`-anchored blocks. */
function buildTimestampedBlocks(
  lines: TranscriptLine[],
  options?: TimestampedTranscriptOptions
): TimestampedBlock[] {
  if (lines.length === 0) return [];
  const anchorIntervalSec = options?.anchorIntervalSec ?? 15;
  const maxCharsPerBlock = options?.maxCharsPerBlock ?? 420;
  const blocks: TimestampedBlock[] = [];
  let currentLines: TranscriptLine[] = [];
  let blockStartSec = lines[0].startSec;
  let prevStartSec = lines[0].startSec;
  let currentCharLen = 0;

  const flush = () => {
    if (currentLines.length === 0) return;
    blocks.push({
      startSec: blockStartSec,
      endSec: currentLines[currentLines.length - 1].startSec,
      formatted: `[${formatTimestamp(blockStartSec)}] ${currentLines.map((l) => l.text).join(' ')}`,
      lines: currentLines,
    });
    currentLines = [];
    currentCharLen = 0;
  };

  for (const line of lines) {
    if (line.text.length === 0) continue;
    const shouldStartNew =
      currentLines.length > 0 &&
      (anchorIntervalSec <= 0 ||
        line.startSec - blockStartSec >= anchorIntervalSec ||
        line.startSec - prevStartSec >= 10 ||
        currentCharLen + line.text.length + 1 > maxCharsPerBlock);
    if (shouldStartNew) flush();
    if (currentLines.length === 0) blockStartSec = line.startSec;
    currentLines.push(line);
    currentCharLen += line.text.length + 1;
    prevStartSec = line.startSec;
  }
  flush();
  return blocks;
}

/** Formats raw transcript lines into a lossless `[HH:MM:SS]`-anchored string. */
export function buildTimestampedTranscript(
  lines: TranscriptLine[],
  options?: TimestampedTranscriptOptions
): string {
  return buildTimestampedBlocks(lines, options)
    .map((b) => b.formatted)
    .join('\n');
}

/** Extracts `[max(0, startSec - paddingSec), endSec + paddingSec]` with sparse-range fallbacks. */
export function sliceTranscriptByTimeRange(
  lines: TranscriptLine[],
  startSec: number,
  endSec: number,
  paddingSec = 30
): TranscriptSliceResult {
  const effectiveStartSec = Math.max(0, startSec - paddingSec);
  const effectiveEndSec = Math.max(effectiveStartSec, endSec + paddingSec);
  if (lines.length === 0) {
    return { lines: [], timestampedText: '', effectiveStartSec, effectiveEndSec, charCount: 0 };
  }

  let sliced = lines.filter(
    (l) => l.startSec >= effectiveStartSec && l.startSec <= effectiveEndSec
  );
  if (sliced.length === 0) {
    const wideStart = Math.max(0, startSec - 120);
    const wideEnd = Math.max(wideStart, endSec + 120);
    sliced = lines.filter((l) => l.startSec >= wideStart && l.startSec <= wideEnd);
  }
  if (sliced.length === 0) {
    const midSec = (startSec + endSec) / 2;
    let closestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const dist = Math.abs(lines[i].startSec - midSec);
      if (dist < bestDist) [bestDist, closestIdx] = [dist, i];
    }
    sliced = lines.slice(Math.max(0, closestIdx - 40), Math.min(lines.length, closestIdx + 41));
  }

  const timestampedText = buildTimestampedTranscript(sliced, { anchorIntervalSec: 15 });
  return {
    lines: sliced,
    timestampedText,
    effectiveStartSec: sliced[0]?.startSec ?? effectiveStartSec,
    effectiveEndSec: sliced[sliced.length - 1]?.startSec ?? effectiveEndSec,
    charCount: timestampedText.length,
  };
}

/** Splits ultra-long transcripts into chronological overlapping chunks for Map-Reduce planning. */
export function splitLinesIntoPlanChunks(
  lines: TranscriptLine[],
  maxCharsPerChunk = 120_000,
  overlapSec = 60
): TranscriptPlanChunk[] {
  const blocks = buildTimestampedBlocks(lines, { anchorIntervalSec: 15 });
  if (blocks.length === 0) return [];

  const safeMaxChars = Math.max(2_000, Math.floor(maxCharsPerChunk));
  const safeOverlap = Math.max(0, overlapSec);
  const rawChunks: TimestampedBlock[][] = [];

  let cursor = 0;
  while (cursor < blocks.length) {
    let charCount = 0;
    let endIdx = cursor;
    while (endIdx < blocks.length) {
      const nextLen = blocks[endIdx].formatted.length + (endIdx > cursor ? 1 : 0);
      if (endIdx > cursor && charCount + nextLen > safeMaxChars) break;
      charCount += nextLen;
      endIdx += 1;
    }
    const chunkBlocks = blocks.slice(cursor, endIdx);
    rawChunks.push(chunkBlocks);
    if (endIdx >= blocks.length) break;

    const overlapTargetSec = Math.max(0, chunkBlocks[chunkBlocks.length - 1].endSec - safeOverlap);
    let nextCursor = endIdx;
    while (nextCursor > cursor + 1 && blocks[nextCursor - 1].startSec >= overlapTargetSec) {
      nextCursor -= 1;
    }
    cursor = nextCursor;
  }

  return rawChunks.map((chunkBlocks, index) => {
    const timestampedText = chunkBlocks.map((b) => b.formatted).join('\n');
    return {
      index,
      totalChunks: rawChunks.length,
      startSec: chunkBlocks[0].startSec,
      endSec: chunkBlocks[chunkBlocks.length - 1].endSec,
      charCount: timestampedText.length,
      timestampedText,
      lines: chunkBlocks.flatMap((b) => b.lines),
    };
  });
}

const NON_SPEECH_MARKER_REGEX = /\[(?:music|applause|laughter|silence|cheering)\]|♪/i;
const SPEAKER_TURN_REGEX = /^(?:>>|[-–—]\s+|[A-Z][a-z]{1,18}:\s)/;
const SENTENCE_END_REGEX = /[.!?。！？…]["'”’)\]]*$/;

function computeMedianLineStepSec(lines: TranscriptLine[]): number {
  const steps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i].startSec - lines[i - 1].startSec;
    if (gap > 0 && gap <= 60) steps.push(gap);
  }
  if (steps.length === 0) return 0;
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length / 2)];
}

function scoreNaturalSplitBoundary(
  lines: TranscriptLine[],
  splitIdx: number,
  medianStepSec: number
): number {
  const prev = lines[splitIdx - 1];
  const curr = lines[splitIdx];
  const prevText = prev.text.trim();
  const currText = curr.text.trim();
  let score = 0;

  const prevMarker = NON_SPEECH_MARKER_REGEX.test(prevText);
  const currMarker = NON_SPEECH_MARKER_REGEX.test(currText);
  if (prevMarker && !currMarker) score += 70;
  else if (currMarker && !prevMarker) score += 58;
  if (SPEAKER_TURN_REGEX.test(currText)) score += 55;

  const gapSec = curr.startSec - prev.startSec;
  if (medianStepSec < 4) {
    if (gapSec >= 12) score += 52;
    else if (gapSec >= 8) score += 42;
    else if (gapSec >= 4) score += 32;
  } else if (gapSec >= Math.max(4, medianStepSec * 1.5)) {
    score += 42;
  }
  if (SENTENCE_END_REGEX.test(prevText)) score += 15;
  return score;
}

/**
 * Splits a chapter's lines into `sectionCount` contiguous sub-sections, snapping within ±18%
 * around each char-balanced target to the strongest natural boundary (pause >= 4s, speaker turn,
 * music/applause marker, or sentence end).
 */
export function splitChapterLinesIntoSections(
  lines: TranscriptLine[],
  sectionCount: number,
  overlapSec = 20
): ChapterTranscriptSection[] {
  const cleanLines = lines.filter((l) => l.text.length > 0);
  if (cleanLines.length === 0) return [];

  const count = Math.min(Math.max(1, Math.min(6, Math.floor(sectionCount))), cleanLines.length);
  const cumulativeChars: number[] = [];
  let totalChars = 0;
  for (const line of cleanLines) {
    totalChars += line.text.length + 1;
    cumulativeChars.push(totalChars);
  }
  const medianStepSec = computeMedianLineStepSec(cleanLines);
  const windowRadius = Math.max(120, (Math.max(1, totalChars) / count) * 0.18);

  const boundaries: number[] = [0];
  for (let k = 1; k < count; k++) {
    const target = (totalChars * k) / count;
    const prevIdx = boundaries[k - 1];
    const maxIdx = cleanLines.length - (count - k);
    let bestIdx = prevIdx + 1;
    let bestScore = -Infinity;
    let closestIdx = prevIdx + 1;
    let closestDist = Infinity;

    for (let i = prevIdx + 1; i <= maxIdx; i++) {
      const dist = Math.abs(cumulativeChars[i - 1] - target);
      if (dist < closestDist) [closestDist, closestIdx] = [dist, i];
      if (dist > windowRadius) continue;
      const score =
        scoreNaturalSplitBoundary(cleanLines, i, medianStepSec) - (dist / windowRadius) * 12;
      if (score > bestScore) [bestScore, bestIdx] = [score, i];
    }
    boundaries.push(bestScore > -Infinity ? bestIdx : closestIdx);
  }
  boundaries.push(cleanLines.length);

  const safeOverlap = Math.max(0, overlapSec);
  return Array.from({ length: count }, (_, k) => {
    const coreStart = boundaries[k];
    const coreEnd = boundaries[k + 1];
    const coreStartSec = cleanLines[coreStart].startSec;
    const coreEndSec = cleanLines[coreEnd - 1].startSec;

    let sliceStart = coreStart;
    for (
      let chars = 0;
      k > 0 && safeOverlap > 0 && sliceStart > 0 && chars < 1200;
      chars += cleanLines[sliceStart].text.length + 1
    ) {
      if (cleanLines[sliceStart - 1].startSec < coreStartSec - safeOverlap) break;
      sliceStart -= 1;
    }

    let sliceEnd = coreEnd;
    for (
      let chars = 0;
      k < count - 1 && safeOverlap > 0 && sliceEnd < cleanLines.length && chars < 1200;
      chars += cleanLines[sliceEnd - 1].text.length + 1
    ) {
      if (cleanLines[sliceEnd].startSec > coreEndSec + safeOverlap) break;
      sliceEnd += 1;
    }

    const chosen = cleanLines.slice(sliceStart, sliceEnd);
    const timestampedText = buildTimestampedTranscript(chosen, { anchorIntervalSec: 15 });
    return {
      sectionIndex: k + 1,
      totalSections: count,
      startSec: coreStartSec,
      endSec: coreEndSec,
      timeRange: formatTimeRange(coreStartSec, coreEndSec),
      charCount: timestampedText.length,
      timestampedText,
      lines: chosen,
    };
  });
}

function sumModalityTokens(items?: Array<{ tokens?: number }>): number | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const nums = items
    .map((x) => x?.tokens)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  return nums.length > 0 ? nums.reduce((s, n) => s + Math.max(0, Math.round(n)), 0) : undefined;
}

function pickFiniteTokens(...values: Array<number | undefined>): number | undefined {
  const hit = values.find(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  );
  return hit === undefined ? undefined : Math.round(hit);
}

/** Extracts real Gemini Interactions API / UsageMetadata token usage; falls back to estimates only when missing. */
export function extractInteractionUsage(
  usage: InteractionUsageLike | undefined,
  fallbackInputText: string,
  fallbackOutputText: string
): GeminiTokenUsage {
  const inputTokens =
    pickFiniteTokens(
      usage?.total_input_tokens,
      usage?.promptTokenCount,
      sumModalityTokens(usage?.input_tokens_by_modality)
    ) ?? estimateTextTokens(fallbackInputText);
  const baseOutput =
    pickFiniteTokens(
      usage?.total_output_tokens,
      usage?.responseTokenCount,
      usage?.candidatesTokenCount,
      sumModalityTokens(usage?.output_tokens_by_modality)
    ) ?? estimateTextTokens(fallbackOutputText);
  const thoughtTokens = pickFiniteTokens(usage?.total_thought_tokens) ?? 0;
  const outputTokens = baseOutput + thoughtTokens;
  const scalarCached = pickFiniteTokens(
    usage?.total_cached_tokens,
    usage?.cached_tokens,
    usage?.cachedContentTokenCount
  );
  const modalityCached = sumModalityTokens(usage?.cached_tokens_by_modality);
  const cachedTokens =
    scalarCached && scalarCached > 0 ? scalarCached : (modalityCached ?? scalarCached ?? 0);
  return { inputTokens, outputTokens, cachedTokens };
}
