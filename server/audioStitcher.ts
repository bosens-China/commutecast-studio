import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeAudioDuration } from './audioMedia.ts';
import { getEnhancedEnv } from './envPath.ts';
import { DEFAULT_SPEECH_PACING } from './longVideo/durationBudget.ts';

const execFileAsync = promisify(execFile);

export interface StitchSegmentInput {
  filePath: string;
  speaker: string;
  pauseAfterMs?: number;
  isTransition?: boolean;
}

interface StitchPausesMs {
  sameSpeaker: number;
  turnChange: number;
  transition: number;
}

interface StitchEpisodeMetadata {
  title?: string;
  artist?: string;
  album?: string;
  comment?: string;
  coverPath?: string;
}

export interface StitchEpisodeOptions {
  segments: StitchSegmentInput[];
  outputPath: string;
  pausesMs?: StitchPausesMs;
  speakerChangePauseMs?: number;
  sameSpeakerPauseMs?: number;
  tempoFactor?: number;
  tempDir?: string;
  metadata?: StitchEpisodeMetadata;
}

export interface StitchEpisodeResult {
  filePath: string;
  durationSec: number;
  byteSize: number;
  mimeType: 'audio/mpeg';
}

const LOUDNORM_FILTER = 'loudnorm=I=-16:TP=-1.5:LRA=11';

function normalizeTempoFactor(raw?: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const clamped = Math.max(0.75, Math.min(1.25, raw));
  return Math.abs(clamped - 1) >= 0.01 ? Number(clamped.toFixed(3)) : undefined;
}

async function isReadableFile(filePath?: string): Promise<boolean> {
  if (!filePath) return false;
  try {
    const st = await fs.stat(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function appendMp3MetadataArgs(
  args: string[],
  metadata: StitchEpisodeMetadata | undefined,
  coverInputIndex: number | null
): void {
  args.push('-id3v2_version', '3');
  if (metadata?.title?.trim()) args.push('-metadata', `title=${metadata.title.trim()}`);
  if (metadata?.artist?.trim()) args.push('-metadata', `artist=${metadata.artist.trim()}`);
  args.push('-metadata', `album=${metadata?.album?.trim() || '耳畔播客'}`);
  if (metadata?.comment?.trim()) args.push('-metadata', `comment=${metadata.comment.trim()}`);

  if (coverInputIndex !== null && metadata?.coverPath) {
    const ext = path.extname(metadata.coverPath).toLowerCase();
    // ID3v2.3 APIC supports MJPEG/PNG directly; transcode WebP to MJPEG for universal player compatibility
    const videoCodec = ext === '.webp' ? 'mjpeg' : 'copy';
    args.push(
      '-map',
      `${coverInputIndex}:v`,
      '-c:v',
      videoCodec,
      '-disposition:v:0',
      'attached_pic',
      '-metadata:s:v',
      'title=Album cover',
      '-metadata:s:v',
      'comment=Cover (front)'
    );
  }
}

async function runBatchStitch(
  segments: StitchSegmentInput[],
  outputPath: string,
  options: {
    speakerChangePauseMs: number;
    sameSpeakerPauseMs: number;
    transitionPauseMs: number;
    tempoFactor?: number;
    applyLoudnorm: boolean;
    format: 'mp3' | 'wav';
    metadata?: StitchEpisodeMetadata;
    includeCover?: boolean;
  }
): Promise<void> {
  const args: string[] = ['-y'];
  const tempo = normalizeTempoFactor(options.tempoFactor);
  const attachCover =
    options.format === 'mp3' &&
    Boolean(options.includeCover) &&
    (await isReadableFile(options.metadata?.coverPath));

  if (segments.length === 1) {
    args.push('-i', segments[0].filePath);
    if (attachCover && options.metadata?.coverPath) {
      args.push('-i', options.metadata.coverPath);
    }
    const filters = ['aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono'];
    if (tempo) filters.push(`atempo=${tempo.toFixed(3)}`);
    if (options.applyLoudnorm) filters.push(LOUDNORM_FILTER);
    if (attachCover) {
      args.push('-map', '0:a');
    }
    args.push('-af', filters.join(','));
  } else {
    for (const seg of segments) {
      args.push('-i', seg.filePath);
    }
    if (attachCover && options.metadata?.coverPath) {
      args.push('-i', options.metadata.coverPath);
    }

    const filterParts: string[] = [];
    const concatRefs: string[] = [];

    for (let i = 0; i < segments.length; i++) {
      const tempoFilter = tempo ? `,atempo=${tempo.toFixed(3)}` : '';
      filterParts.push(
        `[${i}:a]aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono${tempoFilter}[s${i}]`
      );
      concatRefs.push(`[s${i}]`);

      if (i < segments.length - 1) {
        const isSpeakerChange = segments[i].speaker !== segments[i + 1].speaker;
        const customPause = segments[i].pauseAfterMs;
        const pauseMs =
          typeof customPause === 'number' && customPause > 0
            ? customPause
            : segments[i].isTransition
              ? options.transitionPauseMs
              : isSpeakerChange
                ? options.speakerChangePauseMs
                : options.sameSpeakerPauseMs;
        const pauseSec = Math.max(0.02, pauseMs / 1000).toFixed(3);
        filterParts.push(
          `anullsrc=r=24000:cl=mono,atrim=duration=${pauseSec},aformat=sample_fmts=fltp:channel_layouts=mono[g${i}]`
        );
        concatRefs.push(`[g${i}]`);
      }
    }

    const concatOut = options.applyLoudnorm ? '[joined]' : '[out]';
    filterParts.push(`${concatRefs.join('')}concat=n=${concatRefs.length}:v=0:a=1${concatOut}`);
    if (options.applyLoudnorm) {
      filterParts.push(`[joined]${LOUDNORM_FILTER}[out]`);
    }

    args.push('-filter_complex', filterParts.join(';'), '-map', '[out]');
  }

  if (options.format === 'mp3') {
    args.push('-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '24000', '-ac', '1');
    appendMp3MetadataArgs(args, options.metadata, attachCover ? segments.length : null);
    args.push(outputPath);
  } else {
    args.push('-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1', outputPath);
  }

  await execFileAsync('ffmpeg', args, {
    timeout: 300_000,
    maxBuffer: 20 * 1024 * 1024,
    env: getEnhancedEnv(),
  });
}

async function runFinalMp3StitchWithCoverFallback(
  segments: StitchSegmentInput[],
  outputPath: string,
  options: {
    speakerChangePauseMs: number;
    sameSpeakerPauseMs: number;
    transitionPauseMs: number;
    tempoFactor?: number;
    metadata?: StitchEpisodeMetadata;
  }
): Promise<void> {
  const hasCover = await isReadableFile(options.metadata?.coverPath);
  if (!hasCover) {
    await runBatchStitch(segments, outputPath, {
      ...options,
      applyLoudnorm: true,
      format: 'mp3',
      includeCover: false,
    });
    return;
  }

  try {
    await runBatchStitch(segments, outputPath, {
      ...options,
      applyLoudnorm: true,
      format: 'mp3',
      includeCover: true,
    });
  } catch {
    // Graceful fallback: malformed/corrupt cover image should never abort MP3 synthesis
    await runBatchStitch(segments, outputPath, {
      ...options,
      applyLoudnorm: true,
      format: 'mp3',
      includeCover: false,
    });
  }
}

/**
 * Stitches multi-speaker audio clips with scientific pacing structural pauses
 * (default: DEFAULT_SPEECH_PACING.pausesMs = 220/340/680 ms),
 * applies EBU R128 loudness normalization (I=-16, TP=-1.5, LRA=11), and encodes to 128k MP3.
 */
export async function stitchEpisodeAudio(
  options: StitchEpisodeOptions
): Promise<StitchEpisodeResult> {
  if (options.segments.length === 0) {
    throw new Error('没有可拼接的音频片段。');
  }

  const speakerChangePauseMs =
    options.pausesMs?.turnChange ??
    options.speakerChangePauseMs ??
    DEFAULT_SPEECH_PACING.pausesMs.turnChange;
  const sameSpeakerPauseMs =
    options.pausesMs?.sameSpeaker ??
    options.sameSpeakerPauseMs ??
    DEFAULT_SPEECH_PACING.pausesMs.sameSpeaker;
  const transitionPauseMs =
    options.pausesMs?.transition ?? DEFAULT_SPEECH_PACING.pausesMs.transition;

  const tempoFactor = normalizeTempoFactor(options.tempoFactor);

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });

  const MAX_FILTER_INPUTS = 30;
  if (options.segments.length <= MAX_FILTER_INPUTS) {
    await runFinalMp3StitchWithCoverFallback(options.segments, options.outputPath, {
      speakerChangePauseMs,
      sameSpeakerPauseMs,
      transitionPauseMs,
      tempoFactor,
      metadata: options.metadata,
    });
  } else {
    // Stage-batch intermediate WAVs so large episodes never exceed CLI arg limits.
    // Apply tempoFactor ONLY during stage 1 so each speech clip is stretched once while pauses stay exact.
    const workDir = options.tempDir || path.dirname(options.outputPath);
    const batchTag = crypto.randomBytes(4).toString('hex');
    const intermediates: StitchSegmentInput[] = [];
    try {
      for (let start = 0; start < options.segments.length; start += MAX_FILTER_INPUTS) {
        const slice = options.segments.slice(start, start + MAX_FILTER_INPUTS);
        const nextFirst = options.segments[start + MAX_FILTER_INPUTS];
        const batchWav = path.join(workDir, `_stitch-${batchTag}-${start}.wav`);
        await runBatchStitch(slice, batchWav, {
          speakerChangePauseMs,
          sameSpeakerPauseMs,
          transitionPauseMs,
          tempoFactor,
          applyLoudnorm: false,
          format: 'wav',
        });
        const tail = slice[slice.length - 1];
        const boundaryPauseMs =
          typeof tail.pauseAfterMs === 'number' && tail.pauseAfterMs > 0
            ? tail.pauseAfterMs
            : tail.isTransition
              ? transitionPauseMs
              : nextFirst && tail.speaker !== nextFirst.speaker
                ? speakerChangePauseMs
                : sameSpeakerPauseMs;
        intermediates.push({
          filePath: batchWav,
          speaker: tail.speaker,
          pauseAfterMs: boundaryPauseMs,
          isTransition: tail.isTransition,
        });
      }

      await runFinalMp3StitchWithCoverFallback(intermediates, options.outputPath, {
        speakerChangePauseMs,
        sameSpeakerPauseMs,
        transitionPauseMs,
        metadata: options.metadata,
      });
    } finally {
      await Promise.all(
        intermediates.map((item) => fs.rm(item.filePath, { force: true }).catch(() => undefined))
      );
    }
  }

  const [stat, durationSec] = await Promise.all([
    fs.stat(options.outputPath),
    probeAudioDuration(options.outputPath),
  ]);

  return {
    filePath: options.outputPath,
    durationSec: Number(durationSec.toFixed(2)),
    byteSize: stat.size,
    mimeType: 'audio/mpeg',
  };
}
