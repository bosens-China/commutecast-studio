import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  detectSilencesWithFfmpeg,
  probeAudioDuration,
  splitChunkWithFfmpeg,
  transcribeChunkWithLocalAsr,
} from './audioMedia.ts';
import { downloadYouTubeAudioWithYtDlp } from './ytDlpAudio.ts';
import { deduplicateOverlapText, planSilenceAwareChunks } from './audioPlanner.ts';
import { ensureJobDir, isValidJobId, loadConfig, writeJobArtifacts } from './config.ts';
import { transcribeAudioFileWithGemini } from './tts.ts';
import type {
  AudioChunkResult,
  CookiesBrowser,
  EngineMode,
  JobManifest,
  SilenceInterval,
  TranscriptLine,
  TranscriptWindow,
  VideoMeta,
} from './types.ts';
import {
  estimateSpeakerCount,
  formatTimestamp,
  formatTranscriptLines,
  splitTranscriptIntoWindows,
} from './windowing.ts';
import { sanitizeUploadExt } from './urlSecurity.ts';
import { wsHub } from './ws.ts';

export interface AudioExtractOptions {
  jobId?: string;
  uploadedFile?: File;
  filePath?: string;
  url?: string;
  cookiesBrowser?: CookiesBrowser;
  asrMode?: EngineMode;
  asrLocalBaseUrl?: string;
  asrLocalModel?: string;
  windowMinutes?: number;
  chunkTargetSec?: number;
  title?: string;
  splitOnly?: boolean;
  fresh?: boolean;
}

export interface AudioExtractResult {
  jobId: string;
  elapsedMs: number;
  durationSec: number;
  silences: SilenceInterval[];
  chunks: AudioChunkResult[];
  rawText: string;
  timestampedText: string;
  lines?: TranscriptLine[];
  windows: TranscriptWindow[];
  charCount: number;
  detectedSpeakers: number;
  engineLabel: string;
  sourceNote: string;
  resumedChunks: number;
  splitOnly?: boolean;
}

export async function processAudioExtract(
  options: AudioExtractOptions
): Promise<AudioExtractResult> {
  const started = Date.now();
  const config = await loadConfig();
  const asrMode: EngineMode = options.asrMode ?? config.asrMode;
  const asrLocalBaseUrl = options.asrLocalBaseUrl || config.asrLocalBaseUrl;
  const asrLocalModel = options.asrLocalModel || config.asrLocalModel;
  const windowMinutes = Math.min(90, Math.max(15, Math.round(options.windowMinutes ?? 45)));

  const jobId =
    options.jobId && isValidJobId(options.jobId)
      ? options.jobId
      : `aud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const jobDir = await ensureJobDir(jobId);
  const chunksDir = path.join(jobDir, 'chunks');
  await fs.mkdir(chunksDir, { recursive: true });

  let sourcePath = '';
  let title = options.title?.trim() || '音频转写素材';
  const sourceUrl = options.url || '';
  let videoId = '';

  if (options.uploadedFile) {
    const ext = sanitizeUploadExt(options.uploadedFile.name, '.mp3');
    sourcePath = path.join(jobDir, `source${ext}`);
    title = options.title?.trim() || options.uploadedFile.name || title;
    wsHub.emitProgress(jobId, {
      stage: 'downloading',
      progressPct: 8,
      message: `正在流式写入上传文件 ${options.uploadedFile.name || 'audio'} 到本机磁盘...`,
    });
    const nodeStream = Readable.fromWeb(
      options.uploadedFile.stream() as unknown as NodeWebReadableStream
    );
    await pipeline(nodeStream, createWriteStream(sourcePath));
  } else if (options.filePath) {
    sourcePath = path.resolve(options.filePath);
    await fs.access(sourcePath);
    title = options.title?.trim() || path.basename(sourcePath);
  } else if (options.url) {
    wsHub.emitProgress(jobId, {
      stage: 'downloading',
      progressPct: 10,
      message: '正在通过 yt-dlp 下载 YouTube 纯音轨...',
    });
    const dl = await downloadYouTubeAudioWithYtDlp({
      url: options.url,
      jobDir,
      jobId,
      cookiesBrowser: options.cookiesBrowser,
      fresh: options.fresh,
    });
    sourcePath = dl.filePath;
    title = options.title?.trim() || dl.title;
    videoId = dl.videoId;
  } else {
    throw new Error('请上传音视频文件、提供本地文件路径或 YouTube 链接。');
  }

  wsHub.emitProgress(jobId, {
    stage: 'splitting',
    progressPct: 20,
    message: '正在使用 ffmpeg 分析音轨时长与静音换气缝（silencedetect）...',
  });

  const durationSec = await probeAudioDuration(sourcePath);
  const silences = await detectSilencesWithFfmpeg(sourcePath);
  const chunkPlans = planSilenceAwareChunks(durationSec, silences, {
    targetChunkSec: options.chunkTargetSec,
  });

  const chunkResults: AudioChunkResult[] = [];
  for (const plan of chunkPlans) {
    const chunkFile = path.join(chunksDir, `chunk-${String(plan.index).padStart(3, '0')}.mp3`);
    const exists = await fs
      .stat(chunkFile)
      .then((s) => s.size > 0)
      .catch(() => false);
    if (!exists) {
      await splitChunkWithFfmpeg(sourcePath, plan, chunkFile);
    }
    chunkResults.push({ ...plan, filePath: chunkFile });
  }

  wsHub.emitProgress(jobId, {
    stage: 'splitting',
    progressPct: 35,
    message: `静音安全切分完成：共 ${chunkResults.length} 片（检测到 ${silences.length} 处 ≥0.5s 静音缝）`,
    totalChunks: chunkResults.length,
  });

  const meta: VideoMeta = {
    url: sourceUrl,
    videoId: videoId || jobId,
    title,
    author: asrMode === 'local' ? '本地音频转写' : '云端音频转写',
    durationSec: Math.ceil(durationSec),
  };

  if (options.splitOnly) {
    const manifest: JobManifest = {
      jobId,
      kind: 'audio',
      status: 'completed',
      createdAt: started,
      updatedAt: Date.now(),
      meta,
      windowMinutes,
      sourceEngine: 'ffmpeg-silencedetect',
      charCount: 0,
      lineCount: 0,
      detectedSpeakers: 1,
      durationSec,
      windowsCount: 0,
      chunks: chunkResults,
      silences,
    };
    await writeJobArtifacts({
      jobId,
      manifest,
      rawText: '',
      timestampedText: '',
      lines: [],
      windows: [],
    });
    const elapsedMs = Date.now() - started;
    wsHub.emitComplete(jobId, {
      jobId,
      kind: 'audio',
      elapsedMs,
      message: `静音切分完成：${chunkResults.length} 片`,
    });
    return {
      jobId,
      elapsedMs,
      durationSec,
      silences,
      chunks: chunkResults,
      rawText: '',
      timestampedText: '',
      windows: [],
      charCount: 0,
      detectedSpeakers: 1,
      engineLabel: 'FFmpeg Silence Split',
      sourceNote: `静音切分测试：${title}`,
      resumedChunks: 0,
      splitOnly: true,
    };
  }

  let resumedChunks = 0;
  const stitchedParts: string[] = [];
  const allLines: TranscriptLine[] = [];

  for (let i = 0; i < chunkResults.length; i++) {
    const chunk = chunkResults[i];
    const checkpointPath = path.join(
      chunksDir,
      `chunk-${String(chunk.index).padStart(3, '0')}.json`
    );
    let chunkText = '';
    let resumed = false;

    try {
      const saved = JSON.parse(await fs.readFile(checkpointPath, 'utf8')) as { text?: string };
      if (saved.text && saved.text.trim().length > 0) {
        chunkText = saved.text.trim();
        resumed = true;
        resumedChunks += 1;
      }
    } catch {
      // No checkpoint yet
    }

    if (!chunkText) {
      const pct = Math.round(35 + (i / chunkResults.length) * 60);
      wsHub.emitProgress(jobId, {
        stage: 'transcribing',
        progressPct: pct,
        currentChunk: i + 1,
        totalChunks: chunkResults.length,
        message: `正在转写第 ${i + 1}/${chunkResults.length} 片（${formatTimestamp(chunk.startSec)} - ${formatTimestamp(chunk.endSec)}）...`,
      });

      chunkText =
        asrMode === 'local'
          ? await transcribeChunkWithLocalAsr({
              chunkPath: chunk.filePath!,
              baseUrl: asrLocalBaseUrl,
              model: asrLocalModel,
            })
          : await transcribeAudioFileWithGemini({
              filePath: chunk.filePath!,
              mimeType: 'audio/mp3',
              jobId,
              chunkLabel: `第 ${i + 1}/${chunkResults.length} 片转写`,
            });

      await fs.writeFile(
        checkpointPath,
        JSON.stringify(
          {
            index: chunk.index,
            startSec: chunk.startSec,
            endSec: chunk.endSec,
            text: chunkText,
            savedAt: Date.now(),
          },
          null,
          2
        ),
        'utf8'
      );
    }

    const prevPart = stitchedParts[stitchedParts.length - 1] ?? '';
    const cleanedPart =
      i > 0 && chunkResults[i - 1].overlapSec > 0
        ? deduplicateOverlapText(prevPart, chunkText)
        : chunkText;

    stitchedParts.push(cleanedPart);
    const tsLine = `[${formatTimestamp(chunk.startSec)}] ${cleanedPart}`;
    chunk.text = cleanedPart;
    chunk.timestampedText = tsLine;
    chunk.resumed = resumed;

    const sentences = cleanedPart
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const step = sentences.length > 1 ? chunk.durationSec / sentences.length : 0;
    sentences.forEach((sentence, idx) => {
      allLines.push({ startSec: chunk.startSec + idx * step, text: sentence });
    });

    wsHub.emitChunk(jobId, {
      chunkIndex: chunk.index,
      totalChunks: chunkResults.length,
      startSec: chunk.startSec,
      endSec: chunk.endSec,
      text: cleanedPart,
      timestampedText: tsLine,
      charCount: cleanedPart.length,
    });
  }

  const rawText = stitchedParts.filter(Boolean).join('\n\n');
  const { timestampedText } = formatTranscriptLines(allLines);
  const windows = splitTranscriptIntoWindows(allLines, windowMinutes);
  const detectedSpeakers = estimateSpeakerCount(rawText);
  const engineLabel =
    asrMode === 'local' ? `本地 ASR (${asrLocalModel})` : '云端 Gemini 3.5 Transcribe';

  const manifest: JobManifest = {
    jobId,
    kind: 'audio',
    status: 'completed',
    createdAt: started,
    updatedAt: Date.now(),
    meta,
    windowMinutes,
    sourceEngine: asrMode === 'local' ? 'local-asr' : 'gemini-3.5-transcribe',
    charCount: rawText.length,
    lineCount: allLines.length,
    detectedSpeakers,
    durationSec,
    windowsCount: windows.length,
    chunks: chunkResults,
    silences,
  };

  await writeJobArtifacts({
    jobId,
    manifest,
    rawText,
    timestampedText,
    lines: allLines,
    windows,
  });

  const elapsedMs = Date.now() - started;
  wsHub.emitComplete(jobId, {
    jobId,
    kind: 'audio',
    charCount: rawText.length,
    windowCount: windows.length,
    elapsedMs,
    message: `音频转写完成：${rawText.length} 字 · ${chunkResults.length} 片`,
  });

  return {
    jobId,
    elapsedMs,
    durationSec,
    silences,
    chunks: chunkResults,
    rawText,
    timestampedText,
    lines: allLines,
    windows,
    charCount: rawText.length,
    detectedSpeakers,
    engineLabel,
    sourceNote: `音轨转写：${title}（共 ${chunkResults.length} 片）`,
    resumedChunks,
  };
}
