import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnhancedEnv } from './envPath.ts';
import { DownloadStalledError, StallWatchdog } from './stallWatchdog.ts';
import type { CookiesBrowser } from './types.ts';
import { safeKillChild } from './urlSecurity.ts';
import { extractYouTubeVideoId } from './windowing.ts';
import { wsHub } from './ws.ts';

const ALLOWED_COOKIES_BROWSERS = new Set<CookiesBrowser>([
  'none',
  'chrome',
  'safari',
  'edge',
  'firefox',
  'arc',
]);

function parseSizeUnitToBytes(value: number, unit: string): number {
  const u = unit.toLowerCase();
  if (u === 'kib' || u === 'kb') return Math.round(value * 1024);
  if (u === 'mib' || u === 'mb') return Math.round(value * 1024 * 1024);
  if (u === 'gib' || u === 'gb') return Math.round(value * 1024 * 1024 * 1024);
  return Math.round(value);
}

export function parseYtDlpProgressLine(line: string): {
  percent: number;
  downloadedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
} | null {
  const pctMatch = /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*(\d+(?:\.\d+)?)\s*([KMG]?i?B)/i.exec(
    line
  );
  if (!pctMatch) return null;
  const percent = Math.min(100, Math.max(0, Number.parseFloat(pctMatch[1])));
  const totalBytes = parseSizeUnitToBytes(Number.parseFloat(pctMatch[2]), pctMatch[3]);
  const downloadedBytes = Math.round((totalBytes * percent) / 100);

  let speedBytesPerSec = 0;
  const speedMatch = /at\s+(\d+(?:\.\d+)?)\s*([KMG]?i?B)\/s/i.exec(line);
  if (speedMatch) {
    speedBytesPerSec = parseSizeUnitToBytes(Number.parseFloat(speedMatch[1]), speedMatch[2]);
  }
  return { percent, downloadedBytes, totalBytes, speedBytesPerSec };
}

export async function downloadYouTubeAudioWithYtDlp(params: {
  url: string;
  jobDir: string;
  jobId?: string;
  cookiesBrowser?: CookiesBrowser;
  fresh?: boolean;
}): Promise<{ filePath: string; title: string; videoId: string }> {
  const videoId = extractYouTubeVideoId(params.url);
  if (!videoId) {
    throw new Error('无效的 YouTube 链接。');
  }

  if (params.fresh) {
    const existing = await fs.readdir(params.jobDir).catch(() => []);
    await Promise.all(
      existing
        .filter((f) => f.startsWith('source.'))
        .map((f) => fs.rm(path.join(params.jobDir, f), { force: true }).catch(() => undefined))
    );
  }

  const outputTemplate = path.join(params.jobDir, 'source.%(ext)s');
  const args = [
    '--newline',
    '--progress',
    '--continue',
    '-f',
    'bestaudio[ext=m4a]/bestaudio',
    '-x',
    '--audio-format',
    'mp3',
    '--audio-quality',
    '5',
    '-o',
    outputTemplate,
  ];
  if (
    params.cookiesBrowser &&
    params.cookiesBrowser !== 'none' &&
    ALLOWED_COOKIES_BROWSERS.has(params.cookiesBrowser)
  ) {
    args.push('--cookies-from-browser', params.cookiesBrowser);
  }
  args.push(`https://www.youtube.com/watch?v=${videoId}`);

  const taskId = params.jobId || `ytdlp-${videoId}`;
  const startedAt = Date.now();
  let lastPercent = 0;
  let lastDownloaded = 0;
  let lastTotal: number | undefined;
  let lastSpeed = 0;
  let stderrTail = '';
  let stallError: DownloadStalledError | null = null;

  wsHub.emitDownloadStatus({
    taskId,
    kind: 'yt-dlp',
    targetId: videoId,
    status: 'running',
    percent: 0,
    downloadedBytes: 0,
    speedBytesPerSec: 0,
    startedAt,
    elapsedMs: 0,
  });

  await new Promise<void>((resolve, reject) => {
    const child = spawn('yt-dlp', args, {
      shell: false,
      env: getEnhancedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const watchdog = new StallWatchdog({
      stallTimeoutMs: 30_000,
      onStall: ({ stalledForMs, lastProgressBytes }) => {
        stallError = new DownloadStalledError(
          `yt-dlp 音频下载已连续 ${Math.round(stalledForMs / 1000)} 秒无字节进度（已下载 ${(lastProgressBytes / (1024 * 1024)).toFixed(1)} MB）。已自动停止，可直接点击重试进行断点续传，或清空重下。`,
          lastProgressBytes,
          stalledForMs
        );
        safeKillChild(child, 'SIGTERM');
        setTimeout(() => {
          safeKillChild(child, 'SIGKILL');
        }, 2500).unref();
      },
    });
    watchdog.start();

    const handleLine = (line: string) => {
      const parsed = parseYtDlpProgressLine(line);
      if (parsed) {
        lastPercent = parsed.percent;
        lastDownloaded = parsed.downloadedBytes;
        lastTotal = parsed.totalBytes;
        lastSpeed = parsed.speedBytesPerSec;
        watchdog.reportProgress(parsed.downloadedBytes, parsed.speedBytesPerSec > 0);
        const elapsedMs = Date.now() - startedAt;
        wsHub.emitDownloadProgress({
          taskId,
          kind: 'yt-dlp',
          targetId: videoId,
          percent: parsed.percent,
          downloadedBytes: parsed.downloadedBytes,
          totalBytes: parsed.totalBytes,
          speedBytesPerSec: parsed.speedBytesPerSec,
          elapsedMs,
        });
        if (params.jobId) {
          const speedMb = (parsed.speedBytesPerSec / (1024 * 1024)).toFixed(2);
          wsHub.emitProgress(params.jobId, {
            stage: 'downloading',
            progressPct: Math.min(18, Math.round((parsed.percent / 100) * 18)),
            message: `正在下载 YouTube 音轨（${parsed.percent.toFixed(1)}% · ${speedMb} MB/s）...`,
            downloadedBytes: parsed.downloadedBytes,
            totalBytes: parsed.totalBytes,
            speedBytesPerSec: parsed.speedBytesPerSec,
          });
        }
      } else if (/\[ExtractAudio\]|\[Merger\]|\[Fixup/i.test(line)) {
        watchdog.reportProgress(lastDownloaded, true);
      }
    };

    const attach = (stream: NodeJS.ReadableStream | null, collectStderr: boolean) => {
      if (!stream) return;
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        if (collectStderr) stderrTail = `${stderrTail}${chunk}`.slice(-1000);
        const parts = (buf + chunk).split(/\r\n|\n|\r/);
        buf = parts.pop() ?? '';
        for (const p of parts) handleLine(p);
      });
    };
    attach(child.stdout, false);
    attach(child.stderr, true);

    child.on('error', (err) => {
      watchdog.stop();
      wsHub.emitDownloadStatus({
        taskId,
        kind: 'yt-dlp',
        targetId: videoId,
        status: 'failed',
        percent: lastPercent,
        downloadedBytes: lastDownloaded,
        totalBytes: lastTotal,
        speedBytesPerSec: 0,
        startedAt,
        endedAt: Date.now(),
        elapsedMs: Date.now() - startedAt,
        error: err.message,
      });
      reject(err);
    });

    child.on('close', (code) => {
      watchdog.stop();
      const endedAt = Date.now();
      if (stallError) {
        wsHub.emitDownloadStatus({
          taskId,
          kind: 'yt-dlp',
          targetId: videoId,
          status: 'stalled',
          percent: lastPercent,
          downloadedBytes: lastDownloaded,
          totalBytes: lastTotal,
          speedBytesPerSec: 0,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
          error: stallError.message,
          stallReason: stallError.message,
        });
        reject(stallError);
        return;
      }
      if (code === 0) {
        wsHub.emitDownloadStatus({
          taskId,
          kind: 'yt-dlp',
          targetId: videoId,
          status: 'completed',
          percent: 100,
          downloadedBytes: lastDownloaded,
          totalBytes: lastTotal,
          speedBytesPerSec: lastSpeed,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
        });
        resolve();
      } else {
        const msg =
          stderrTail.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 220) ||
          `yt-dlp 退出码 ${code ?? 'unknown'}`;
        wsHub.emitDownloadStatus({
          taskId,
          kind: 'yt-dlp',
          targetId: videoId,
          status: 'failed',
          percent: lastPercent,
          downloadedBytes: lastDownloaded,
          totalBytes: lastTotal,
          speedBytesPerSec: 0,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
          error: msg,
        });
        reject(new Error(`yt-dlp 下载失败：${msg}`));
      }
    });
  });

  const files = await fs.readdir(params.jobDir);
  const downloaded = files.find((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (!downloaded) {
    throw new Error('yt-dlp 未产出音频文件，请确认已安装 yt-dlp 与 ffmpeg。');
  }
  return {
    filePath: path.join(params.jobDir, downloaded),
    title: `YouTube 音频 (${videoId})`,
    videoId,
  };
}
