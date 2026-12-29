import type { ChapterTargetMinutes, SpeechPacingPreset, TtsEngine } from '../types.ts';

interface SpeechPacingPausesMs {
  sameSpeaker: number;
  turnChange: number;
  transition: number;
}

export interface SpeechPacingProfile {
  preset: SpeechPacingPreset;
  label: string;
  charsPerMin: number;
  localTempoFactor: number;
  geminiSpeedHint: string;
  mimoSpeedHint: string;
  pausesMs: SpeechPacingPausesMs;
}

/**
 * Single Source of Truth for scientific Chinese audio-only podcast pacing:
 * links Planner chapter sizing, Writer character budgets, TTS cadence hints/atempo,
 * and lossless structural pauses in audioStitcher.
 */
export const SPEECH_PACING_PRESETS: Record<SpeechPacingPreset, SpeechPacingProfile> = {
  relaxed: {
    preset: 'relaxed',
    label: '深度慢听',
    charsPerMin: 220,
    localTempoFactor: 0.78,
    geminiSpeedHint: '语速偏慢从容（约每分钟 210–230 字），吐字清晰、留出充分消化气口',
    mimoSpeedHint: '语速偏慢从容（约每分钟 200–220 字），吐字清晰、句间留出充分气口',
    pausesMs: { sameSpeaker: 450, turnChange: 700, transition: 1250 },
  },
  balanced: {
    preset: 'balanced',
    label: '舒适通勤',
    charsPerMin: 255,
    localTempoFactor: 0.86,
    geminiSpeedHint: '语速从容清晰（约每分钟 245–265 字），适合开车与做家务轻松收听，句间自然停顿',
    mimoSpeedHint: '语速从容清晰（约每分钟 235–255 字），吐字清楚、句间自然停顿',
    pausesMs: { sameSpeaker: 350, turnChange: 550, transition: 1050 },
  },
  brisk: {
    preset: 'brisk',
    label: '高效明快',
    charsPerMin: 300,
    localTempoFactor: 0.95,
    geminiSpeedHint: '语速明快流畅（约每分钟 285–310 字），吐字利落紧凑、句间干脆停顿',
    mimoSpeedHint: '语速明快流畅（约每分钟 275–295 字），吐字利落、节奏紧凑',
    pausesMs: { sameSpeaker: 260, turnChange: 420, transition: 800 },
  },
};

export const MIN_LONG_MINUTES = 30;
export const MAX_LONG_MINUTES = 60;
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
  speechPacing?: SpeechPacingPreset;
  aiRecommendedMinutes?: number;
  fallbackTargetMinutes?: ChapterTargetMinutes;
}

export interface AdaptiveChapterBudget {
  targetMinutes: number;
  charsPerMin: number;
  speechPacing: SpeechPacingPreset;
  targetChars: number;
  minAcceptableChars: number;
  sectionCount: number;
  targetCharsPerSection: number;
  minCharsPerSection: number;
  isShortSourceCapped: boolean;
  strategyReason: string;
}

export function resolveSpeechPacingProfile(preset?: SpeechPacingPreset): SpeechPacingProfile {
  if (preset && preset in SPEECH_PACING_PRESETS) {
    return SPEECH_PACING_PRESETS[preset];
  }
  return SPEECH_PACING_PRESETS.balanced;
}

export function getSpeechRateCharsPerMin(
  _ttsEngine?: TtsEngine,
  pacing?: SpeechPacingPreset
): number {
  return resolveSpeechPacingProfile(pacing).charsPerMin;
}

function estimateLongMinutesFromSource(sourceDurationSec: number, sourceCharCount: number): number {
  const safeDurationMin =
    sourceDurationSec > 0
      ? sourceDurationSec / 60
      : Math.max(30, Math.round(sourceCharCount / 750));

  let baseMinutes: number;
  if (safeDurationMin <= 50) {
    baseMinutes = 32 + ((safeDurationMin - 30) / 20) * 8;
  } else {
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
 * and multi-section writer count for a podcast chapter calibrated to the active scientific pacing.
 */
export function resolveAdaptiveChapterBudget(
  input: AdaptiveChapterBudgetInput
): AdaptiveChapterBudget {
  const sourceDurationSec = Math.max(0, Number(input.sourceDurationSec) || 0);
  const sourceCharCount = Math.max(0, Math.round(Number(input.sourceCharCount) || 0));
  const profile = resolveSpeechPacingProfile(input.speechPacing);
  const charsPerMin = getSpeechRateCharsPerMin(input.ttsEngine, profile.preset);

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
    speechPacing: profile.preset,
    targetChars,
    minAcceptableChars,
    sectionCount,
    targetCharsPerSection,
    minCharsPerSection,
    isShortSourceCapped: isShortSource,
    strategyReason,
  };
}
