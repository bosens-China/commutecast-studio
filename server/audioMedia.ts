import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseSilenceDetectOutput } from './audioPlanner.ts';
import {
  buildLocalServiceTimeoutError,
  buildLocalServiceUnavailableError,
  isNetworkConnectionError,
  isTimeoutError,
} from './doctor.ts';
import { getEnhancedEnv } from './envPath.ts';
import type { AudioChunkPlan, SilenceInterval } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';

const execFileAsync = promisify(execFile);

export async function probeAudioDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 15000, env: getEnhancedEnv() }
    );
    const dur = Number.parseFloat(stdout.trim());
    if (Number.isFinite(dur) && dur > 0) return dur;
  } catch {
    // Fallback to ffmpeg stderr duration parsing
  }

  try {
    await execFileAsync('ffmpeg', ['-i', filePath], { timeout: 15000, env: getEnhancedEnv() });
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? '';
    const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(stderr);
    if (match) {
      return (
        Number.parseInt(match[1], 10) * 3600 +
        Number.parseInt(match[2], 10) * 60 +
        Number.parseFloat(match[3])
      );
    }
  }

  throw new Error('无法读取音频时长，请确认已安装 ffmpeg / ffprobe 且音频文件未损坏。');
}

export async function detectSilencesWithFfmpeg(filePath: string): Promise<SilenceInterval[]> {
  const { stderr } = await execFileAsync(
    'ffmpeg',
    ['-i', filePath, '-af', 'silencedetect=noise=-35dB:d=0.5', '-f', 'null', '-'],
    { timeout: 300_000, maxBuffer: 20 * 1024 * 1024, env: getEnhancedEnv() }
  );
  return parseSilenceDetectOutput(stderr);
}

export async function splitChunkWithFfmpeg(
  sourcePath: string,
  plan: AudioChunkPlan,
  outputPath: string
): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      String(plan.startSec),
      '-t',
      String(plan.durationSec),
      '-i',
      sourcePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '64k',
      outputPath,
    ],
    { timeout: 120_000, env: getEnhancedEnv() }
  );
}

export async function transcribeChunkWithLocalAsr(params: {
  chunkPath: string;
  baseUrl: string;
  model: string;
}): Promise<string> {
  const cleanBase = sanitizeLocalServiceUrl(params.baseUrl);
  const bytes = await fs.readFile(params.chunkPath);
  const blob = new Blob([bytes], { type: 'audio/mpeg' });
  const form = new FormData();
  form.append('file', blob, path.basename(params.chunkPath));
  form.append('model', params.model);

  let res: Response;
  try {
    res = await fetch(`${cleanBase}/v1/audio/transcriptions`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(300_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw buildLocalServiceTimeoutError('asr', cleanBase);
    }
    if (isNetworkConnectionError(err)) {
      throw buildLocalServiceUnavailableError('asr', cleanBase);
    }
    throw err;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `本地 ASR 返回 HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`
    );
  }
  const contentType = res.headers.get('content-type') || '';
  let text = '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as { text?: string; transcript?: string };
    text = (data.text ?? data.transcript ?? '').trim();
  } else {
    text = (await res.text()).trim();
  }
  const approxAudioSec = Math.max(1, Math.round(bytes.byteLength / 8000));
  void recordUsage({
    provider: 'local',
    keyTier: 'local',
    operation: 'asr',
    model: params.model,
    inputTokens: 0,
    outputTokens: estimateTextTokens(text),
    audioDurationSec: approxAudioSec,
    status: 'ok',
  }).catch(() => undefined);
  return text;
}
