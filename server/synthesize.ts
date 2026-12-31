import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { ensureAppDirs, ensureJobDir, loadConfig } from './config.ts';
import { cacheCoverFromUrl, resolveSafeCoverPath } from './covers.ts';
import { getProjectById } from './db/projectsRepo.ts';
import {
  appendEpisodeRecord,
  applySegmentTimestamps,
  buildDefaultBranchLabel,
  getEpisodeById,
} from './episodes.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import type { PronunciationHint } from './scriptValidator.ts';
import {
  resolveBindingForSpeaker,
  synthesizeGeminiBatches,
  synthesizeLocalSegments,
} from './synthesizeEngines.ts';
import type {
  ChapterTargetMinutes,
  EphemeralVoiceClip,
  EpisodeRecord,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
} from './types.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';
import { detectLocalTtsCapabilities, isMlxQwenTtsModel } from './voiceCapabilities.ts';
import { assertSpeakerVoiceBindings } from './voiceCastingGuard.ts';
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
  seriesTitle?: string;
  targetChapterMinutes?: ChapterTargetMinutes;
  sourceUrl?: string;
  sourceAuthor?: string;
  outline?: string[];
  segments: Array<{ id?: string; speaker: string; style?: string; text: string }>;
  speakerBindings?: SpeakerBinding[];
  ephemeralVoiceClips?: Record<string, EphemeralVoiceClip>;
  ttsEngine?: TtsEngine;
  allowDuplicateVoices?: boolean;
  allowSingleDefaultFallback?: boolean;
  pronunciationHints?: PronunciationHint[];
  jobId?: string;
  onProgress?: (progressPct: number, message: string) => void | Promise<void>;
}

export interface SynthesizeEpisodeResult {
  episode: EpisodeRecord;
  jobId: string;
  elapsedMs: number;
}

const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function stripControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    out += raw.charCodeAt(i) < 32 ? ' ' : raw[i];
  }
  return out;
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = stripControlChars(raw)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (cleaned || 'commutecast-episode').slice(0, 48);
}

function sanitizeSeriesFolderName(raw: string): string {
  const cleaned = stripControlChars(raw)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 60)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned || WINDOWS_RESERVED_NAME.test(cleaned)) return '';
  return cleaned;
}

export function resolveEpisodeOutputDir(outputDir: string, seriesTitle?: string): string {
  const root = path.resolve(outputDir);
  const folder = seriesTitle ? sanitizeSeriesFolderName(seriesTitle) : '';
  if (!folder) return root;
  const candidate = path.resolve(root, folder);
  const rel = path.relative(root, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return root;
  return candidate;
}

export async function synthesizeEpisode(
  input: SynthesizeEpisodeInput
): Promise<SynthesizeEpisodeResult> {
  const started = Date.now();
  const config = await loadConfig();
  const engine: TtsEngine = input.ttsEngine ?? config.ttsEngine ?? 'gemini';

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
  const customVoices = await listCustomVoices();
  const localCaps =
    engine === 'local' && uniqueSpeakers.length > 1
      ? await detectLocalTtsCapabilities({ customVoiceCount: customVoices.length })
      : null;

  assertSpeakerVoiceBindings({
    speakers: uniqueSpeakers,
    speakerBindings: resolvedSpeakerBindings,
    ttsEngine: engine,
    customVoices,
    localPresetIds: localCaps?.presetVoices.map((v) => v.id),
    allowDuplicateVoices: Boolean(input.allowDuplicateVoices || input.allowSingleDefaultFallback),
  });

  const pacingProfile = resolveSpeechPacingProfile();
  const jobId =
    input.jobId && /^[a-zA-Z0-9_-]{4,64}$/.test(input.jobId)
      ? input.jobId
      : `syn-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const jobDir = await ensureJobDir(jobId);
  const segDir = path.join(jobDir, 'tts-segments');
  await fs.mkdir(segDir, { recursive: true });

  const ctx = {
    jobId,
    segDir,
    config,
    pacingProfile,
    cleanSegments,
    uniqueSpeakers,
    bindingsMap,
    ephemeralVoiceClips: input.ephemeralVoiceClips,
    pronunciationHints: input.pronunciationHints,
    onProgress: input.onProgress,
  };
  const { engineLabel, stitchInputs, clipTimings } =
    engine === 'gemini' ? await synthesizeGeminiBatches(ctx) : await synthesizeLocalSegments(ctx);

  const stitchMsg = '正在通过 ffmpeg 拼接音轨、插入换人停顿并执行响度均衡（loudnorm → MP3）...';
  wsHub.emitProgress(jobId, {
    stage: 'synthesizing',
    progressPct: 90,
    message: stitchMsg,
  });
  await input.onProgress?.(90, stitchMsg);

  await ensureAppDirs(config.outputDir);
  const episodeId = `ep-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const episodeTitle = input.title.trim() || '耳畔播客';
  const episodeAuthor = input.sourceAuthor?.trim() || 'CommuteCast Studio';
  let resolvedCoverPath = resolveSafeCoverPath(input.coverPath);
  if (!resolvedCoverPath && input.coverUrl && /^https:\/\//i.test(input.coverUrl.trim())) {
    const cached = await cacheCoverFromUrl(input.coverUrl.trim(), episodeId);
    if (cached) resolvedCoverPath = cached.coverPath;
  }

  const parentEp = input.parentEpisodeId?.trim()
    ? await getEpisodeById(input.parentEpisodeId.trim())
    : null;
  const effectiveProjectId = input.projectId?.trim() || parentEp?.projectId;
  const effectiveChapterId = input.chapterId?.trim() || parentEp?.chapterId;
  const effectiveSeriesTitle =
    input.seriesTitle?.trim() ||
    (effectiveProjectId ? getProjectById(effectiveProjectId)?.title : undefined);

  const targetOutputDir = resolveEpisodeOutputDir(config.outputDir, effectiveSeriesTitle);
  await fs.mkdir(targetOutputDir, { recursive: true });
  const inSeriesFolder = targetOutputDir !== path.resolve(config.outputDir);
  const seriesPrefix = effectiveSeriesTitle?.trim() || '';
  const slugSource =
    inSeriesFolder && seriesPrefix && episodeTitle.startsWith(seriesPrefix)
      ? episodeTitle.slice(seriesPrefix.length).replace(/^[\s·\-—:：|]+/, '') || episodeTitle
      : episodeTitle;
  const fileName = `${sanitizeFileSlug(slugSource)}-${episodeId}.mp3`;
  const outputPath = path.join(targetOutputDir, fileName);

  const effectiveTempoFactor =
    engine === 'gemini' && Math.abs(pacingProfile.cloudTempoFactor - 1) >= 0.01
      ? pacingProfile.cloudTempoFactor
      : engine === 'local' && isMlxQwenTtsModel(config.ttsLocalModel)
        ? 1.04
        : undefined;

  const stitched = await stitchEpisodeAudio({
    segments: stitchInputs,
    outputPath,
    pausesMs: pacingProfile.pausesMs,
    tempoFactor: effectiveTempoFactor,
    tempDir: segDir,
    metadata: {
      title: episodeTitle,
      artist: episodeAuthor,
      album: seriesPrefix || '耳畔播客',
      comment: input.originalTitle?.trim() ? `Original: ${input.originalTitle.trim()}` : undefined,
      coverPath: resolvedCoverPath,
    },
  });

  const adjustedTimings = effectiveTempoFactor
    ? clipTimings.map((c) => ({ ...c, durationSec: c.durationSec / effectiveTempoFactor }))
    : clipTimings;
  const timedSegments = applySegmentTimestamps(
    cleanSegments,
    adjustedTimings,
    stitched.durationSec
  );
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
    ...(effectiveProjectId ? { projectId: effectiveProjectId } : {}),
    ...(effectiveChapterId ? { chapterId: effectiveChapterId } : {}),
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
    message: `播客单集「${episode.title}」已生成并落盘到 ${targetOutputDir}`,
  });

  return { episode, jobId, elapsedMs };
}
