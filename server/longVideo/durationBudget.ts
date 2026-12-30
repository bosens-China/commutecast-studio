import type { ChapterTargetMinutes, TtsEngine } from '../types.ts';

interface SpeechPacingPausesMs {
  sameSpeaker: number;
  turnChange: number;
  transition: number;
}

export interface SpeechPacingProfile {
  label: string;
  charsPerMin: number;
  cloudTempoFactor: number;
  localTempoFactor: number;
  geminiSpeedHint: string;
  pausesMs: SpeechPacingPausesMs;
}

/**
 * Single built-in off-screen golden Chinese podcast pacing (~310 chars/min):
 * converges Cloud Gemini (0.90x atempo) and Local Qwen3-TTS (1.06x) into the same
 * crisp, energetic, fatigue-free commute listening sweet spot without speed toggles.
 */
export const DEFAULT_SPEECH_PACING: SpeechPacingProfile = {
  label: '脱屏黄金语速',
  charsPerMin: 310,
  cloudTempoFactor: 0.9,
  localTempoFactor: 1.06,
  geminiSpeedHint:
    '沉稳从容的电台播客语速（约每分钟 290–315 字，切勿加快赶稿），中英文切换与专业名词放慢清晰吐字、句间自然停顿',
  pausesMs: { sameSpeaker: 220, turnChange: 340, transition: 680 },
};

export const MIN_LONG_MINUTES = 30;
export const MAX_LONG_MINUTES = 45;
const DEFAULT_ADAPTIVE_MINUTES: ChapterTargetMinutes = 45;

const SHORT_SOURCE_MAX_DURATION_SEC = 1500; // 25 min
const SHORT_SOURCE_MAX_CHARS = 15_000;
const SINGLE_SECTION_MAX_CHARS = 3800;
const CHARS_PER_WRITER_SECTION = 3200;
const MAX_WRITER_SECTIONS = 6;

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

export function resolveSpeechPacingProfile(): SpeechPacingProfile {
  return DEFAULT_SPEECH_PACING;
}

export function getSpeechRateCharsPerMin(_ttsEngine?: TtsEngine): number {
  return DEFAULT_SPEECH_PACING.charsPerMin;
}

function estimateLongMinutesFromSource(sourceDurationSec: number, sourceCharCount: number): number {
  const safeDurationMin =
    sourceDurationSec > 0
      ? sourceDurationSec / 60
      : Math.max(30, Math.round(sourceCharCount / 750));

  let baseMinutes: number;
  if (safeDurationMin <= 50) {
    baseMinutes = 31 + ((safeDurationMin - 30) / 20) * 5;
  } else {
    baseMinutes = 36 + ((safeDurationMin - 50) / 55) * 9;
  }

  let densityDelta = 0;
  if (sourceDurationSec > 0 && sourceCharCount > 0) {
    const charsPerSourceMin = sourceCharCount / Math.max(1, safeDurationMin);
    densityDelta = Math.max(-3, Math.min(4, Math.round((charsPerSourceMin - 750) / 180)));
  }

  return Math.max(
    MIN_LONG_MINUTES,
    Math.min(MAX_LONG_MINUTES, Math.round(baseMinutes + densityDelta))
  );
}

/**
 * Resolves exact target audio minutes, Chinese character budget, quality floor,
 * and multi-section writer count for a podcast chapter calibrated to the active scientific pacing.
 */
export function resolveAdaptiveChapterBudget(
  input: AdaptiveChapterBudgetInput
): AdaptiveChapterBudget {
  const sourceDurationSec = Math.max(0, Number(input.sourceDurationSec) || 0);
  const sourceCharCount = Math.max(0, Math.round(Number(input.sourceCharCount) || 0));
  const profile = resolveSpeechPacingProfile();
  const charsPerMin = getSpeechRateCharsPerMin(input.ttsEngine);

  // When real sourceDurationSec is known, <= 25 min always stays proportional regardless of
  // English character count (a 22m English talk has ~19k chars and must NOT be padded to 30m).
  const isSparseMidSource =
    sourceDurationSec > SHORT_SOURCE_MAX_DURATION_SEC &&
    sourceDurationSec <= 1800 &&
    sourceCharCount > 0 &&
    sourceCharCount < 10_000;
  const isShortSource =
    sourceDurationSec > 0
      ? sourceDurationSec <= SHORT_SOURCE_MAX_DURATION_SEC || isSparseMidSource
      : sourceCharCount < SHORT_SOURCE_MAX_CHARS;

  let targetMinutes: number;
  let strategyReason: string;

  if (isShortSource) {
    const estimatedSourceMin =
      sourceDurationSec > 0
        ? Math.max(5, Math.round(sourceDurationSec / 60))
        : Math.max(5, Math.round(sourceCharCount / 550));
    const maxCap = isSparseMidSource ? 28 : 25;
    const proportionalCap = Math.max(5, Math.min(maxCap, estimatedSourceMin));
    const rawCandidate =
      typeof input.aiRecommendedMinutes === 'number' &&
      Number.isFinite(input.aiRecommendedMinutes) &&
      input.aiRecommendedMinutes > 0
        ? Math.round(input.aiRecommendedMinutes)
        : (input.fallbackTargetMinutes ?? proportionalCap);
    targetMinutes = Math.max(5, Math.min(proportionalCap, rawCandidate));
    strategyReason = `${isSparseMidSource ? '稀疏中篇素材防注水封顶' : '短素材防注水封顶'}（原长约 ${estimatedSourceMin} 分钟，成片控制在约 ${targetMinutes} 分钟）`;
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
      strategyReason = `AI 按内容密度建议约 ${targetMinutes} 分钟（${profile.label} · ${charsPerMin} 字/分）`;
    } else if (sourceDurationSec > 0 || sourceCharCount >= SHORT_SOURCE_MAX_CHARS) {
      targetMinutes = estimateLongMinutesFromSource(sourceDurationSec, sourceCharCount);
      strategyReason = `依原素材时长与信息密度估算约 ${targetMinutes} 分钟（${profile.label} · ${charsPerMin} 字/分）`;
    } else {
      const fb = input.fallbackTargetMinutes ?? DEFAULT_ADAPTIVE_MINUTES;
      targetMinutes = Math.max(MIN_LONG_MINUTES, Math.min(MAX_LONG_MINUTES, fb));
      strategyReason = `默认深度长播客目标约 ${targetMinutes} 分钟（${profile.label} · ${charsPerMin} 字/分）`;
    }
  }

  const targetChars = Math.round(targetMinutes * charsPerMin);
  const rawMinChars = Math.round(targetChars * 0.78);
  const longFloorChars = Math.round(MIN_LONG_MINUTES * charsPerMin * 0.78);
  const minAcceptableChars =
    targetMinutes >= MIN_LONG_MINUTES
      ? Math.max(longFloorChars, rawMinChars)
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
