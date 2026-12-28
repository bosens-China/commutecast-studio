import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { probeAudioDuration } from './audioMedia.ts';
import { stitchEpisodeAudio, type StitchSegmentInput } from './audioStitcher.ts';
import { ensureAppDirs, ensureJobDir, loadConfig } from './config.ts';
import { cacheCoverFromUrl, resolveSafeCoverPath } from './covers.ts';
import {
  appendEpisodeRecord,
  applySegmentTimestamps,
  buildDefaultBranchLabel,
  type ClipTimingEntry,
} from './episodes.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES, synthesizeWithMimo } from './mimoTts.ts';
import { resolveSegmentPacing } from './pacing.ts';
import { batchSegmentsForGemini, synthesizeCloudTts, synthesizeSegmentViaLocalProxy } from './tts.ts';
import type { ChapterTargetMinutes, EpisodeRecord, ScriptSegment, SpeakerBinding, TtsEngine } from './types.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';
import { detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { listCustomVoices, readVoiceClipBase64 } from './voices.ts';
import { wsHub } from './ws.ts';

export interface SynthesizeEpisodeInput {
  title: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  groupId?: string;
  branchLabel?: string;
  parentEpisodeId?: string;
  sourceJobId?: string;
  targetChapterMinutes?: ChapterTargetMinutes;
  sourceUrl?: string;
  sourceAuthor?: string;
  outline?: string[];
  segments: Array<{ id?: string; speaker: string; style?: string; text: string }>;
  speakerBindings?: SpeakerBinding[];
  ttsEngine?: TtsEngine;
  allowSingleDefaultFallback?: boolean;
  jobId?: string;
}

export interface SynthesizeEpisodeResult {
  episode: EpisodeRecord;
  jobId: string;
  elapsedMs: number;
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (cleaned || 'commutecast-episode').slice(0, 48);
}

function resolveBindingForSpeaker(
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

export async function synthesizeEpisode(
  input: SynthesizeEpisodeInput
): Promise<SynthesizeEpisodeResult> {
  const started = Date.now();
  const config = await loadConfig();
  const engine: TtsEngine = input.ttsEngine ?? config.ttsEngine ?? 'mimo';

  const cleanSegments: ScriptSegment[] = input.segments
    .map((seg, idx) => ({
      id: seg.id || `seg-${idx + 1}`,
      speaker: (seg.speaker || '主播').trim() || '主播',
      style: (seg.style || '自然清晰').trim(),
      text: (seg.text || '').trim(),
    }))
    .filter((seg) => seg.text.length > 0);

  if (cleanSegments.length === 0) {
    throw new Error('播客脚本没有可合成的台词片段。');
  }

  const uniqueSpeakers = Array.from(new Set(cleanSegments.map((s) => s.speaker)));
  const bindingsMap = new Map<string, SpeakerBinding>(
    (input.speakerBindings ?? []).map((b) => [b.speaker, b])
  );
  const resolvedSpeakerBindings: SpeakerBinding[] = uniqueSpeakers.map((spk, idx) =>
    resolveBindingForSpeaker(spk, idx, engine, bindingsMap)
  );

  // Local 3-level fallback guard for multi-speaker scripts
  if (engine === 'local' && uniqueSpeakers.length > 1) {
    const caps = await detectLocalTtsCapabilities();
    const hasDistinctBindings =
      uniqueSpeakers.every((spk) => {
        const b = bindingsMap.get(spk);
        return b && b.source !== 'local-default';
      }) && new Set(uniqueSpeakers.map((spk) => bindingsMap.get(spk)?.voiceId)).size > 1;

    if (!hasDistinctBindings && caps.fallbackLevel === 'single-default' && !input.allowSingleDefaultFallback) {
      throw new Error(
        'LOCAL_SINGLE_DEFAULT_CONFIRM_REQUIRED: 当前本地 TTS 仅检测到单一默认音色且音色库不足 2 个干声。请先在音色库上传/一键生成声线包，或确认以单默认音色继续合成。'
      );
    }
  }

  const jobId =
    input.jobId && /^[a-zA-Z0-9_-]{4,64}$/.test(input.jobId)
      ? input.jobId
      : `syn-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const jobDir = await ensureJobDir(jobId);
  const segDir = path.join(jobDir, 'tts-segments');
  await fs.mkdir(segDir, { recursive: true });

  const stitchInputs: StitchSegmentInput[] = [];
  const clipTimings: ClipTimingEntry[] = [];
  const voiceClipCache = new Map<
    string,
    { base64: string; mimeType: string; referenceText: string }
  >();

  const loadLibraryClip = async (voiceId: string) => {
    const cached = voiceClipCache.get(voiceId);
    if (cached) return cached;
    const loaded = await readVoiceClipBase64(voiceId);
    if (!loaded) throw new Error(`音色库中未找到绑定的音色 ID：${voiceId}`);
    const entry = { base64: loaded.base64, mimeType: loaded.mimeType, referenceText: loaded.voice.referenceText };
    voiceClipCache.set(voiceId, entry);
    return entry;
  };

  let engineLabel = '';

  if (engine === 'gemini') {
    engineLabel = 'Gemini 3.8 TTS（后端批量合成）';
    const batches = batchSegmentsForGemini(cleanSegments, 1650);
    const speakerVoices = uniqueSpeakers.map((spk, idx) => {
      const binding = resolveBindingForSpeaker(spk, idx, 'gemini', bindingsMap);
      return {
        speaker: spk,
        cloudVoice: binding.voiceId || 'Kore',
        style: binding.style,
      };
    });

    let segOffset = 0;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      wsHub.emitProgress(jobId, {
        stage: 'synthesizing',
        progressPct: Math.round(10 + (i / batches.length) * 75),
        currentChunk: i + 1,
        totalChunks: batches.length,
        message: `正在用 Gemini TTS 合成第 ${i + 1}/${batches.length} 批（约 ${batch.reduce((a, b) => a + b.text.length, 0)} 字）...`,
      });
      const res = await synthesizeCloudTts({ segments: batch, speakerVoices, jobId });
      const ext = res.mimeType.includes('mp3') || res.mimeType.includes('mpeg') ? '.mp3' : '.wav';
      const segPath = path.join(segDir, `batch-${String(i).padStart(3, '0')}${ext}`);
      await fs.writeFile(segPath, Buffer.from(res.audioBase64, 'base64'));
      const lastSpk = batch[batch.length - 1].speaker;
      const nextBatchFirstSpk = batches[i + 1]?.[0]?.speaker;
      const pauseAfterMs =
        i < batches.length - 1 ? (nextBatchFirstSpk && nextBatchFirstSpk !== lastSpk ? 300 : 140) : 0;
      const batchDur = await probeAudioDuration(segPath).catch(() =>
        Math.max(1, batch.reduce((a, b) => a + b.text.length, 0) / 4.5)
      );
      clipTimings.push({ segmentIndices: batch.map((_, k) => segOffset + k), durationSec: batchDur, pauseAfterMs });
      segOffset += batch.length;
      stitchInputs.push({ filePath: segPath, speaker: lastSpk });
    }
  } else if (engine === 'mimo') {
    engineLabel = `小米 MiMo-V2.5 (${config.mimoModel})`;
    for (let i = 0; i < cleanSegments.length; i++) {
      const seg = cleanSegments[i];
      const spkIdx = uniqueSpeakers.indexOf(seg.speaker);
      const binding = resolveBindingForSpeaker(seg.speaker, spkIdx, 'mimo', bindingsMap);
      wsHub.emitProgress(jobId, {
        stage: 'synthesizing',
        progressPct: Math.round(10 + (i / cleanSegments.length) * 75),
        currentChunk: i + 1,
        totalChunks: cleanSegments.length,
        message: `正在用小米 MiMo 合成第 ${i + 1}/${cleanSegments.length} 段（${seg.speaker}）...`,
      });

      let audioBytes: Buffer;
      let mimeType: string;
      if (binding.source === 'voice-library') {
        const clip = await loadLibraryClip(binding.voiceId);
        const res = await synthesizeWithMimo({
          text: seg.text,
          style: seg.style || binding.style,
          mode: 'voiceclone',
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
          jobId,
        });
        audioBytes = res.audioBytes;
        mimeType = res.mimeType;
      }

      const ext = mimeType.includes('mpeg') || mimeType.includes('mp3') ? '.mp3' : '.wav';
      const segPath = path.join(segDir, `seg-${String(i).padStart(3, '0')}${ext}`);
      await fs.writeFile(segPath, audioBytes);
      const nextSeg = cleanSegments[i + 1];
      const pacing = resolveSegmentPacing(seg.style, Boolean(nextSeg && nextSeg.speaker !== seg.speaker));
      const clipDur = await probeAudioDuration(segPath).catch(() => Math.max(1, seg.text.length / 4.5));
      clipTimings.push({ segmentIndices: [i], durationSec: clipDur, pauseAfterMs: i < cleanSegments.length - 1 ? pacing.pauseAfterMs : 0 });
      stitchInputs.push({ filePath: segPath, speaker: seg.speaker, pauseAfterMs: pacing.pauseAfterMs });
    }
  } else {
    engineLabel = `本地代理 TTS (${config.ttsLocalModel})`;
    for (let i = 0; i < cleanSegments.length; i++) {
      const seg = cleanSegments[i];
      const nextSeg = cleanSegments[i + 1];
      const pacing = resolveSegmentPacing(seg.style, Boolean(nextSeg && nextSeg.speaker !== seg.speaker));
      const spkIdx = uniqueSpeakers.indexOf(seg.speaker);
      const binding = resolveBindingForSpeaker(seg.speaker, spkIdx, 'local', bindingsMap);
      wsHub.emitProgress(jobId, {
        stage: 'synthesizing',
        progressPct: Math.round(10 + (i / cleanSegments.length) * 75),
        currentChunk: i + 1,
        totalChunks: cleanSegments.length,
        message: `正在通过本地代理 TTS 合成第 ${i + 1}/${cleanSegments.length} 段（${seg.speaker}）...`,
      });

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
      const clipDur = await probeAudioDuration(segPath).catch(() => Math.max(1, seg.text.length / 4.5));
      clipTimings.push({ segmentIndices: [i], durationSec: clipDur, pauseAfterMs: i < cleanSegments.length - 1 ? pacing.pauseAfterMs : 0 });
      stitchInputs.push({ filePath: segPath, speaker: seg.speaker, pauseAfterMs: pacing.pauseAfterMs });
    }
  }

  wsHub.emitProgress(jobId, {
    stage: 'synthesizing',
    progressPct: 90,
    message: '正在通过 ffmpeg 拼接音轨、插入换人停顿并执行响度均衡（loudnorm → MP3）...',
  });

  await ensureAppDirs(config.outputDir);
  const episodeId = `ep-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const episodeTitle = input.title.trim() || '晨途播客';
  const episodeAuthor = input.sourceAuthor?.trim() || 'CommuteCast Studio';
  let resolvedCoverPath = resolveSafeCoverPath(input.coverPath);
  if (!resolvedCoverPath && input.coverUrl && /^https:\/\//i.test(input.coverUrl.trim())) {
    const cached = await cacheCoverFromUrl(input.coverUrl.trim(), episodeId);
    if (cached) resolvedCoverPath = cached.coverPath;
  }

  const fileName = `${sanitizeFileSlug(episodeTitle)}-${episodeId}.mp3`;
  const outputPath = path.join(config.outputDir, fileName);

  const stitched = await stitchEpisodeAudio({
    segments: stitchInputs,
    outputPath,
    speakerChangePauseMs: 300,
    sameSpeakerPauseMs: 140,
    tempDir: segDir,
    metadata: {
      title: episodeTitle,
      artist: episodeAuthor,
      album: '晨途播客工坊',
      comment: input.originalTitle?.trim() ? `Original: ${input.originalTitle.trim()}` : undefined,
      coverPath: resolvedCoverPath,
    },
  });

  const timedSegments = applySegmentTimestamps(cleanSegments, clipTimings, stitched.durationSec);
  const customVoices = resolvedSpeakerBindings.some((b) => b.source === 'voice-library')
    ? await listCustomVoices()
    : [];
  const branchLabel =
    input.branchLabel?.trim() ||
    buildDefaultBranchLabel(engine, resolvedSpeakerBindings, customVoices);

  const episode: EpisodeRecord = {
    id: episodeId,
    title: episodeTitle,
    ...(input.originalTitle?.trim() ? { originalTitle: input.originalTitle.trim() } : {}),
    ...(resolvedCoverPath
      ? { coverPath: resolvedCoverPath, coverUrl: `/api/episodes/${episodeId}/cover` }
      : {}),
    groupId: input.groupId?.trim() || episodeId,
    branchLabel,
    ...(input.parentEpisodeId?.trim() ? { parentEpisodeId: input.parentEpisodeId.trim() } : {}),
    ...(input.sourceJobId?.trim() ? { sourceJobId: input.sourceJobId.trim() } : {}),
    speakerBindings: resolvedSpeakerBindings,
    sourceUrl: input.sourceUrl?.trim() || '',
    sourceAuthor: episodeAuthor,
    createdAt: Date.now(),
    durationSec: stitched.durationSec,
    engineLabel,
    ttsEngine: engine,
    speakers: uniqueSpeakers,
    outline: (input.outline ?? []).filter((item) => item.trim().length > 0),
    segments: timedSegments,
    fileName,
    filePath: stitched.filePath,
    audioMimeType: stitched.mimeType,
    byteSize: stitched.byteSize,
    audioUrl: `/api/episodes/${episodeId}/audio`,
  };

  await appendEpisodeRecord(episode);
  const elapsedMs = Date.now() - started;

  if (engine === 'local') {
    const totalText = cleanSegments.map((s) => s.text).join('\n');
    void recordUsage({
      provider: 'local',
      keyTier: 'local',
      operation: 'tts',
      model: config.ttsLocalModel,
      inputTokens: estimateTextTokens(totalText),
      outputTokens: 0,
      audioDurationSec: stitched.durationSec,
      status: 'ok',
      jobId,
    }).catch(() => undefined);
  }

  wsHub.emitEpisodeCreated(episode);
  wsHub.emitComplete(jobId, {
    jobId,
    kind: 'audio',
    elapsedMs,
    message: `播客单集「${episode.title}」已生成并落盘到 ${config.outputDir}`,
  });

  return { episode, jobId, elapsedMs };
}
