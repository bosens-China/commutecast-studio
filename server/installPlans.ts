import fs from 'node:fs/promises';
import { findBinaryInEnhancedPath } from './envPath.ts';
import {
  DEFAULT_LOCAL_TTS_MODEL_ID,
  getLocalTtsModelDir,
  getLocalTtsRootDir,
  getLocalTtsVenvDir,
  getLocalTtsVenvPython,
  LOCAL_TTS_PYTHON_PACKAGES,
  writeLocalTtsServerScript,
} from './localTtsScript.ts';
import type { InstallMirror, InstallPlan, InstallTarget } from './types.ts';

const ALLOWLIST_TARGETS = new Set<InstallTarget>([
  'yt-dlp',
  'ffmpeg',
  'python3',
  'mlx-audio',
  'local-tts',
]);
const ALLOWLIST_MIRRORS = new Set<InstallMirror>(['official', 'china']);
const CHINA_PYPI_INDEX = 'https://pypi.tuna.tsinghua.edu.cn/simple';

export class InstallValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'InstallValidationError';
  }
}

export function parseInstallTarget(raw: string | undefined): InstallTarget {
  const trimmed = (raw || '').trim() as InstallTarget;
  if (!ALLOWLIST_TARGETS.has(trimmed)) {
    throw new InstallValidationError(
      `不支持的安装目标「${raw || ''}」。仅允许安装受信任白名单依赖：yt-dlp、ffmpeg、python3、mlx-audio、local-tts。`
    );
  }
  return trimmed;
}

export function parseInstallMirror(raw: string | undefined): InstallMirror {
  if (!raw) return 'official';
  const trimmed = raw.trim() as InstallMirror;
  if (!ALLOWLIST_MIRRORS.has(trimmed)) {
    throw new InstallValidationError('镜像源仅支持 official 或 china。');
  }
  return trimmed;
}

export interface InstallStepSpec {
  label: string;
  binary: string;
  args: string[];
  cwd?: string;
  envOverrides?: Record<string, string>;
  beforeRun?: () => Promise<void>;
  writeOnly?: boolean;
}

export interface ResolvedInstallSpec extends InstallPlan {
  envOverrides?: Record<string, string>;
  steps?: InstallStepSpec[];
}

function buildHomebrewChinaEnv(): Record<string, string> {
  return {
    HOMEBREW_API_DOMAIN: 'https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles/api',
    HOMEBREW_BOTTLE_DOMAIN: 'https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles',
    HOMEBREW_PIP_INDEX_URL: CHINA_PYPI_INDEX,
  };
}

function formatCommandDisplay(binary: string, args: string[]): string {
  return [binary, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' ');
}

function makePlan(
  target: InstallTarget,
  mirror: InstallMirror,
  binary: string,
  args: string[],
  note: string,
  envOverrides?: Record<string, string>
): ResolvedInstallSpec {
  return {
    target,
    mirror,
    binary,
    args,
    commandDisplay: formatCommandDisplay(binary, args),
    note,
    ...(envOverrides ? { envOverrides } : {}),
  };
}

function uvIndexArgs(mirror: InstallMirror): string[] {
  return mirror === 'china' ? ['--index-url', CHINA_PYPI_INDEX] : [];
}

function pipIndexArgs(mirror: InstallMirror): string[] {
  return mirror === 'china' ? ['-i', CHINA_PYPI_INDEX] : [];
}

function buildMlxAudioPlan(
  target: 'mlx-audio' | 'local-tts',
  mirror: InstallMirror,
  hasUv: boolean
): ResolvedInstallSpec {
  if (hasUv) {
    const args = ['tool', 'install', '--force', ...uvIndexArgs(mirror), 'mlx-audio[server]'];
    const note =
      mirror === 'china'
        ? '将使用 uv tool 独立虚拟环境安装 mlx-audio[server]（清华 PyPI 镜像加速），产物落于 ~/.local/bin/mlx_audio.server。'
        : '将使用 uv tool 独立虚拟环境安装 mlx-audio[server]，产物落于 ~/.local/bin/mlx_audio.server。';
    return makePlan(target, mirror, 'uv', args, note);
  }
  const args = ['-m', 'pip', 'install', '-U', ...pipIndexArgs(mirror), 'mlx-audio[server]'];
  return makePlan(
    target,
    mirror,
    'python3',
    args,
    '未检测到 uv，将改用 python3 pip 安装 mlx-audio[server]。'
  );
}

function buildWindowsLinuxLocalTtsPlan(
  platform: NodeJS.Platform,
  mirror: InstallMirror,
  hasUv: boolean
): ResolvedInstallSpec {
  const rootDir = getLocalTtsRootDir();
  const venvDir = getLocalTtsVenvDir();
  const venvPython = getLocalTtsVenvPython(platform);
  const modelDir = getLocalTtsModelDir(DEFAULT_LOCAL_TTS_MODEL_ID);
  const pkgs = [...LOCAL_TTS_PYTHON_PACKAGES];

  const venvBinary = hasUv ? 'uv' : platform === 'win32' ? 'python' : 'python3';
  const venvArgs = hasUv ? ['venv', '--python', '3.12', venvDir] : ['-m', 'venv', venvDir];
  const pipBinary = hasUv ? 'uv' : venvPython;
  const pipArgs = hasUv
    ? ['pip', 'install', '--python', venvPython, ...uvIndexArgs(mirror), ...pkgs]
    : ['-m', 'pip', 'install', '-U', ...pipIndexArgs(mirror), ...pkgs];

  const downloadCode =
    mirror === 'china'
      ? 'import sys; from modelscope.hub.snapshot_download import snapshot_download; print(snapshot_download(model_id=sys.argv[1], local_dir=sys.argv[2]), flush=True)'
      : 'import sys; from huggingface_hub import snapshot_download; print(snapshot_download(repo_id=sys.argv[1], local_dir=sys.argv[2]), flush=True)';
  const downloadArgs = ['-c', downloadCode, DEFAULT_LOCAL_TTS_MODEL_ID, modelDir];

  const steps: InstallStepSpec[] = [
    {
      label: '创建 Python 3.12 隔离虚拟环境',
      binary: venvBinary,
      args: venvArgs,
      beforeRun: async () => {
        await fs.mkdir(rootDir, { recursive: true });
      },
    },
    {
      label: '安装 PyTorch 与 Qwen3-TTS 运行依赖',
      binary: pipBinary,
      args: pipArgs,
      cwd: rootDir,
    },
    {
      label:
        mirror === 'china'
          ? '通过 ModelScope 下载 Qwen3-TTS-1.7B-Base 高品质克隆模型'
          : '通过 HuggingFace 下载 Qwen3-TTS-1.7B-Base 高品质克隆模型',
      binary: venvPython,
      args: downloadArgs,
      cwd: rootDir,
      envOverrides: { PYTHONUNBUFFERED: '1', HF_HUB_DISABLE_TELEMETRY: '1' },
    },
    {
      label: '写入本地 OpenAI 兼容服务端 server.py',
      binary: venvPython,
      args: [],
      writeOnly: true,
      beforeRun: async () => {
        await writeLocalTtsServerScript();
      },
    },
  ];

  const commandDisplay = [
    `# 1) ${formatCommandDisplay(venvBinary, venvArgs)}`,
    `# 2) ${formatCommandDisplay(pipBinary, pipArgs)}`,
    `# 3) 下载 ${DEFAULT_LOCAL_TTS_MODEL_ID}（${mirror === 'china' ? 'ModelScope 国内源' : 'HuggingFace 官方源'}）`,
    '# 4) 写入 ~/.commutecast/local-tts/server.py',
  ].join('\n');

  return {
    target: 'local-tts',
    mirror,
    binary: venvBinary,
    args: venvArgs,
    commandDisplay,
    note:
      mirror === 'china'
        ? `将在 ~/.commutecast/local-tts/ 部署独立 Python 3.12 环境（清华 PyPI + ModelScope 高速下载 ${DEFAULT_LOCAL_TTS_MODEL_ID}）并生成本地克隆服务端。`
        : `将在 ~/.commutecast/local-tts/ 部署独立 Python 3.12 环境（PyPI 官方 + HuggingFace 下载 ${DEFAULT_LOCAL_TTS_MODEL_ID}）并生成本地克隆服务端。`,
    steps,
  };
}

function buildBrewPlan(
  target: InstallTarget,
  formula: string,
  label: string,
  mirror: InstallMirror
): ResolvedInstallSpec {
  const note =
    mirror === 'china'
      ? `将通过 Homebrew 安装 ${label}（自动注入清华 Homebrew 镜像环境变量加速下载）。`
      : `将通过 Homebrew 官方源安装 ${label}。`;
  return makePlan(
    target,
    mirror,
    'brew',
    ['install', formula],
    note,
    mirror === 'china' ? buildHomebrewChinaEnv() : undefined
  );
}

function buildWingetPlan(
  target: InstallTarget,
  pkgId: string,
  label: string,
  mirror: InstallMirror
): ResolvedInstallSpec {
  return makePlan(
    target,
    mirror,
    'winget',
    ['install', '-e', '--id', pkgId],
    `将通过 Windows winget 安装 ${label}。`
  );
}

export async function resolveInstallPlan(
  target: InstallTarget,
  mirror: InstallMirror = 'official',
  overrides?: {
    platform?: NodeJS.Platform;
    arch?: string;
    hasBrew?: boolean;
    hasUv?: boolean;
  }
): Promise<ResolvedInstallSpec> {
  const safeTarget = parseInstallTarget(target);
  const safeMirror = parseInstallMirror(mirror);
  const platform = overrides?.platform ?? process.platform;
  const arch = overrides?.arch ?? process.arch;

  const hasBrew =
    overrides?.hasBrew !== undefined
      ? overrides.hasBrew
      : platform === 'darwin' && (await findBinaryInEnhancedPath('brew')) !== null;
  const hasUv =
    overrides?.hasUv !== undefined
      ? overrides.hasUv
      : (await findBinaryInEnhancedPath('uv')) !== null;

  if (safeTarget === 'yt-dlp') {
    if (platform === 'darwin') {
      if (hasBrew) return buildBrewPlan(safeTarget, 'yt-dlp', 'yt-dlp', safeMirror);
      if (hasUv) {
        return makePlan(
          safeTarget,
          safeMirror,
          'uv',
          ['tool', 'install', ...uvIndexArgs(safeMirror), 'yt-dlp'],
          '未检测到 Homebrew，将改用 uv tool 安装独立隔离的 yt-dlp 到 ~/.local/bin。'
        );
      }
      return makePlan(
        safeTarget,
        safeMirror,
        'python3',
        ['-m', 'pip', 'install', '-U', ...pipIndexArgs(safeMirror), 'yt-dlp'],
        '未检测到 Homebrew 或 uv，将使用 python3 pip 安装 yt-dlp。'
      );
    }
    if (platform === 'win32') {
      return buildWingetPlan(safeTarget, 'yt-dlp.yt-dlp', '官方 yt-dlp', safeMirror);
    }
    if (hasUv) {
      return makePlan(
        safeTarget,
        safeMirror,
        'uv',
        ['tool', 'install', ...uvIndexArgs(safeMirror), 'yt-dlp'],
        '将通过 uv tool 安装独立隔离的 yt-dlp 到 ~/.local/bin。'
      );
    }
    return makePlan(
      safeTarget,
      safeMirror,
      'pip3',
      ['install', '-U', ...pipIndexArgs(safeMirror), 'yt-dlp'],
      '将通过 pip3 安装 yt-dlp。'
    );
  }

  if (safeTarget === 'ffmpeg') {
    if (platform === 'darwin') return buildBrewPlan(safeTarget, 'ffmpeg', 'ffmpeg', safeMirror);
    if (platform === 'win32') {
      return buildWingetPlan(safeTarget, 'Gyan.FFmpeg', 'Gyan.FFmpeg', safeMirror);
    }
    throw new InstallValidationError(
      'Linux 环境请使用系统包管理器手动安装 ffmpeg（如 sudo apt-get install -y ffmpeg）。'
    );
  }

  if (safeTarget === 'python3') {
    if (platform === 'darwin') return buildBrewPlan(safeTarget, 'python', 'Python 3', safeMirror);
    if (platform === 'win32') {
      return buildWingetPlan(safeTarget, 'Python.Python.3.12', '官方 Python 3.12', safeMirror);
    }
    if (hasUv) {
      return makePlan(
        safeTarget,
        safeMirror,
        'uv',
        ['python', 'install', '3.12'],
        '将通过 uv 下载并安装独立 Python 3.12 运行时。'
      );
    }
    throw new InstallValidationError(
      'Linux 环境请使用系统包管理器安装 Python 3（如 sudo apt-get install -y python3 python3-pip python3-venv）。'
    );
  }

  if (safeTarget === 'local-tts') {
    if (platform === 'darwin' && arch === 'arm64') {
      return buildMlxAudioPlan('local-tts', safeMirror, hasUv);
    }
    return buildWindowsLinuxLocalTtsPlan(platform, safeMirror, hasUv);
  }

  // mlx-audio
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new InstallValidationError(
      'mlx-audio 仅支持 Apple Silicon（macOS arm64）；Windows / Linux 请一键安装 local-tts（Qwen3-TTS 本地克隆服务）。'
    );
  }
  return buildMlxAudioPlan('mlx-audio', safeMirror, hasUv);
}
