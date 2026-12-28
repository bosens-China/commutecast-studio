import fs from 'node:fs/promises';
import path from 'node:path';
import { getJobsRootDir } from './appPaths.ts';
import { getProtectedJobIds } from './db/projectsRepo.ts';
import type { JobManifest, TranscriptLine, TranscriptWindow } from './types.ts';

export function isValidJobId(jobId: string): boolean {
  return /^[a-zA-Z0-9_-]{4,64}$/.test(jobId);
}

export function getJobDir(jobId: string): string {
  if (!isValidJobId(jobId)) {
    throw new Error('无效的任务 ID');
  }
  return path.join(getJobsRootDir(), jobId);
}

export async function ensureJobDir(jobId: string): Promise<string> {
  const dir = getJobDir(jobId);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function writeJobArtifacts(params: {
  jobId: string;
  manifest: JobManifest;
  rawText: string;
  timestampedText: string;
  lines: TranscriptLine[];
  windows: TranscriptWindow[];
}): Promise<string> {
  const dir = await ensureJobDir(params.jobId);
  await Promise.all([
    fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(params.manifest, null, 2), 'utf8'),
    fs.writeFile(path.join(dir, 'transcript.txt'), params.rawText, 'utf8'),
    fs.writeFile(path.join(dir, 'transcript.timestamped.txt'), params.timestampedText, 'utf8'),
    fs.writeFile(path.join(dir, 'lines.json'), JSON.stringify(params.lines), 'utf8'),
    fs.writeFile(path.join(dir, 'windows.json'), JSON.stringify(params.windows, null, 2), 'utf8'),
  ]);
  return dir;
}

export async function loadJobData(jobId: string): Promise<{
  manifest: JobManifest;
  rawText: string;
  timestampedText: string;
  lines: TranscriptLine[];
  windows: TranscriptWindow[];
} | null> {
  if (!isValidJobId(jobId)) return null;
  const dir = getJobDir(jobId);
  try {
    const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as JobManifest;
    const [rawText, timestampedText, linesRaw, windowsRaw] = await Promise.all([
      fs.readFile(path.join(dir, 'transcript.txt'), 'utf8').catch(() => ''),
      fs.readFile(path.join(dir, 'transcript.timestamped.txt'), 'utf8').catch(() => ''),
      fs.readFile(path.join(dir, 'lines.json'), 'utf8').catch(() => '[]'),
      fs.readFile(path.join(dir, 'windows.json'), 'utf8').catch(() => '[]'),
    ]);
    return {
      manifest,
      rawText,
      timestampedText,
      lines: JSON.parse(linesRaw) as TranscriptLine[],
      windows: JSON.parse(windowsRaw) as TranscriptWindow[],
    };
  } catch {
    return null;
  }
}

async function computeDirSizeAndFiles(dirPath: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = await computeDirSizeAndFiles(full);
        bytes += sub.bytes;
        files += sub.files;
      } else {
        const st = await fs.stat(full).catch(() => null);
        if (st) {
          bytes += st.size;
          files += 1;
        }
      }
    }
  } catch {
    // Ignore missing dir
  }
  return { bytes, files };
}

export async function cleanupJobCache(olderThanDays = 7): Promise<{
  removedJobs: number;
  removedFiles: number;
  freedBytes: number;
}> {
  const jobsRoot = getJobsRootDir();
  const cutoffMs = olderThanDays > 0 ? Date.now() - olderThanDays * 24 * 60 * 60 * 1000 : Infinity;

  let removedJobs = 0;
  let removedFiles = 0;
  let freedBytes = 0;

  let entries: Array<{ name: string; isDirectory: () => boolean }>;
  try {
    entries = await fs.readdir(jobsRoot, { withFileTypes: true });
  } catch {
    return { removedJobs: 0, removedFiles: 0, freedBytes: 0 };
  }

  const protectedJobIds = getProtectedJobIds();

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (protectedJobIds.has(entry.name)) continue;
    const jobDir = path.join(jobsRoot, entry.name);
    const stat = await fs.stat(jobDir).catch(() => null);
    if (!stat) continue;

    if (olderThanDays <= 0 || stat.mtimeMs < cutoffMs) {
      const stats = await computeDirSizeAndFiles(jobDir);
      await fs.rm(jobDir, { recursive: true, force: true });
      removedJobs += 1;
      removedFiles += stats.files;
      freedBytes += stats.bytes;
    }
  }

  return { removedJobs, removedFiles, freedBytes };
}
