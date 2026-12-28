import { findBinaryInEnhancedPath } from './envPath.ts';
import type { InstallMirror, InstallPlan, InstallTarget } from './types.ts';

const ALLOWLIST_TARGETS = new Set<InstallTarget>(['yt-dlp', 'ffmpeg', 'mlx-audio']);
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
      `不支持的安装目标「${raw || ''}」。仅允许安装受信任白名单依赖：yt-dlp、ffmpeg、mlx-audio。`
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

export interface ResolvedInstallSpec extends InstallPlan {
  envOverrides?: Record<string, string>;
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
      if (hasBrew) {
        const binary = 'brew';
        const args = ['install', 'yt-dlp'];
        return {
          target: safeTarget,
          mirror: safeMirror,
          binary,
          args,
          commandDisplay: formatCommandDisplay(binary, args),
          note:
            safeMirror === 'china'
              ? '将通过 Homebrew 安装 yt-dlp（自动注入清华 Homebrew 镜像环境变量加速下载）。'
              : '将通过 Homebrew 官方源安装 yt-dlp。',
          envOverrides: safeMirror === 'china' ? buildHomebrewChinaEnv() : undefined,
        };
      }
      if (hasUv) {
        const binary = 'uv';
        const args = [
          'tool',
          'install',
          ...(safeMirror === 'china' ? ['--index-url', CHINA_PYPI_INDEX] : []),
          'yt-dlp',
        ];
        return {
          target: safeTarget,
          mirror: safeMirror,
          binary,
          args,
          commandDisplay: formatCommandDisplay(binary, args),
          note: '未检测到 Homebrew，将改用 uv tool 安装独立隔离的 yt-dlp 到 ~/.local/bin。',
        };
      }
      const binary = 'python3';
      const args = [
        '-m',
        'pip',
        'install',
        '-U',
        ...(safeMirror === 'china' ? ['-i', CHINA_PYPI_INDEX] : []),
        'yt-dlp',
      ];
      return {
        target: safeTarget,
        mirror: safeMirror,
        binary,
        args,
        commandDisplay: formatCommandDisplay(binary, args),
        note: '未检测到 Homebrew 或 uv，将使用 python3 pip 安装 yt-dlp。',
      };
    }

    if (platform === 'win32') {
      const binary = 'winget';
      const args = ['install', '-e', '--id', 'yt-dlp.yt-dlp'];
      return {
        target: safeTarget,
        mirror: safeMirror,
        binary,
        args,
        commandDisplay: formatCommandDisplay(binary, args),
        note: '将通过 Windows winget 安装官方 yt-dlp。',
      };
    }

    if (hasUv) {
      const binary = 'uv';
      const args = [
        'tool',
        'install',
        ...(safeMirror === 'china' ? ['--index-url', CHINA_PYPI_INDEX] : []),
        'yt-dlp',
      ];
      return {
        target: safeTarget,
        mirror: safeMirror,
        binary,
        args,
        commandDisplay: formatCommandDisplay(binary, args),
        note: '将通过 uv tool 安装独立隔离的 yt-dlp 到 ~/.local/bin。',
      };
    }
    const binary = 'pip3';
    const args = [
      'install',
      '-U',
      ...(safeMirror === 'china' ? ['-i', CHINA_PYPI_INDEX] : []),
      'yt-dlp',
    ];
    return {
      target: safeTarget,
      mirror: safeMirror,
      binary,
      args,
      commandDisplay: formatCommandDisplay(binary, args),
      note: '将通过 pip3 安装 yt-dlp。',
    };
  }

  if (safeTarget === 'ffmpeg') {
    if (platform === 'darwin') {
      const binary = 'brew';
      const args = ['install', 'ffmpeg'];
      return {
        target: safeTarget,
        mirror: safeMirror,
        binary,
        args,
        commandDisplay: formatCommandDisplay(binary, args),
        note:
          safeMirror === 'china'
            ? '将通过 Homebrew 安装 ffmpeg（自动注入清华 Homebrew 镜像环境变量加速）。'
            : '将通过 Homebrew 官方源安装 ffmpeg。',
        envOverrides: safeMirror === 'china' ? buildHomebrewChinaEnv() : undefined,
      };
    }
    if (platform === 'win32') {
      const binary = 'winget';
      const args = ['install', '-e', '--id', 'Gyan.FFmpeg'];
      return {
        target: safeTarget,
        mirror: safeMirror,
        binary,
        args,
        commandDisplay: formatCommandDisplay(binary, args),
        note: '将通过 Windows winget 安装 Gyan.FFmpeg。',
      };
    }
    throw new InstallValidationError(
      'Linux 环境请使用系统包管理器手动安装 ffmpeg（如 sudo apt-get install -y ffmpeg）。'
    );
  }

  // mlx-audio
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new InstallValidationError(
      'mlx-audio 仅支持 Apple Silicon（macOS arm64）；Windows / Linux 请按硬件指南使用 FunASR / Fish Speech。'
    );
  }

  if (hasUv) {
    const binary = 'uv';
    const args = [
      'tool',
      'install',
      '--force',
      ...(safeMirror === 'china' ? ['--index-url', CHINA_PYPI_INDEX] : []),
      'mlx-audio[server]',
    ];
    return {
      target: safeTarget,
      mirror: safeMirror,
      binary,
      args,
      commandDisplay: formatCommandDisplay(binary, args),
      note:
        safeMirror === 'china'
          ? '将使用 uv tool 独立虚拟环境安装 mlx-audio[server]（清华 PyPI 镜像加速），产物落于 ~/.local/bin/mlx_audio.server。'
          : '将使用 uv tool 独立虚拟环境安装 mlx-audio[server]，产物落于 ~/.local/bin/mlx_audio.server。',
    };
  }

  const binary = 'python3';
  const args = [
    '-m',
    'pip',
    'install',
    '-U',
    ...(safeMirror === 'china' ? ['-i', CHINA_PYPI_INDEX] : []),
    'mlx-audio[server]',
  ];
  return {
    target: safeTarget,
    mirror: safeMirror,
    binary,
    args,
    commandDisplay: formatCommandDisplay(binary, args),
    note: '未检测到 uv，将改用 python3 pip 安装 mlx-audio[server]。',
  };
}
