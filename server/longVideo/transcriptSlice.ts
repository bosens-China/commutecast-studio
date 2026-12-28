import type { TranscriptLine } from '../types.ts';
import { estimateTextTokens } from '../usage.ts';
import { formatTimestamp } from '../windowing.ts';

export interface TimestampedTranscriptOptions {
  /**
   * Minimum elapsed seconds before emitting a new `[HH:MM:SS]` anchor.
   * Set to `0` to anchor every single line. Default: `15`.
   */
  anchorIntervalSec?: number;
  /** Soft character budget per timestamped block when grouping lines. Default: `420`. */
  maxCharsPerBlock?: number;
}

export interface TranscriptSliceResult {
  lines: TranscriptLine[];
  timestampedText: string;
  effectiveStartSec: number;
  effectiveEndSec: number;
  charCount: number;
}

export interface TranscriptPlanChunk {
  index: number;
  totalChunks: number;
  startSec: number;
  endSec: number;
  charCount: number;
  timestampedText: string;
  lines: TranscriptLine[];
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

export function formatTimeRange(startSec: number, endSec: number): string {
  const safeStart = Math.max(0, Math.floor(startSec));
  const safeEnd = Math.max(safeStart, Math.ceil(endSec));
  return `${formatTimestamp(safeStart)} - ${formatTimestamp(safeEnd)}`;
}

/**
 * Groups consecutive subtitle lines into `[HH:MM:SS]`-anchored blocks WITHOUT deleting,
 * filtering, or mutating any spoken words (100% lossless transcript preservation).
 */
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
    const text = currentLines.map((l) => l.text).join(' ');
    const lastSec = currentLines[currentLines.length - 1].startSec;
    blocks.push({
      startSec: blockStartSec,
      endSec: lastSec,
      formatted: `[${formatTimestamp(blockStartSec)}] ${text}`,
      lines: currentLines,
    });
    currentLines = [];
    currentCharLen = 0;
  };

  for (const line of lines) {
    const isEmpty = line.text.length === 0;
    if (isEmpty) continue;

    const shouldStartNew =
      currentLines.length > 0 &&
      (anchorIntervalSec <= 0 ||
        line.startSec - blockStartSec >= anchorIntervalSec ||
        line.startSec - prevStartSec >= 10 ||
        currentCharLen + line.text.length + 1 > maxCharsPerBlock);

    if (shouldStartNew) {
      flush();
    }
    if (currentLines.length === 0) {
      blockStartSec = line.startSec;
    }
    currentLines.push(line);
    currentCharLen += line.text.length + 1;
    prevStartSec = line.startSec;
  }

  flush();
  return blocks;
}

/**
 * Formats raw transcript lines into a lossless `[HH:MM:SS]`-anchored transcript string.
 * ZERO destructive word cleaning: every non-empty `line.text` is preserved verbatim.
 */
export function buildTimestampedTranscript(
  lines: TranscriptLine[],
  options?: TimestampedTranscriptOptions
): string {
  const blocks = buildTimestampedBlocks(lines, options);
  return blocks.map((b) => b.formatted).join('\n');
}

/**
 * Extracts a lossless `[HH:MM:SS]`-anchored transcript slice covering
 * `[Math.max(0, startSec - paddingSec), endSec + paddingSec]` with fallback if sparse/empty.
 */
export function sliceTranscriptByTimeRange(
  lines: TranscriptLine[],
  startSec: number,
  endSec: number,
  paddingSec = 30
): TranscriptSliceResult {
  const effectiveStartSec = Math.max(0, startSec - paddingSec);
  const effectiveEndSec = Math.max(effectiveStartSec, endSec + paddingSec);

  if (lines.length === 0) {
    return {
      lines: [],
      timestampedText: '',
      effectiveStartSec,
      effectiveEndSec,
      charCount: 0,
    };
  }

  let sliced = lines.filter(
    (line) => line.startSec >= effectiveStartSec && line.startSec <= effectiveEndSec
  );

  // Fallback 1: widen padding to ±120s if sparse/silent interval caused empty slice
  if (sliced.length === 0) {
    const wideStart = Math.max(0, startSec - 120);
    const wideEnd = Math.max(wideStart, endSec + 120);
    sliced = lines.filter((line) => line.startSec >= wideStart && line.startSec <= wideEnd);
  }

  // Fallback 2: pick nearest neighborhood around midpoint so Chapter Writer always has context
  if (sliced.length === 0) {
    const midSec = (startSec + endSec) / 2;
    let closestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const dist = Math.abs(lines[i].startSec - midSec);
      if (dist < bestDist) {
        bestDist = dist;
        closestIdx = i;
      }
    }
    const from = Math.max(0, closestIdx - 40);
    const to = Math.min(lines.length, closestIdx + 41);
    sliced = lines.slice(from, to);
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

/**
 * Splits ultra-long transcripts (e.g. 10h ViteConf 2026 / 423k chars) into chronological
 * timestamped chunks with `overlapSec` overlap so the Map-Reduce Planner never drops later hours.
 */
export function splitLinesIntoPlanChunks(
  lines: TranscriptLine[],
  maxCharsPerChunk = 120_000,
  overlapSec = 60
): TranscriptPlanChunk[] {
  const blocks = buildTimestampedBlocks(lines, { anchorIntervalSec: 15 });
  if (blocks.length === 0) return [];

  const safeMaxChars = Math.max(2_000, Math.floor(maxCharsPerChunk));
  const safeOverlap = Math.max(0, overlapSec);
  const rawChunks: Array<{ blocks: TimestampedBlock[] }> = [];

  let cursor = 0;
  while (cursor < blocks.length) {
    let charCount = 0;
    let endIdx = cursor;

    while (endIdx < blocks.length) {
      const nextLen = blocks[endIdx].formatted.length + (endIdx > cursor ? 1 : 0);
      if (endIdx > cursor && charCount + nextLen > safeMaxChars) {
        break;
      }
      charCount += nextLen;
      endIdx += 1;
    }

    const chunkBlocks = blocks.slice(cursor, endIdx);
    rawChunks.push({ blocks: chunkBlocks });
    if (endIdx >= blocks.length) break;

    const cutSec = chunkBlocks[chunkBlocks.length - 1].endSec;
    const overlapTargetSec = Math.max(0, cutSec - safeOverlap);
    let nextCursor = endIdx;
    while (nextCursor > cursor + 1 && blocks[nextCursor - 1].startSec >= overlapTargetSec) {
      nextCursor -= 1;
    }
    cursor = nextCursor;
  }

  const totalChunks = rawChunks.length;
  return rawChunks.map((chunk, index) => {
    const chunkLines = chunk.blocks.flatMap((b) => b.lines);
    const timestampedText = chunk.blocks.map((b) => b.formatted).join('\n');
    const startSec = chunk.blocks[0].startSec;
    const endSec = chunk.blocks[chunk.blocks.length - 1].endSec;
    return {
      index,
      totalChunks,
      startSec,
      endSec,
      charCount: timestampedText.length,
      timestampedText,
      lines: chunkLines,
    };
  });
}

/**
 * Extracts real Gemini Interactions API token usage, falling back to estimates ONLY when undefined.
 */
export function extractInteractionUsage(
  usage:
    | {
        total_input_tokens?: number;
        total_output_tokens?: number;
        total_cached_tokens?: number;
      }
    | undefined,
  fallbackInputText: string,
  fallbackOutputText: string
): GeminiTokenUsage {
  const inputTokens =
    typeof usage?.total_input_tokens === 'number' && Number.isFinite(usage.total_input_tokens)
      ? Math.max(0, Math.round(usage.total_input_tokens))
      : estimateTextTokens(fallbackInputText);
  const outputTokens =
    typeof usage?.total_output_tokens === 'number' && Number.isFinite(usage.total_output_tokens)
      ? Math.max(0, Math.round(usage.total_output_tokens))
      : estimateTextTokens(fallbackOutputText);
  const cachedTokens =
    typeof usage?.total_cached_tokens === 'number' && Number.isFinite(usage.total_cached_tokens)
      ? Math.max(0, Math.round(usage.total_cached_tokens))
      : 0;
  return { inputTokens, outputTokens, cachedTokens };
}
