import { z } from 'zod';
import type { ChapterTargetMinutes } from './types.ts';
import { localServiceUrlSchema } from './urlSecurity.ts';

const COOKIES_ENUM = z.enum(['none', 'chrome', 'safari', 'edge', 'firefox', 'arc']);
export const MODE_ENUM = z.enum(['auto', 'solo', 'dual', 'multi']);
export const SPEECH_PACING_ENUM = z.enum(['relaxed', 'balanced', 'brisk']);

export const youtubeExtractSchema = z.object({
  url: z.string().min(1),
  preferredLang: z.string().max(16).optional(),
  windowMinutes: z.number().int().min(15).max(90).optional(),
  cookiesBrowser: COOKIES_ENUM.optional(),
});

export const audioExtractJsonSchema = z.object({
  url: z.string().optional(),
  jobId: z.string().optional(),
  cookiesBrowser: COOKIES_ENUM.optional(),
  asrMode: z.enum(['cloud', 'local']).optional(),
  asrLocalBaseUrl: localServiceUrlSchema.optional(),
  asrLocalModel: z.string().optional(),
  windowMinutes: z.number().int().min(15).max(90).optional(),
  chunkTargetSec: z.number().min(2).max(900).optional(),
  title: z.string().optional(),
  splitOnly: z.boolean().optional(),
  fresh: z.boolean().optional(),
});

export const scriptOptimizeSchema = z.object({
  transcript: z.string().min(1),
  presetId: z.string().optional(),
  mode: MODE_ENUM.optional(),
  targetChapterMinutes: z
    .union([z.literal(10), z.literal(20), z.literal(30), z.literal(45), z.literal(60)])
    .optional(),
  model: z.enum(['gemini-3.5-flash-lite', 'gemini-helium']).optional(),
  enableSearch: z.boolean().optional(),
  customNote: z.string().optional(),
  videoTitle: z.string().optional(),
  videoDescription: z.string().optional(),
  voiceCount: z.number().int().min(1).max(16).optional(),
  voices: z.array(z.string()).optional(),
  ttsEngine: z.enum(['mimo', 'local', 'gemini']).optional(),
  speechPacing: SPEECH_PACING_ENUM.optional(),
  sourceDetectedSpeakers: z.number().int().min(1).max(16).optional(),
  durationSec: z.number().min(0).optional(),
  jobId: z.string().optional(),
});

export const ttsSynthesizeSchema = z.object({
  segments: z
    .array(
      z.object({
        speaker: z.string(),
        style: z.string().optional(),
        text: z.string(),
      })
    )
    .min(1),
  speakerVoices: z
    .array(
      z.object({
        speaker: z.string(),
        cloudVoice: z.string(),
        style: z.string().optional(),
      })
    )
    .optional(),
  allowDuplicateVoices: z.boolean().optional(),
  jobId: z.string().optional(),
});

export const cacheClearSchema = z.object({
  olderThanDays: z.number().min(0).max(365).optional(),
});

export function parseFiniteInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

export function parseFiniteFloat(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function parseChapterTargetMinutes(
  raw: string | undefined,
  fallback: ChapterTargetMinutes
): ChapterTargetMinutes {
  const n = parseFiniteInt(raw);
  return n === 10 || n === 20 || n === 30 || n === 45 || n === 60 ? n : fallback;
}
