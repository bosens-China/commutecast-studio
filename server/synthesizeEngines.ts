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
import { readVoiceClipBase64, resolveSafeVoiceClipPath } from './voices.ts';
import { wsHub } from './ws.ts';
import { polishVoiceClipToWav } from './youtubeVoiceExtract.ts';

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

function createVoiceClipLoader(segDir: string) {
  const cache = new Map<string, { base64: string; mimeType: string; referenceText: string }>();
  return async (voiceId: string) => {
    let entry = cache.get(voiceId);
    if (!entry) {
      const loaded = await readVoiceClipBase64(voiceId);
      if (!loaded) throw new Error(`音色库中未找到绑定的音色 ID：${voiceId}`);
      let { base64, mimeType } = loaded;
      const polishedPath = path.join(segDir, `ref-${voiceId}.wav`);
      try {
        // Keep full clip duration when referenceText is present so ICL text-audio alignment stays exact
        const maxDur = loaded.voice.referenceText.trim() ? undefined : 15;
        await polishVoiceClipToWav(resolveSafeVoiceClipPath(loaded.voice), polishedPath, maxDur);
        base64 = (await fs.readFile(polishedPath)).toString('base64');
        mimeType = 'audio/wav';
      } catch {
        // Fallback to raw clip bytes when ffmpeg polishing fails (e.g. tiny mock fixtures)
      }
      entry = {
        base64,
        mimeType,
        referenceText: loaded.voice.referenceText,
      };
      cache.set(voiceId, entry);
    }
    return entry;
  };
}

const extFromMime = (mime: string) =>
  mime.includes('mpeg') || mime.includes('mp3') ? '.mp3' : '.wav';

/** Splits long local TTS segments at sentence boundaries so Qwen3-TTS ICL cloning stays short & reliable on EOS. */
export function splitLocalTtsUtterances(text: string, maxChars = 135): string[] {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean ? [clean] : [];
  const rawSentences = clean
    .split(/(?<=[。！？!?；;\n])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const units: string[] = [];
  for (const s of rawSentences) {
    if (s.length <= maxChars) {
      units.push(s);
    } else {
      const clauses = s
        .split(/(?<=[，、,;：:])\s*/)
        .map((c) => c.trim())
        .filter(Boolean);
      for (const c of clauses) {
        if (c.length <= maxChars) units.push(c);
        else {
          let off = 0;
          while (off < c.length) {
            let end = Math.min(c.length, off + maxChars);
            if (end < c.length && /[A-Za-z0-9]/.test(c[end - 1]) && /[A-Za-z0-9]/.test(c[end])) {
              const ws = c.lastIndexOf(' ', end);
              if (ws > off + Math.floor(maxChars * 0.4)) end = ws + 1;
            }
            const piece = c.slice(off, end).trim();
            if (piece) units.push(piece);
            off = end;
          }
        }
      }
    }
  }
  const chunks: string[] = [];
  let buf = '';
  for (const u of units) {
    const sep = buf && /[A-Za-z0-9,;:.!?]$/.test(buf) && /^[A-Za-z0-9]/.test(u) ? ' ' : '';
    if (!buf) buf = u;
    else if (buf.length + sep.length + u.length <= maxChars) buf += `${sep}${u}`;
    else {
      chunks.push(buf);
      buf = u;
    }
  }
  if (buf) chunks.push(buf);
  return chunks.length > 0 ? chunks : [clean];
}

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
  const { stitchInputs, clipTimings } = createClipCollector(ctx);
  const loadLibraryClip = createVoiceClipLoader(ctx.segDir);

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
    const subChunks = splitLocalTtsUtterances(seg.text, clip ? 135 : 150);
    let segDurSum = 0;
    for (let cIdx = 0; cIdx < subChunks.length; cIdx++) {
      const chunkText = subChunks[cIdx];
      const isLastChunk = cIdx === subChunks.length - 1;
      const res = await synthesizeClipWithHarness({
        rawText: chunkText,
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
      const stem =
        subChunks.length === 1
          ? `seg-${String(i).padStart(3, '0')}`
          : `seg-${String(i).padStart(3, '0')}-${String(cIdx).padStart(2, '0')}`;
      const segPath = path.join(ctx.segDir, `${stem}${extFromMime(res.mimeType)}`);
      await fs.writeFile(segPath, res.audioBytes);
      const dur =
        Number.isFinite(res.durationSec) && res.durationSec > 0
          ? res.durationSec
          : await probeAudioDuration(segPath).catch(() =>
              Math.max(1, chunkText.length / Math.max(2, pacingProfile.charsPerMin / 60))
            );
      const pauseMs = isLastChunk ? pacing.pauseAfterMs : 110;
      segDurSum += dur + (isLastChunk ? 0 : pauseMs / 1000);
      stitchInputs.push({
        filePath: segPath,
        speaker: seg.speaker,
        pauseAfterMs: pauseMs,
        isTransition: isLastChunk ? pacing.isTransition : false,
      });
    }
    clipTimings.push({
      segmentIndices: [i],
      durationSec: segDurSum,
      pauseAfterMs: i === cleanSegments.length - 1 ? 0 : pacing.pauseAfterMs,
    });
  }

  return { engineLabel: `本地代理 TTS (${config.ttsLocalModel})`, stitchInputs, clipTimings };
}
