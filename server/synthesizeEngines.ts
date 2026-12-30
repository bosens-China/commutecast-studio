import fs from 'node:fs/promises';
import path from 'node:path';
import { probeAudioDuration } from './audioMedia.ts';
import type { StitchSegmentInput } from './audioStitcher.ts';
import type { ClipTimingEntry } from './episodes.ts';
import type { SpeechPacingProfile } from './longVideo/durationBudget.ts';
import { resolveSegmentPacing } from './pacing.ts';
import type { PronunciationHint } from './scriptValidator.ts';
import {
  batchSegmentsForGemini,
  synthesizeCloudTts,
  synthesizeSegmentViaLocalProxy,
} from './tts.ts';
import { normalizeTextForTts, synthesizeClipWithHarness } from './ttsHarness.ts';
import type {
  AppConfig,
  EphemeralVoiceClip,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
} from './types.ts';
import {
  GEMINI_PRESET_VOICES,
  resolveLocalCloneModel,
  resolveLocalPresetModel,
} from './voiceCapabilities.ts';
import { readVoiceClipBase64 } from './voices.ts';
import { wsHub } from './ws.ts';

export interface EngineSynthContext {
  jobId: string;
  segDir: string;
  config: AppConfig;
  pacingProfile: SpeechPacingProfile;
  cleanSegments: ScriptSegment[];
  uniqueSpeakers: string[];
  bindingsMap: Map<string, SpeakerBinding>;
  ephemeralVoiceClips?: Record<string, EphemeralVoiceClip>;
  pronunciationHints?: PronunciationHint[];
  onProgress?: (progressPct: number, message: string) => void | Promise<void>;
}

export interface EngineSynthResult {
  engineLabel: string;
  stitchInputs: StitchSegmentInput[];
  clipTimings: ClipTimingEntry[];
}

export function resolveBindingForSpeaker(
  speaker: string,
  index: number,
  engine: TtsEngine,
  bindingsMap: Map<string, SpeakerBinding>
): SpeakerBinding {
  const explicit = bindingsMap.get(speaker);
  if (explicit) return explicit;
  if (engine === 'gemini') {
    const voiceId = GEMINI_PRESET_VOICES[index % GEMINI_PRESET_VOICES.length].id;
    return { speaker, source: 'gemini-preset', voiceId };
  }
  return { speaker, source: 'local-default', voiceId: 'default' };
}

function createVoiceClipLoader() {
  const cache = new Map<string, { base64: string; mimeType: string; referenceText: string }>();
  return async (voiceId: string) => {
    let entry = cache.get(voiceId);
    if (!entry) {
      const loaded = await readVoiceClipBase64(voiceId);
      if (!loaded) throw new Error(`音色库中未找到绑定的音色 ID：${voiceId}`);
      entry = {
        base64: loaded.base64,
        mimeType: loaded.mimeType,
        referenceText: loaded.voice.referenceText,
      };
      cache.set(voiceId, entry);
    }
    return entry;
  };
}

const extFromMime = (mime: string) =>
  mime.includes('mpeg') || mime.includes('mp3') ? '.mp3' : '.wav';

async function emitStep(
  ctx: EngineSynthContext,
  stage: 'synthesizing' | 'retrying',
  progressPct: number,
  message: string,
  chunk?: [number, number]
) {
  wsHub.emitProgress(ctx.jobId, {
    stage,
    progressPct,
    ...(chunk ? { currentChunk: chunk[0], totalChunks: chunk[1] } : {}),
    message,
  });
  await ctx.onProgress?.(progressPct, message);
}

function createClipCollector(ctx: EngineSynthContext) {
  const stitchInputs: StitchSegmentInput[] = [];
  const clipTimings: ClipTimingEntry[] = [];
  const cps = Math.max(2, ctx.pacingProfile.charsPerMin / 60);
  const push = async (
    stem: string,
    lastSeg: ScriptSegment,
    nextSpeaker: string | undefined,
    segmentIndices: number[],
    chars: number,
    isLast: boolean,
    res: { audioBytes: Buffer; mimeType: string; durationSec: number }
  ) => {
    const segPath = path.join(ctx.segDir, `${stem}${extFromMime(res.mimeType)}`);
    await fs.writeFile(segPath, res.audioBytes);
    const pacing = resolveSegmentPacing(
      lastSeg.style,
      Boolean(nextSpeaker && nextSpeaker !== lastSeg.speaker)
    );
    const dur =
      Number.isFinite(res.durationSec) && res.durationSec > 0
        ? res.durationSec
        : await probeAudioDuration(segPath).catch(() => Math.max(1, chars / cps));
    clipTimings.push({
      segmentIndices,
      durationSec: dur,
      pauseAfterMs: isLast ? 0 : pacing.pauseAfterMs,
    });
    stitchInputs.push({
      filePath: segPath,
      speaker: lastSeg.speaker,
      pauseAfterMs: pacing.pauseAfterMs,
      isTransition: pacing.isTransition,
    });
  };
  return { stitchInputs, clipTimings, push };
}

export async function synthesizeGeminiBatches(ctx: EngineSynthContext): Promise<EngineSynthResult> {
  const { jobId, pacingProfile, cleanSegments, uniqueSpeakers, bindingsMap } = ctx;
  const { stitchInputs, clipTimings, push } = createClipCollector(ctx);
  const batches = batchSegmentsForGemini(cleanSegments, 1650);
  const speakerVoices = uniqueSpeakers.map((spk, idx) => {
    const b = resolveBindingForSpeaker(spk, idx, 'gemini', bindingsMap);
    return { speaker: spk, cloudVoice: b.voiceId || 'Kore', style: b.style };
  });
  let segOffset = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const batchChars = batch.reduce((a, b) => a + b.text.length, 0);
    const pct = Math.round(10 + (i / batches.length) * 75);
    await emitStep(
      ctx,
      'synthesizing',
      pct,
      `正在用 Gemini TTS 合成第 ${i + 1}/${batches.length} 批（约 ${batchChars} 字）...`,
      [i + 1, batches.length]
    );

    const harnessRes = await synthesizeClipWithHarness({
      rawText: batch.map((s) => s.text).join('\n'),
      engine: 'gemini',
      charsPerMin: pacingProfile.charsPerMin,
      isBatch: true,
      synthesize: async ({ attempt, previousAnomalies, promptDirective }) => {
        const spokenBatch = batch.map((s) => ({
          ...s,
          text: normalizeTextForTts(s.text, {
            engine: 'gemini',
            stabilizeRetry: attempt > 0,
            retryAttempt: attempt,
            previousAnomalies,
          }),
        }));
        const res = await synthesizeCloudTts({
          segments: spokenBatch,
          speakerVoices,
          allowDuplicateVoices: true,
          promptDirective,
          jobId,
        });
        return { audioBytes: Buffer.from(res.audioBase64, 'base64'), mimeType: res.mimeType };
      },
      onRetry: ({ attempt, maxRetries, sanity }) =>
        emitStep(
          ctx,
          'retrying',
          pct,
          `Gemini 第 ${i + 1}/${batches.length} 批声学校验异常（${sanity.reason ?? '时长异常'}），第 ${attempt}/${maxRetries} 次重试...`
        ),
    });

    await push(
      `batch-${String(i).padStart(3, '0')}`,
      batch[batch.length - 1],
      batches[i + 1]?.[0]?.speaker,
      batch.map((_, k) => segOffset + k),
      batchChars,
      i === batches.length - 1,
      harnessRes
    );
    segOffset += batch.length;
  }

  return { engineLabel: 'Gemini 3.8 TTS（后端批量合成）', stitchInputs, clipTimings };
}

export async function synthesizeLocalSegments(ctx: EngineSynthContext): Promise<EngineSynthResult> {
  const { config, pacingProfile, cleanSegments, uniqueSpeakers, bindingsMap } = ctx;
  const { stitchInputs, clipTimings, push } = createClipCollector(ctx);
  const loadLibraryClip = createVoiceClipLoader();

  for (let i = 0; i < cleanSegments.length; i++) {
    const seg = cleanSegments[i];
    const nextSeg = cleanSegments[i + 1];
    const pacing = resolveSegmentPacing(
      seg.style,
      Boolean(nextSeg && nextSeg.speaker !== seg.speaker)
    );
    const spkIdx = uniqueSpeakers.indexOf(seg.speaker);
    const binding = resolveBindingForSpeaker(seg.speaker, spkIdx, 'local', bindingsMap);
    const pct = Math.round(10 + (i / cleanSegments.length) * 75);
    await emitStep(
      ctx,
      'synthesizing',
      pct,
      `正在通过本地代理 TTS 合成第 ${i + 1}/${cleanSegments.length} 段（${seg.speaker}）...`,
      [i + 1, cleanSegments.length]
    );

    const ephemeralClip = ctx.ephemeralVoiceClips?.[seg.speaker];
    const clip =
      ephemeralClip ??
      (binding.source === 'voice-library' ? await loadLibraryClip(binding.voiceId) : undefined);
    const effectiveModel = clip
      ? resolveLocalCloneModel(config.ttsLocalModel)
      : resolveLocalPresetModel(config.ttsLocalModel);
    const res = await synthesizeClipWithHarness({
      rawText: seg.text,
      engine: 'local',
      charsPerMin: pacingProfile.charsPerMin,
      pronunciationHints: ctx.pronunciationHints,
      synthesize: async ({ text }) => {
        const out = await synthesizeSegmentViaLocalProxy({
          baseUrl: config.ttsLocalBaseUrl,
          model: effectiveModel,
          text,
          voice: clip ? '' : binding.voiceId || 'default',
          style: seg.style || binding.style,
          speed: pacing.speed,
          referenceAudioBase64: clip?.base64,
          referenceMimeType: clip?.mimeType,
          referenceText: clip?.referenceText,
        });
        return {
          audioBytes: out.audioBytes,
          mimeType: out.ext === '.mp3' ? 'audio/mpeg' : 'audio/wav',
        };
      },
      onRetry: ({ attempt, maxRetries, sanity }) =>
        emitStep(
          ctx,
          'retrying',
          pct,
          `本地第 ${i + 1}/${cleanSegments.length} 段声学校验异常（${sanity.reason ?? '时长异常'}），第 ${attempt}/${maxRetries} 次重试...`
        ),
    });
    await push(
      `seg-${String(i).padStart(3, '0')}`,
      seg,
      cleanSegments[i + 1]?.speaker,
      [i],
      seg.text.length,
      i === cleanSegments.length - 1,
      res
    );
  }

  return { engineLabel: `本地代理 TTS (${config.ttsLocalModel})`, stitchInputs, clipTimings };
}
