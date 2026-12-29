import fs from 'node:fs/promises';
import path from 'node:path';
import { probeAudioDuration } from './audioMedia.ts';
import type { StitchSegmentInput } from './audioStitcher.ts';
import type { ClipTimingEntry } from './episodes.ts';
import type { SpeechPacingProfile } from './longVideo/durationBudget.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES, synthesizeWithMimo } from './mimoTts.ts';
import { resolveSegmentPacing } from './pacing.ts';
import {
  batchSegmentsForGemini,
  synthesizeCloudTts,
  synthesizeSegmentViaLocalProxy,
} from './tts.ts';
import type { AppConfig, ScriptSegment, SpeakerBinding, TtsEngine } from './types.ts';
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

  if (engine === 'mimo') {
    const fallback = MIMO_PRESET_VOICES[(index + 1) % MIMO_PRESET_VOICES.length];
    return { speaker, source: 'mimo-preset', voiceId: fallback.id };
  }
  if (engine === 'gemini') {
    const fallback = GEMINI_PRESET_VOICES[index % GEMINI_PRESET_VOICES.length];
    return { speaker, source: 'gemini-preset', voiceId: fallback.id };
  }
  return { speaker, source: 'local-default', voiceId: 'default' };
}

function createVoiceClipLoader() {
  const cache = new Map<string, { base64: string; mimeType: string; referenceText: string }>();
  return async (voiceId: string) => {
    const cached = cache.get(voiceId);
    if (cached) return cached;
    const loaded = await readVoiceClipBase64(voiceId);
    if (!loaded) throw new Error(`音色库中未找到绑定的音色 ID：${voiceId}`);
    const entry = {
      base64: loaded.base64,
      mimeType: loaded.mimeType,
      referenceText: loaded.voice.referenceText,
    };
    cache.set(voiceId, entry);
    return entry;
  };
}

export async function synthesizeGeminiBatches(ctx: EngineSynthContext): Promise<EngineSynthResult> {
  const { jobId, segDir, pacingProfile, cleanSegments, uniqueSpeakers, bindingsMap } = ctx;
  const stitchInputs: StitchSegmentInput[] = [];
  const clipTimings: ClipTimingEntry[] = [];
  const batches = batchSegmentsForGemini(cleanSegments, 1650);
  const speakerVoices = uniqueSpeakers.map((spk, idx) => {
    const binding = resolveBindingForSpeaker(spk, idx, 'gemini', bindingsMap);
    return {
      speaker: spk,
      cloudVoice: binding.voiceId || 'Kore',
      style: binding.style,
    };
  });

  const charsPerSec = Math.max(2, pacingProfile.charsPerMin / 60);
  let segOffset = 0;
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const batchPct = Math.round(10 + (i / batches.length) * 75);
    const batchMsg = `正在用 Gemini TTS 合成第 ${i + 1}/${batches.length} 批（约 ${batch.reduce((a, b) => a + b.text.length, 0)} 字）...`;
    wsHub.emitProgress(jobId, {
      stage: 'synthesizing',
      progressPct: batchPct,
      currentChunk: i + 1,
      totalChunks: batches.length,
      message: batchMsg,
    });
    await ctx.onProgress?.(batchPct, batchMsg);
    const res = await synthesizeCloudTts({
      segments: batch,
      speakerVoices,
      speechPacing: pacingProfile.preset,
      allowDuplicateVoices: true,
      jobId,
    });
    const ext = res.mimeType.includes('mp3') || res.mimeType.includes('mpeg') ? '.mp3' : '.wav';
    const segPath = path.join(segDir, `batch-${String(i).padStart(3, '0')}${ext}`);
    await fs.writeFile(segPath, Buffer.from(res.audioBase64, 'base64'));
    const lastSeg = batch[batch.length - 1];
    const nextBatchFirstSpk = batches[i + 1]?.[0]?.speaker;
    const isSpeakerChange = Boolean(nextBatchFirstSpk && nextBatchFirstSpk !== lastSeg.speaker);
    const batchPacing = resolveSegmentPacing(lastSeg.style, isSpeakerChange, pacingProfile.preset);
    const pauseAfterMs = i < batches.length - 1 ? batchPacing.pauseAfterMs : 0;
    const batchDur = await probeAudioDuration(segPath).catch(() =>
      Math.max(1, batch.reduce((a, b) => a + b.text.length, 0) / charsPerSec)
    );
    clipTimings.push({
      segmentIndices: batch.map((_, k) => segOffset + k),
      durationSec: batchDur,
      pauseAfterMs,
    });
    segOffset += batch.length;
    stitchInputs.push({
      filePath: segPath,
      speaker: lastSeg.speaker,
      pauseAfterMs: batchPacing.pauseAfterMs,
      isTransition: batchPacing.isTransition,
    });
  }

  return {
    engineLabel: 'Gemini 3.8 TTS（后端批量合成）',
    stitchInputs,
    clipTimings,
  };
}

export async function synthesizeMimoSegments(ctx: EngineSynthContext): Promise<EngineSynthResult> {
  const { jobId, segDir, config, pacingProfile, cleanSegments, uniqueSpeakers, bindingsMap } = ctx;
  const stitchInputs: StitchSegmentInput[] = [];
  const clipTimings: ClipTimingEntry[] = [];
  const loadLibraryClip = createVoiceClipLoader();
  const charsPerSec = Math.max(2, pacingProfile.charsPerMin / 60);

  for (let i = 0; i < cleanSegments.length; i++) {
    const seg = cleanSegments[i];
    const spkIdx = uniqueSpeakers.indexOf(seg.speaker);
    const binding = resolveBindingForSpeaker(seg.speaker, spkIdx, 'mimo', bindingsMap);
    const segPct = Math.round(10 + (i / cleanSegments.length) * 75);
    const segMsg = `正在用小米 MiMo 合成第 ${i + 1}/${cleanSegments.length} 段（${seg.speaker}）...`;
    wsHub.emitProgress(jobId, {
      stage: 'synthesizing',
      progressPct: segPct,
      currentChunk: i + 1,
      totalChunks: cleanSegments.length,
      message: segMsg,
    });
    await ctx.onProgress?.(segPct, segMsg);

    let audioBytes: Buffer;
    let mimeType: string;
    if (binding.source === 'voice-library') {
      const clip = await loadLibraryClip(binding.voiceId);
      const res = await synthesizeWithMimo({
        text: seg.text,
        style: seg.style || binding.style,
        mode: 'voiceclone',
        speechPacing: pacingProfile.preset,
        referenceAudioBase64: clip.base64,
        referenceMimeType: clip.mimeType,
        referenceText: clip.referenceText,
        jobId,
      });
      audioBytes = res.audioBytes;
      mimeType = res.mimeType;
    } else {
      const res = await synthesizeWithMimo({
        text: seg.text,
        style: seg.style || binding.style,
        voiceId: binding.voiceId || 'mimo_default',
        mode: 'preset',
        speechPacing: pacingProfile.preset,
        jobId,
      });
      audioBytes = res.audioBytes;
      mimeType = res.mimeType;
    }

    const ext = mimeType.includes('mpeg') || mimeType.includes('mp3') ? '.mp3' : '.wav';
    const segPath = path.join(segDir, `seg-${String(i).padStart(3, '0')}${ext}`);
    await fs.writeFile(segPath, audioBytes);
    const nextSeg = cleanSegments[i + 1];
    const pacing = resolveSegmentPacing(
      seg.style,
      Boolean(nextSeg && nextSeg.speaker !== seg.speaker),
      pacingProfile.preset
    );
    const clipDur = await probeAudioDuration(segPath).catch(() =>
      Math.max(1, seg.text.length / charsPerSec)
    );
    clipTimings.push({
      segmentIndices: [i],
      durationSec: clipDur,
      pauseAfterMs: i < cleanSegments.length - 1 ? pacing.pauseAfterMs : 0,
    });
    stitchInputs.push({
      filePath: segPath,
      speaker: seg.speaker,
      pauseAfterMs: pacing.pauseAfterMs,
      isTransition: pacing.isTransition,
    });
  }

  return {
    engineLabel: `小米 MiMo-V2.5 (${config.mimoModel})`,
    stitchInputs,
    clipTimings,
  };
}

export async function synthesizeLocalSegments(ctx: EngineSynthContext): Promise<EngineSynthResult> {
  const { jobId, segDir, config, pacingProfile, cleanSegments, uniqueSpeakers, bindingsMap } = ctx;
  const stitchInputs: StitchSegmentInput[] = [];
  const clipTimings: ClipTimingEntry[] = [];
  const loadLibraryClip = createVoiceClipLoader();
  const charsPerSec = Math.max(2, pacingProfile.charsPerMin / 60);

  for (let i = 0; i < cleanSegments.length; i++) {
    const seg = cleanSegments[i];
    const nextSeg = cleanSegments[i + 1];
    const pacing = resolveSegmentPacing(
      seg.style,
      Boolean(nextSeg && nextSeg.speaker !== seg.speaker),
      pacingProfile.preset
    );
    const spkIdx = uniqueSpeakers.indexOf(seg.speaker);
    const binding = resolveBindingForSpeaker(seg.speaker, spkIdx, 'local', bindingsMap);
    const localPct = Math.round(10 + (i / cleanSegments.length) * 75);
    const localMsg = `正在通过本地代理 TTS 合成第 ${i + 1}/${cleanSegments.length} 段（${seg.speaker}）...`;
    wsHub.emitProgress(jobId, {
      stage: 'synthesizing',
      progressPct: localPct,
      currentChunk: i + 1,
      totalChunks: cleanSegments.length,
      message: localMsg,
    });
    await ctx.onProgress?.(localPct, localMsg);

    let refBase64: string | undefined;
    let refMimeType: string | undefined;
    let refText: string | undefined;
    let localVoice = binding.voiceId || 'default';

    if (binding.source === 'voice-library') {
      const clip = await loadLibraryClip(binding.voiceId);
      refBase64 = clip.base64;
      refMimeType = clip.mimeType;
      refText = clip.referenceText;
      localVoice = '';
    }

    const res = await synthesizeSegmentViaLocalProxy({
      baseUrl: config.ttsLocalBaseUrl,
      model: config.ttsLocalModel,
      text: seg.text,
      voice: localVoice,
      style: seg.style || binding.style,
      speed: pacing.speed,
      referenceAudioBase64: refBase64,
      referenceMimeType: refMimeType,
      referenceText: refText,
    });

    const segPath = path.join(segDir, `seg-${String(i).padStart(3, '0')}${res.ext}`);
    await fs.writeFile(segPath, res.audioBytes);
    const clipDur = await probeAudioDuration(segPath).catch(() =>
      Math.max(1, seg.text.length / charsPerSec)
    );
    clipTimings.push({
      segmentIndices: [i],
      durationSec: clipDur,
      pauseAfterMs: i < cleanSegments.length - 1 ? pacing.pauseAfterMs : 0,
    });
    stitchInputs.push({
      filePath: segPath,
      speaker: seg.speaker,
      pauseAfterMs: pacing.pauseAfterMs,
      isTransition: pacing.isTransition,
    });
  }

  return {
    engineLabel: `本地代理 TTS (${config.ttsLocalModel})`,
    stitchInputs,
    clipTimings,
  };
}
