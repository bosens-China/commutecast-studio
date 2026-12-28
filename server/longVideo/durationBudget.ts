import type { ChapterTargetMinutes, TtsEngine } from '../types.ts';

/**
 * Real-world spoken audio speech-rate benchmarks (Chinese chars / minute)
 * measured on actual CommuteCast Studio MP3 outputs including inter-segment pauses.
 */
const SPEECH_RATE_CHARS_PER_MIN: Record<TtsEngine | 'default', number> = {
  gemini: 295,
  mimo: 255,
  local: 295,
  default: 280,
};

export const MIN_LONG_MINUTES = 30;
export const MAX_LONG_MINUTES = 60;
const DEFAULT_ADAPTIVE_MINUTES: ChapterTargetMinutes = 45;

const SHORT_SOURCE_MAX_DURATION_SEC = 1500; // 25 min
const SHORT_SOURCE_MAX_CHARS = 15_000;
const SINGLE_SECTION_MAX_CHARS = 3800;
const CHARS_PER_WRITER_SECTION = 3200;
const MAX_WRITER_SECTIONS = 6;
const LONG_CHAPTER_MIN_FLOOR_CHARS = 7500;

export interface AdaptiveChapterBudgetInput {
  sourceDurationSec: number;
  sourceCharCount: number;
  ttsEngine?: TtsEngine;
  aiRecommendedMinutes?: number;
  fallbackTargetMinutes?: ChapterTargetMinutes;
}

export interface AdaptiveChapterBudget {
  targetMinutes: number;
  charsPerMin: number;
  targetChars: number;
  minAcceptableChars: number;
  sectionCount: number;
  targetCharsPerSection: number;
  minCharsPerSection: number;
  isShortSourceCapped: boolean;
  strategyReason: string;
}

export function getSpeechRateCharsPerMin(ttsEngine?: TtsEngine): number {
  if (!ttsEngine) return SPEECH_RATE_CHARS_PER_MIN.default;
  return SPEECH_RATE_CHARS_PER_MIN[ttsEngine] ?? SPEECH_RATE_CHARS_PER_MIN.default;
}

function estimateLongMinutesFromSource(sourceDurationSec: number, sourceCharCount: number): number {
  const safeDurationMin =
    sourceDurationSec > 0
      ? sourceDurationSec / 60
      : Math.max(30, Math.round(sourceCharCount / 750));

  let baseMinutes: number;
  if (safeDurationMin <= 50) {
    // 25-50m source -> ~30-40m audio
    baseMinutes = 32 + ((safeDurationMin - 30) / 20) * 8;
  } else {
    // 50-105m source -> ~40-60m audio
    baseMinutes = 40 + ((safeDurationMin - 50) / 55) * 20;
  }

  let densityDelta = 0;
  if (sourceDurationSec > 0 && sourceCharCount > 0) {
    const charsPerSourceMin = sourceCharCount / Math.max(1, safeDurationMin);
    densityDelta = Math.max(-4, Math.min(5, Math.round((charsPerSourceMin - 750) / 180)));
  }

  return Math.max(
    MIN_LONG_MINUTES,
    Math.min(MAX_LONG_MINUTES, Math.round(baseMinutes + densityDelta))
  );
}

/**
 * Resolves exact target audio minutes, Chinese character budget, quality floor,
 * and multi-section writer count for a podcast chapter based on real-world TTS speech rates.
 */
export function resolveAdaptiveChapterBudget(
  input: AdaptiveChapterBudgetInput
): AdaptiveChapterBudget {
  const sourceDurationSec = Math.max(0, Number(input.sourceDurationSec) || 0);
  const sourceCharCount = Math.max(0, Math.round(Number(input.sourceCharCount) || 0));
  const charsPerMin = getSpeechRateCharsPerMin(input.ttsEngine);

  const isShortSource =
    sourceCharCount < SHORT_SOURCE_MAX_CHARS &&
    (sourceDurationSec > 0 ? sourceDurationSec < SHORT_SOURCE_MAX_DURATION_SEC : true);

  let targetMinutes: number;
  let strategyReason: string;

  if (isShortSource) {
    const estimatedSourceMin =
      sourceDurationSec > 0
        ? Math.max(5, Math.round(sourceDurationSec / 60))
        : Math.max(5, Math.round(sourceCharCount / 550));
    const proportionalCap = Math.max(5, Math.min(25, estimatedSourceMin));
    const rawCandidate =
      typeof input.aiRecommendedMinutes === 'number' &&
      Number.isFinite(input.aiRecommendedMinutes) &&
      input.aiRecommendedMinutes > 0
        ? Math.round(input.aiRecommendedMinutes)
        : (input.fallbackTargetMinutes ?? proportionalCap);
    targetMinutes = Math.max(5, Math.min(proportionalCap, rawCandidate));
    strategyReason = `短素材防注水封顶（原长约 ${estimatedSourceMin} 分钟，成片控制在约 ${targetMinutes} 分钟）`;
  } else {
    const hasAiRec =
      typeof input.aiRecommendedMinutes === 'number' &&
      Number.isFinite(input.aiRecommendedMinutes) &&
      input.aiRecommendedMinutes > 0;
    if (hasAiRec) {
      targetMinutes = Math.max(
        MIN_LONG_MINUTES,
        Math.min(MAX_LONG_MINUTES, Math.round(input.aiRecommendedMinutes!))
      );
      strategyReason = `AI 按内容密度建议约 ${targetMinutes} 分钟（30–60 分钟深度区间）`;
    } else if (sourceDurationSec > 0 || sourceCharCount >= SHORT_SOURCE_MAX_CHARS) {
      targetMinutes = estimateLongMinutesFromSource(sourceDurationSec, sourceCharCount);
      strategyReason = `依原素材时长与信息密度估算约 ${targetMinutes} 分钟（30–60 分钟深度区间）`;
    } else {
      const fb = input.fallbackTargetMinutes ?? DEFAULT_ADAPTIVE_MINUTES;
      targetMinutes = Math.max(MIN_LONG_MINUTES, Math.min(MAX_LONG_MINUTES, fb));
      strategyReason = `默认深度长播客目标约 ${targetMinutes} 分钟`;
    }
  }

  const targetChars = Math.round(targetMinutes * charsPerMin);
  const rawMinChars = Math.round(targetChars * 0.78);
  const minAcceptableChars =
    targetMinutes >= MIN_LONG_MINUTES
      ? Math.max(LONG_CHAPTER_MIN_FLOOR_CHARS, rawMinChars)
      : isShortSource && sourceCharCount > 0
        ? Math.min(rawMinChars, Math.max(240, Math.round(sourceCharCount * 0.28)))
        : rawMinChars;

  const sectionCount =
    targetChars <= SINGLE_SECTION_MAX_CHARS
      ? 1
      : Math.min(
          MAX_WRITER_SECTIONS,
          Math.max(2, Math.ceil(targetChars / CHARS_PER_WRITER_SECTION))
        );
  const targetCharsPerSection = Math.round(targetChars / sectionCount);
  const minCharsPerSection =
    sectionCount === 1 ? minAcceptableChars : Math.round(targetCharsPerSection * 0.72);

  return {
    targetMinutes,
    charsPerMin,
    targetChars,
    minAcceptableChars,
    sectionCount,
    targetCharsPerSection,
    minCharsPerSection,
    isShortSourceCapped: isShortSource,
    strategyReason,
  };
}
