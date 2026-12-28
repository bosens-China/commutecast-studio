import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeAudioDuration } from './audioMedia.ts';
import { getEnhancedEnv } from './envPath.ts';

const execFileAsync = promisify(execFile);

export interface StitchSegmentInput {
  filePath: string;
  speaker: string;
  pauseAfterMs?: number;
}

export interface StitchEpisodeOptions {
  segments: StitchSegmentInput[];
  outputPath: string;
  speakerChangePauseMs?: number;
  sameSpeakerPauseMs?: number;
  tempDir?: string;
}

export interface StitchEpisodeResult {
  filePath: string;
  durationSec: number;
  byteSize: number;
  mimeType: 'audio/mpeg';
}

const LOUDNORM_FILTER = 'loudnorm=I=-16:TP=-1.5:LRA=11';

async function runBatchStitch(
  segments: StitchSegmentInput[],
  outputPath: string,
  options: {
    speakerChangePauseMs: number;
    sameSpeakerPauseMs: number;
    applyLoudnorm: boolean;
    format: 'mp3' | 'wav';
  }
): Promise<void> {
  const args: string[] = ['-y'];

  if (segments.length === 1) {
    args.push('-i', segments[0].filePath);
    const filters = ['aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono'];
    if (options.applyLoudnorm) filters.push(LOUDNORM_FILTER);
    args.push('-af', filters.join(','));
  } else {
    for (const seg of segments) {
      args.push('-i', seg.filePath);
    }

    const filterParts: string[] = [];
    const concatRefs: string[] = [];

    for (let i = 0; i < segments.length; i++) {
      filterParts.push(
        `[${i}:a]aresample=24000,aformat=sample_fmts=fltp:channel_layouts=mono[s${i}]`
      );
      concatRefs.push(`[s${i}]`);

      if (i < segments.length - 1) {
        const isSpeakerChange = segments[i].speaker !== segments[i + 1].speaker;
        const customPause = segments[i].pauseAfterMs;
        const pauseMs =
          typeof customPause === 'number' && customPause > 0
            ? customPause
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
    args.push('-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '24000', '-ac', '1', outputPath);
  } else {
    args.push('-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1', outputPath);
  }

  await execFileAsync('ffmpeg', args, {
    timeout: 300_000,
    maxBuffer: 20 * 1024 * 1024,
    env: getEnhancedEnv(),
  });
}

/**
 * Stitches multi-speaker audio clips with natural speaker-change (300ms) & same-speaker (140ms) pauses,
 * applies EBU R128 loudness normalization (I=-16, TP=-1.5, LRA=11), and encodes to 128k MP3.
 */
export async function stitchEpisodeAudio(
  options: StitchEpisodeOptions
): Promise<StitchEpisodeResult> {
  if (options.segments.length === 0) {
    throw new Error('没有可拼接的音频片段。');
  }

  const speakerChangePauseMs = options.speakerChangePauseMs ?? 300;
  const sameSpeakerPauseMs = options.sameSpeakerPauseMs ?? 140;

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });

  const MAX_FILTER_INPUTS = 30;
  if (options.segments.length <= MAX_FILTER_INPUTS) {
    await runBatchStitch(options.segments, options.outputPath, {
      speakerChangePauseMs,
      sameSpeakerPauseMs,
      applyLoudnorm: true,
      format: 'mp3',
    });
  } else {
    // Stage-batch intermediate WAVs so large episodes never exceed CLI arg limits
    const workDir = options.tempDir || path.dirname(options.outputPath);
    const intermediates: StitchSegmentInput[] = [];
    for (let start = 0; start < options.segments.length; start += MAX_FILTER_INPUTS) {
      const slice = options.segments.slice(start, start + MAX_FILTER_INPUTS);
      const batchWav = path.join(workDir, `_stitch-batch-${start}.wav`);
      await runBatchStitch(slice, batchWav, {
        speakerChangePauseMs,
        sameSpeakerPauseMs,
        applyLoudnorm: false,
        format: 'wav',
      });
      intermediates.push({
        filePath: batchWav,
        speaker: slice[slice.length - 1].speaker,
      });
    }

    try {
      await runBatchStitch(intermediates, options.outputPath, {
        speakerChangePauseMs,
        sameSpeakerPauseMs,
        applyLoudnorm: true,
        format: 'mp3',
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
