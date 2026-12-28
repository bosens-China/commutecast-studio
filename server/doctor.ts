import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getJobsRootDir, loadConfig } from './config.ts';
import { findBinaryInEnhancedPath, getEnhancedEnv } from './envPath.ts';
import { isNetworkConnectionError } from './localErrors.ts';
import { detectLocalTtsInstallation } from './localTtsScript.ts';
import type { DoctorCheckItem, DoctorInstallCommands, DoctorReport } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';

const execFileAsync = promisify(execFile);

const INSTALL_COMMANDS: Record<
  'ffmpeg' | 'yt-dlp' | 'python3' | 'mlx-audio' | 'local-asr' | 'local-tts',
  DoctorInstallCommands
> = {
  ffmpeg: {
    macos: 'brew install ffmpeg',
    windows: 'winget install Gyan.FFmpeg',
    linux: 'sudo apt-get install -y ffmpeg',
  },
  'yt-dlp': {
    macos: 'brew install yt-dlp',
    windows: 'winget install yt-dlp.yt-dlp',
    linux: 'pip install -U yt-dlp',
  },
  python3: {
    macos: 'brew install python',
    windows: 'winget install Python.Python.3.12',
    linux: 'sudo apt-get install -y python3 python3-pip',
  },
  'mlx-audio': {
    macos: 'uv tool install --force "mlx-audio[server]"',
  },
  'local-asr': {
    macos:
      'uv tool install "mlx-audio[server]" && mlx_audio.server --host 127.0.0.1 --port 8000 --allowed-origins "*"',
    windows: 'pip install -U funasr uvicorn fastapi && uvicorn local_asr_server:app --port 8000',
    linux: 'pip install -U funasr uvicorn fastapi && uvicorn local_asr_server:app --port 8000',
  },
  'local-tts': {
    macos:
      'uv tool install "mlx-audio[server]" && mlx_audio.server --host 127.0.0.1 --port 8001 --allowed-origins "*"',
    windows: '~/.commutecast/local-tts/.venv/Scripts/python.exe ~/.commutecast/local-tts/server.py',
    linux: '~/.commutecast/local-tts/.venv/bin/python ~/.commutecast/local-tts/server.py',
  },
};

export interface LocalPingResult {
  ok: boolean;
  latencyMs: number;
  status?: number;
  models?: string[];
  message: string;
}

export {
  buildLocalServiceTimeoutError,
  buildLocalServiceUnavailableError,
  isNetworkConnectionError,
  isTimeoutError,
  LocalServiceTimeoutError,
  LocalServiceUnavailableError,
} from './localErrors.ts';

export async function pingLocalEndpoint(baseUrl: string): Promise<LocalPingResult> {
  const started = Date.now();
  let clean = baseUrl.trim();
  try {
    clean = sanitizeLocalServiceUrl(baseUrl);
    const res = await fetch(`${clean}/v1/models`, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        status: res.status,
        message: `服务返回 HTTP ${res.status}，请确认 OpenAI 兼容接口路径 /v1/models`,
      };
    }

    let models: string[] = [];
    try {
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      if (Array.isArray(data.data)) {
        models = data.data.map((m) => m.id ?? '').filter(Boolean);
      }
    } catch {
      // Some local servers return plain text or empty JSON on /v1/models
    }

    return {
      ok: true,
      latencyMs,
      status: res.status,
      models,
      message:
        models.length > 0
          ? `连接正常（${latencyMs} ms · ${models.length} 个模型）`
          : `连接正常（HTTP ${res.status} · ${latencyMs} ms）`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message = isNetworkConnectionError(err)
      ? `本地服务未启动或拒绝连接（${clean}）`
      : `本地服务不可达（${err instanceof Error ? err.message : '无法连接'}）`;
    return {
      ok: false,
      latencyMs,
      message,
    };
  }
}

export function parseConciseCliVersion(
  cmd: 'ffmpeg' | 'yt-dlp' | 'python3',
  rawFirstLine?: string
): string | undefined {
  const line = rawFirstLine?.trim();
  if (!line) return undefined;
  if (cmd === 'ffmpeg') {
    const m = /ffmpeg\s+version\s+([^\s]+)/i.exec(line);
    return m ? m[1] : line.split(/\s+/)[0];
  }
  if (cmd === 'python3') {
    const m = /python\s+([^\s]+)/i.exec(line);
    return m ? m[1] : line.split(/\s+/)[0];
  }
  return line.replace(/^v/i, '').split(/\s+/)[0];
}

async function checkPython3Binary(): Promise<{ found: boolean; version?: string; error?: string }> {
  const candidates: Array<{ bin: string; args: string[] }> =
    process.platform === 'win32'
      ? [
          { bin: 'python', args: ['--version'] },
          { bin: 'python3', args: ['--version'] },
          { bin: 'py', args: ['-3', '--version'] },
        ]
      : [
          { bin: 'python3', args: ['--version'] },
          { bin: 'python', args: ['--version'] },
        ];

  let lastError: string | undefined;
  for (const { bin, args } of candidates) {
    try {
      const { stdout, stderr } = await execFileAsync(bin, args, {
        timeout: 8000,
        env: getEnhancedEnv(),
      });
      const firstLine = (stdout || stderr || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      const version = parseConciseCliVersion('python3', firstLine);
      if (version && /^3\./.test(version)) {
        return { found: true, version };
      }
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code !== 'ENOENT') lastError = e.message;
    }
  }
  return lastError ? { found: false, error: lastError } : { found: false };
}

async function checkCliBinary(
  cmd: 'ffmpeg' | 'yt-dlp' | 'python3',
  args: string[]
): Promise<{ found: boolean; version?: string; error?: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: 8000,
      env: getEnhancedEnv(),
    });
    const firstLine = (stdout || stderr || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return { found: true, version: parseConciseCliVersion(cmd, firstLine) };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      return { found: false };
    }
    return { found: false, error: e.message };
  }
}

async function getFreeDiskBytes(targetDir: string): Promise<number> {
  let probePath = path.resolve(targetDir);
  for (let i = 0; i < 6; i++) {
    try {
      const stats = await fs.statfs(probePath);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      const parent = path.dirname(probePath);
      if (parent === probePath) break;
      probePath = parent;
    }
  }
  return -1;
}

function formatGb(bytes: number): string {
  if (bytes < 0) return '未知';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function runDoctor(options?: {
  asrBaseUrl?: string;
  ttsBaseUrl?: string;
}): Promise<DoctorReport> {
  const config = await loadConfig();
  const asrBaseUrl = options?.asrBaseUrl?.trim() || config.asrLocalBaseUrl;
  const ttsBaseUrl = options?.ttsBaseUrl?.trim() || config.ttsLocalBaseUrl;
  const jobsDir = getJobsRootDir();
  const outputDir = config.outputDir;

  const isMacArm64 = process.platform === 'darwin' && process.arch === 'arm64';
  const [
    ffmpegRes,
    ytDlpRes,
    pythonRes,
    mlxAudioPath,
    localTtsEnv,
    asrPing,
    ttsPing,
    cacheFree,
    outputFree,
  ] = await Promise.all([
    checkCliBinary('ffmpeg', ['-version']),
    checkCliBinary('yt-dlp', ['--version']),
    checkPython3Binary(),
    isMacArm64 ? findBinaryInEnhancedPath('mlx_audio.server') : Promise.resolve(null),
    isMacArm64
      ? Promise.resolve({ installed: false, pythonPath: '', serverPath: '' })
      : detectLocalTtsInstallation(),
    pingLocalEndpoint(asrBaseUrl),
    pingLocalEndpoint(ttsBaseUrl),
    getFreeDiskBytes(jobsDir),
    getFreeDiskBytes(outputDir),
  ]);

  const localTtsInstalled = isMacArm64 ? mlxAudioPath !== null : localTtsEnv.installed;

  const checks: DoctorCheckItem[] = [
    {
      id: 'ffmpeg',
      label: 'FFmpeg（静音切分与音频拼接）',
      status: ffmpegRes.found ? 'ok' : 'missing',
      version: ffmpegRes.version,
      detail: ffmpegRes.found
        ? '已安装并就绪，可执行长音频静音切分与后期拼接'
        : '未检测到 ffmpeg，无法执行长音频静音切分与后期拼接',
      requiredFor: 'audio-split',
      installTarget: 'ffmpeg',
      installCommands: INSTALL_COMMANDS.ffmpeg,
    },
    {
      id: 'yt-dlp',
      label: 'yt-dlp（无字幕音频抓取与 Cookie 兜底）',
      status: ytDlpRes.found ? 'ok' : 'warn',
      version: ytDlpRes.version,
      detail: ytDlpRes.found
        ? '已安装并就绪，支持无字幕音频下载与 Cookie 兜底'
        : '未检测到 yt-dlp（有字幕 YouTube 视频不受影响；仅在无字幕音频下载或需浏览器 Cookie 时需要）',
      requiredFor: 'youtube-fallback',
      installTarget: 'yt-dlp',
      installCommands: INSTALL_COMMANDS['yt-dlp'],
    },
    {
      id: 'python3',
      label: 'Python 3（本地模型运行环境）',
      status: pythonRes.found ? 'ok' : 'warn',
      version: pythonRes.version,
      detail: pythonRes.found
        ? '已安装并就绪，可运行本地语音模型服务'
        : '未检测到 python3（纯云端模式不需要，运行本地语音模型时需要）',
      requiredFor: 'local',
      installTarget: 'python3',
      installCommands: INSTALL_COMMANDS.python3,
    },
    ...(isMacArm64
      ? [
          {
            id: 'mlx-audio' as const,
            label: 'mlx-audio（Apple Silicon 本地 ASR/TTS 引擎）',
            status: mlxAudioPath ? ('ok' as const) : ('warn' as const),
            detail: mlxAudioPath
              ? `已安装（${mlxAudioPath}），可启动本地 MLX 语音服务`
              : '未检测到 mlx_audio.server（纯云端模式不需要；M 系列芯片本地 0 元语音合成与转写推荐安装）',
            requiredFor: 'local' as const,
            installTarget: 'mlx-audio' as const,
            installCommands: INSTALL_COMMANDS['mlx-audio'],
          },
        ]
      : []),
    {
      id: 'local-asr',
      label: `本地 ASR 服务（${asrBaseUrl}）`,
      status: asrPing.ok ? 'ok' : config.asrMode === 'local' ? 'error' : 'warn',
      detail: asrPing.message,
      requiredFor: 'local',
      ...(isMacArm64 && mlxAudioPath && !asrPing.ok ? { runtimeAction: 'start-asr' as const } : {}),
      installCommands: INSTALL_COMMANDS['local-asr'],
    },
    {
      id: 'local-tts',
      label: `本地 TTS 服务（${ttsBaseUrl}）`,
      status: ttsPing.ok ? 'ok' : config.ttsMode === 'local' ? 'error' : 'warn',
      detail: ttsPing.ok
        ? ttsPing.message
        : localTtsInstalled
          ? `${ttsPing.message}（本机已安装本地克隆服务环境，可直接点击「立即启动」）`
          : `${ttsPing.message}（未检测到本地克隆环境，可点击「一键安装」自动部署）`,
      requiredFor: 'local',
      ...(ttsPing.ok
        ? {}
        : localTtsInstalled
          ? { runtimeAction: 'start-tts' as const }
          : { installTarget: 'local-tts' as const }),
      installCommands: INSTALL_COMMANDS['local-tts'],
    },
    {
      id: 'disk-cache',
      label: `缓存与任务目录（${jobsDir}）`,
      status:
        cacheFree < 0
          ? 'warn'
          : cacheFree < 200 * 1024 * 1024
            ? 'error'
            : cacheFree < 2 * 1024 * 1024 * 1024
              ? 'warn'
              : 'ok',
      detail: `可用磁盘空间：${formatGb(cacheFree)}`,
      requiredFor: 'storage',
    },
    {
      id: 'disk-output',
      label: `播客输出目录（${outputDir}）`,
      status:
        outputFree < 0
          ? 'warn'
          : outputFree < 200 * 1024 * 1024
            ? 'error'
            : outputFree < 2 * 1024 * 1024 * 1024
              ? 'warn'
              : 'ok',
      detail: `可用磁盘空间：${formatGb(outputFree)}`,
      requiredFor: 'storage',
    },
  ];

  const hasError = checks.some((c) => c.status === 'error');
  return {
    ok: !hasError,
    platform: process.platform,
    checkedAt: Date.now(),
    checks,
    diskFreeBytes: Math.max(0, cacheFree >= 0 ? cacheFree : outputFree),
    outputDir,
    jobsDir,
  };
}
