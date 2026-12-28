import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { ensureAppDirs, ensureJobDir, loadConfig } from './config.ts';
import { cacheCoverFromUrl, resolveSafeCoverPath } from './covers.ts';
import {
  appendEpisodeRecord,
  applySegmentTimestamps,
  buildDefaultBranchLabel,
} from './episodes.ts';
import {
  resolveBindingForSpeaker,
  synthesizeGeminiBatches,
  synthesizeLocalSegments,
  synthesizeMimoSegments,
} from './synthesizeEngines.ts';
import type {
  ChapterTargetMinutes,
  EpisodeRecord,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
} from './types.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';
import { detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { listCustomVoices } from './voices.ts';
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
  projectId?: string;
  chapterId?: string;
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

    if (
      !hasDistinctBindings &&
      caps.fallbackLevel === 'single-default' &&
      !input.allowSingleDefaultFallback
    ) {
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

  const ctx = { jobId, segDir, config, cleanSegments, uniqueSpeakers, bindingsMap };
  const { engineLabel, stitchInputs, clipTimings } =
    engine === 'gemini'
      ? await synthesizeGeminiBatches(ctx)
      : engine === 'mimo'
        ? await synthesizeMimoSegments(ctx)
        : await synthesizeLocalSegments(ctx);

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
    ...(input.projectId?.trim() ? { projectId: input.projectId.trim() } : {}),
    ...(input.chapterId?.trim() ? { chapterId: input.chapterId.trim() } : {}),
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
