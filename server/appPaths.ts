import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function getCommuteCastHome(): string {
  const override = process.env.COMMUTECAST_HOME?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.commutecast');
}

export function getConfigFilePath(): string {
  return path.join(getCommuteCastHome(), 'config.json');
}

export function getChatGptAuthFilePath(): string {
  return path.join(getCommuteCastHome(), 'chatgpt-auth.json');
}

export function getJobsRootDir(): string {
  return path.join(getCommuteCastHome(), 'jobs');
}

export function getVoicesRootDir(): string {
  return path.join(getCommuteCastHome(), 'voices');
}

export function getCoversRootDir(): string {
  return path.join(getCommuteCastHome(), 'covers');
}

export function getVoicePreviewsRootDir(): string {
  return path.join(getCommuteCastHome(), 'voice-previews');
}

export function getDefaultOutputDir(platform: NodeJS.Platform = process.platform): string {
  const override = process.env.COMMUTECAST_OUTPUT_DIR?.trim();
  if (override) return path.resolve(override);
  const home = os.homedir();
  if (platform === 'win32') {
    const userProfile = process.env.USERPROFILE || home;
    return path.join(userProfile, 'Music', 'CommuteCast');
  }
  return path.join(home, 'Music', 'CommuteCast');
}

export async function ensureAppDirs(outputDir?: string): Promise<void> {
  await fs.mkdir(getCommuteCastHome(), { recursive: true });
  await fs.mkdir(getJobsRootDir(), { recursive: true });
  await fs.mkdir(getVoicesRootDir(), { recursive: true });
  await fs.mkdir(getVoicePreviewsRootDir(), { recursive: true });
  await fs.mkdir(getCoversRootDir(), { recursive: true });
  const targetOutput = outputDir || getDefaultOutputDir();
  try {
    await fs.mkdir(targetOutput, { recursive: true });
  } catch {
    // Non-fatal if custom output path is temporarily unmounted
  }
}
