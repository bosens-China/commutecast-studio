import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeAudioDuration } from './audioMedia.ts';
import { loadConfig } from './config.ts';
import { findBinaryInEnhancedPath, getEnhancedEnv } from './envPath.ts';
import type { CookiesBrowser, EphemeralVoiceClip, VoiceProfile } from './types.ts';
import { listCustomVoices, saveGeneratedVoiceClip, transcribeVoiceAudioFile } from './voices.ts';
import { extractYouTubeVideoId } from './windowing.ts';

const execFileAsync = promisify(execFile);
const MIN_POLISHED_WAV_BYTES = 16_384;
const SILENCE_POLISH_FILTER =
  'silenceremove=start_periods=1:start_duration=0.05:start_threshold=-40dB:stop_periods=-1:stop_duration=0.45:stop_threshold=-40dB,loudnorm=I=-18:TP=-1.5:LRA=9';

type VocalIsolationMethod = 'demucs' | 'ffmpeg-filter';

interface ExtractYouTubeVoiceInput {
  url: string;
  name?: string;
  persona?: string;
  startSec?: number;
  durationSec?: number;
  isolateVocals?: boolean;
  cookiesBrowser?: CookiesBrowser;
}

interface ExtractYouTubeVoiceResult {
  voice: VoiceProfile;
  voices: VoiceProfile[];
  vocalsIsolated: boolean;
  isolationMethod: VocalIsolationMethod;
  extractedRange: string;
  referenceTextAutoFilled: boolean;
}

export class YouTubeVoiceExtractError extends Error {
  readonly status: 400 | 502 | 504;

  constructor(message: string, status: 400 | 502 | 504 = 502) {
    super(message);
    this.name = 'YouTubeVoiceExtractError';
    this.status = status;
  }
}

const runBin = (bin: string, args: string[], timeout: number) =>
  execFileAsync(bin, args, { timeout, maxBuffer: 10 * 1024 * 1024, env: getEnhancedEnv() });

function formatHms(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  return [Math.floor(safe / 3600), Math.floor((safe % 3600) / 60), safe % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

export function clampYouTubeVoiceRange(startSec?: number, durationSec?: number) {
  const safeStart =
    typeof startSec === 'number' && Number.isFinite(startSec)
      ? Math.max(0, Math.min(36_000, Math.floor(startSec)))
      : 60;
  const safeDur =
    typeof durationSec === 'number' && Number.isFinite(durationSec)
      ? Math.max(4, Math.min(15, Math.round(durationSec)))
      : 8;
  const endSec = safeStart + safeDur + 1;
  const startLabel = formatHms(safeStart);
  const endLabel = formatHms(endSec);
  return {
    startSec: safeStart,
    durationSec: safeDur,
    endSec,
    sectionArg: `*${startLabel}-${endLabel}`,
    extractedRange: `${startLabel} - ${endLabel}`,
  };
}

async function findFileRecursive(rootDir: string, targetName: string): Promise<string | null> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === targetName) return full;
    if (entry.isDirectory()) {
      const nested = await findFileRecursive(full, targetName);
      if (nested) return nested;
    }
  }
  return null;
}

export async function isolateVocalsWithFallback(params: {
  inputPath: string;
  outDir: string;
  isolateVocals?: boolean;
  demucsBin?: string | null;
}): Promise<{ wavPath: string; vocalsIsolated: boolean; isolationMethod: VocalIsolationMethod }> {
  if (params.isolateVocals !== false) {
    const demucsBin =
      params.demucsBin !== undefined ? params.demucsBin : await findBinaryInEnhancedPath('demucs');
    if (demucsBin) {
      const demucsOut = path.join(params.outDir, 'demucs-out');
      await fs.mkdir(demucsOut, { recursive: true });
      try {
        await runBin(
          demucsBin,
          ['--two-stems=vocals', '-n', 'htdemucs', '-o', demucsOut, params.inputPath],
          180_000
        );
        const vocalsPath = await findFileRecursive(demucsOut, 'vocals.wav');
        const st = vocalsPath ? await fs.stat(vocalsPath).catch(() => null) : null;
        if (vocalsPath && st && st.size > MIN_POLISHED_WAV_BYTES) {
          return { wavPath: vocalsPath, vocalsIsolated: true, isolationMethod: 'demucs' };
        }
      } catch {
        // Fall through cleanly to FFmpeg bandpass + denoise filter
      }
    }
  }

  const filteredPath = path.join(params.outDir, 'filtered.wav');
  await runBin(
    'ffmpeg',
    [
      '-y',
      '-i',
      params.inputPath,
      '-af',
      'highpass=f=80,lowpass=f=12000,afftdn=nf=-25',
      '-ar',
      '24000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      filteredPath,
    ],
    60_000
  );
  return { wavPath: filteredPath, vocalsIsolated: false, isolationMethod: 'ffmpeg-filter' };
}

export async function polishVoiceClipToWav(
  inputPath: string,
  outputPath: string,
  maxDurationSec?: number
): Promise<void> {
  const trimArgs =
    typeof maxDurationSec === 'number' && maxDurationSec > 0 ? ['-t', String(maxDurationSec)] : [];
  const runPolish = (filter: string) =>
    runBin(
      'ffmpeg',
      [
        '-y',
        '-i',
        inputPath,
        ...trimArgs,
        '-af',
        filter,
        '-ar',
        '24000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        outputPath,
      ],
      60_000
    );

  await runPolish(SILENCE_POLISH_FILTER);
  const st1 = await fs.stat(outputPath).catch(() => null);
  const dur1 =
    st1 && st1.size > MIN_POLISHED_WAV_BYTES
      ? await probeAudioDuration(outputPath).catch(() => 0)
      : 0;
  if (!st1 || st1.size <= MIN_POLISHED_WAV_BYTES || dur1 < 1.5) {
    await runPolish('loudnorm=I=-18:TP=-1.5:LRA=9');
  }

  const finalStat = await fs.stat(outputPath).catch(() => null);
  if (!finalStat || finalStat.size <= MIN_POLISHED_WAV_BYTES) {
    throw new YouTubeVoiceExtractError(
      '提取的音频片段过短或无有效人声，请调整开始时间后重试。',
      400
    );
  }
}

async function downloadYouTubeAudioSlice(params: {
  canonicalUrl: string;
  sectionArg: string;
  outDir: string;
  cookiesBrowser?: CookiesBrowser;
}): Promise<{ slicePath: string; uploader?: string; title?: string }> {
  const ytDlpBin = await findBinaryInEnhancedPath('yt-dlp');
  if (!ytDlpBin) {
    throw new YouTubeVoiceExtractError('未检测到 yt-dlp，请先在设置中安装依赖后再提取。', 400);
  }
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--download-sections',
    params.sectionArg,
    '--force-keyframes-at-cuts',
    '-f',
    'bestaudio/best',
    '-x',
    '--audio-format',
    'wav',
    '--print',
    'after_move:%(uploader)s\t%(title)s',
    '-o',
    path.join(params.outDir, 'slice.%(ext)s'),
  ];
  if (params.cookiesBrowser && params.cookiesBrowser !== 'none') {
    args.push('--cookies-from-browser', params.cookiesBrowser);
  }
  args.push(params.canonicalUrl);

  let stdout = '';
  try {
    stdout = (await runBin(ytDlpBin, args, 120_000)).stdout || '';
  } catch (err) {
    const code = (err as { killed?: boolean })?.killed ? 504 : 502;
    const msg = err instanceof Error ? err.message : 'yt-dlp 截取音频失败';
    throw new YouTubeVoiceExtractError(
      `YouTube 音频片段截取失败：${msg.split(/\r?\n/).slice(-2).join(' ').slice(0, 200)}`,
      code
    );
  }

  let uploader: string | undefined;
  let title: string | undefined;
  const lastLine = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  if (lastLine?.includes('\t')) {
    const [u, ...rest] = lastLine.split('\t');
    const t = rest.join(' ').trim();
    if (u && u !== 'NA') uploader = u.trim();
    if (t && t !== 'NA') title = t;
  }

  const files = await fs.readdir(params.outDir).catch(() => []);
  const audioFile = files.find((f) => /^slice\.(wav|m4a|mp3|webm|opus|ogg|aac)$/i.test(f));
  if (!audioFile) {
    throw new YouTubeVoiceExtractError(
      '未能在截取目录找到有效音频文件，请检查链接或开始时间。',
      502
    );
  }
  const safeSlicePath = path.resolve(params.outDir, audioFile);
  const resolvedOutDir = path.resolve(params.outDir);
  if (!safeSlicePath.startsWith(`${resolvedOutDir}${path.sep}`)) {
    throw new YouTubeVoiceExtractError('音频切片路径越界，已拒绝读取。', 400);
  }
  return { slicePath: safeSlicePath, uploader, title };
}

export async function extractEphemeralVoiceClipFromYouTube(params: {
  url: string;
  startSec?: number;
  durationSec?: number;
  isolateVocals?: boolean;
  cookiesBrowser?: CookiesBrowser;
}): Promise<{
  clip: EphemeralVoiceClip;
  audioBytes: Buffer;
  uploader?: string;
  title?: string;
  vocalsIsolated: boolean;
  isolationMethod: VocalIsolationMethod;
  extractedRange: string;
  referenceTextAutoFilled: boolean;
}> {
  const videoId = extractYouTubeVideoId(params.url);
  if (!videoId) {
    throw new YouTubeVoiceExtractError(
      '请输入有效的官方 YouTube 视频链接（youtube.com / youtu.be）。',
      400
    );
  }
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const range = clampYouTubeVoiceRange(params.startSec, params.durationSec);
  const config = await loadConfig();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-ephemeral-voice-'));

  try {
    const { slicePath, uploader, title } = await downloadYouTubeAudioSlice({
      canonicalUrl,
      sectionArg: range.sectionArg,
      outDir: tempDir,
      cookiesBrowser: params.cookiesBrowser ?? config.defaultCookiesBrowser,
    });
    const isolated = await isolateVocalsWithFallback({
      inputPath: slicePath,
      outDir: tempDir,
      isolateVocals: params.isolateVocals,
    });
    const polishedPath = path.join(tempDir, 'polished.wav');
    await polishVoiceClipToWav(isolated.wavPath, polishedPath, range.durationSec);

    const audioBytes = await fs.readFile(polishedPath);
    let referenceText = '';
    let referenceTextAutoFilled = false;
    try {
      const asr = await transcribeVoiceAudioFile({
        filePath: polishedPath,
        fileName: `${videoId}.wav`,
        mimeType: 'audio/wav',
        bytes: audioBytes,
      });
      if (asr.text.trim()) {
        referenceText = asr.text.trim().slice(0, 400);
        referenceTextAutoFilled = true;
      }
    } catch {
      // Optional ASR reference text; Base model can still run with audio-only or fallback text
    }

    return {
      clip: {
        base64: audioBytes.toString('base64'),
        mimeType: 'audio/wav',
        referenceText,
      },
      audioBytes,
      uploader,
      title,
      vocalsIsolated: isolated.vocalsIsolated,
      isolationMethod: isolated.isolationMethod,
      extractedRange: range.extractedRange,
      referenceTextAutoFilled,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function extractVoiceFromYouTube(
  input: ExtractYouTubeVoiceInput
): Promise<ExtractYouTubeVoiceResult> {
  const videoId = extractYouTubeVideoId(input.url) ?? 'video';
  const extracted = await extractEphemeralVoiceClipFromYouTube(input);
  const derivedName = (
    input.name?.trim() ||
    extracted.uploader ||
    extracted.title ||
    `YouTube 声线 (${videoId})`
  )
    .replace(/\s+/g, ' ')
    .slice(0, 40);
  const derivedPersona = (
    input.persona?.trim() ||
    (extracted.uploader
      ? `从 ${extracted.uploader} 视频提取的干净人声`
      : '从 YouTube 视频提取的干净人声')
  ).slice(0, 200);

  const voice = await saveGeneratedVoiceClip({
    audioBytes: extracted.audioBytes,
    mimeType: 'audio/wav',
    name: derivedName,
    referenceText: extracted.clip.referenceText,
    persona: derivedPersona,
    source: 'youtube',
  });

  return {
    voice,
    voices: await listCustomVoices(),
    vocalsIsolated: extracted.vocalsIsolated,
    isolationMethod: extracted.isolationMethod,
    extractedRange: extracted.extractedRange,
    referenceTextAutoFilled: extracted.referenceTextAutoFilled,
  };
}
