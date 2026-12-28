import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Returns PATH augmented with common user/Homebrew binary locations (~/.local/bin, /opt/homebrew/bin, /usr/local/bin)
 * so newly installed tools (yt-dlp, ffmpeg, uv, mlx_audio.server) are immediately discoverable without restarting.
 */
export function getEnhancedPath(basePath: string = process.env.PATH || ''): string {
  const delimiter = path.delimiter;
  const existing = basePath.split(delimiter).filter(Boolean);
  const extras: string[] = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      extras.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links'));
    }
    extras.push(path.join(os.homedir(), '.local', 'bin'));
  } else {
    extras.push(
      path.join(os.homedir(), '.local', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin'
    );
  }

  const seen = new Set<string>();
  const merged: string[] = [];
  for (const dir of [...extras, ...existing]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    merged.push(dir);
  }
  return merged.join(delimiter);
}

export function getEnhancedEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: getEnhancedPath(),
    ...extra,
  };
}

export async function findBinaryInEnhancedPath(binaryName: string): Promise<string | null> {
  const dirs = getEnhancedPath().split(path.delimiter).filter(Boolean);
  const candidates =
    process.platform === 'win32'
      ? [binaryName, `${binaryName}.exe`, `${binaryName}.cmd`, `${binaryName}.bat`]
      : [binaryName];

  for (const dir of dirs) {
    for (const name of candidates) {
      const fullPath = path.join(dir, name);
      try {
        await fs.access(fullPath, fsConstants.X_OK);
        return fullPath;
      } catch {
        // Continue scanning
      }
    }
  }
  return null;
}
