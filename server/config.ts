import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { AppConfig, JobManifest, PublicConfig, TranscriptLine, TranscriptWindow } from './types.ts';
import { localServiceUrlSchema, mimoBaseUrlSchema } from './urlSecurity.ts';

const COOKIES_BROWSERS = ['none', 'chrome', 'safari', 'edge', 'firefox', 'arc'] as const;

export const configPatchSchema = z.object({
  host: z.string().min(1).max(128).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  outputDir: z.string().min(1).max(512).optional(),
  asrMode: z.enum(['cloud', 'local']).optional(),
  asrLocalBaseUrl: localServiceUrlSchema.optional(),
  asrLocalModel: z.string().min(1).max(200).optional(),
  ttsMode: z.enum(['cloud', 'local']).optional(),
  ttsEngine: z.enum(['mimo', 'local', 'gemini']).optional(),
  ttsLocalBaseUrl: localServiceUrlSchema.optional(),
  ttsLocalModel: z.string().min(1).max(200).optional(),
  mimoModel: z.string().min(1).max(120).optional(),
  mimoBaseUrl: mimoBaseUrlSchema.optional(),
  preferredHardware: z.enum(['m1-pro', 'rx-7700xt']).optional(),
  defaultWindowMinutes: z.number().int().min(10).max(120).optional(),
  defaultChapterTargetMinutes: z.union([z.literal(10), z.literal(20), z.literal(30)]).optional(),
  setupCompleted: z.boolean().optional(),
  workflowProfile: z.enum(['hybrid-free', 'cloud-full', 'local-offline']).optional(),
  defaultCookiesBrowser: z.enum(COOKIES_BROWSERS).optional(),
  cacheRetentionDays: z.number().int().min(1).max(90).optional(),
  geminiKeyPolicy: z.enum(['free-first-fallback-paid', 'free-only', 'paid-first']).optional(),
  monthlyBudgetCny: z.number().min(0).max(100000).optional(),
  enableSearchGrounding: z.boolean().optional(),
  geminiApiKey: z.string().max(256).optional(),
  geminiFreeApiKey: z.string().max(256).optional(),
  geminiPaidApiKey: z.string().max(256).optional(),
  mimoApiKey: z.string().max(256).optional(),
});

export type ConfigPatch = z.infer<typeof configPatchSchema>;

export function getCommuteCastHome(): string {
  const override = process.env.COMMUTECAST_HOME?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.commutecast');
}

function getConfigFilePath(): string {
  return path.join(getCommuteCastHome(), 'config.json');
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

function getDefaultConfig(): AppConfig {
  return {
    host: '127.0.0.1',
    port: 3000,
    outputDir: getDefaultOutputDir(),
    asrMode: 'cloud',
    asrLocalBaseUrl: 'http://127.0.0.1:8000',
    asrLocalModel: 'Qwen/Qwen3-ASR-1.7B',
    ttsMode: 'cloud',
    ttsEngine: 'mimo',
    ttsLocalBaseUrl: 'http://127.0.0.1:8001',
    ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit',
    mimoModel: 'mimo-v2.5-tts',
    mimoBaseUrl: 'https://api.xiaomimimo.com/v1',
    preferredHardware: 'm1-pro',
    defaultWindowMinutes: 45,
    defaultChapterTargetMinutes: 20,
    setupCompleted: false,
    workflowProfile: 'hybrid-free',
    defaultCookiesBrowser: 'none',
    cacheRetentionDays: 7,
    geminiKeyPolicy: 'free-first-fallback-paid',
    monthlyBudgetCny: 0,
    enableSearchGrounding: false,
  };
}

export function maskSecret(value?: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export async function ensureAppDirs(outputDir?: string): Promise<void> {
  await fs.mkdir(getCommuteCastHome(), { recursive: true });
  await fs.mkdir(getJobsRootDir(), { recursive: true });
  await fs.mkdir(getVoicesRootDir(), { recursive: true });
  await fs.mkdir(getCoversRootDir(), { recursive: true });
  const targetOutput = outputDir || getDefaultOutputDir();
  try {
    await fs.mkdir(targetOutput, { recursive: true });
  } catch {
    // Non-fatal if custom output path is temporarily unmounted
  }
}

export async function loadConfig(): Promise<AppConfig> {
  const defaults = getDefaultConfig();
  const filePath = getConfigFilePath();
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const validated = configPatchSchema.partial().safeParse(parsed);
    if (!validated.success) return defaults;
    const merged: AppConfig = {
      ...defaults,
      ...validated.data,
    };
    if (!validated.data.ttsEngine && validated.data.ttsMode === 'local') {
      merged.ttsEngine = 'local';
    }
    if (!merged.geminiFreeApiKey && merged.geminiApiKey) {
      merged.geminiFreeApiKey = merged.geminiApiKey;
    }
    merged.ttsMode = merged.ttsEngine === 'local' ? 'local' : 'cloud';
    return merged;
  } catch {
    return defaults;
  }
}

export async function saveConfig(patch: ConfigPatch): Promise<AppConfig> {
  const validated = configPatchSchema.parse(patch);
  const current = await loadConfig();
  const next: AppConfig = {
    ...current,
    ...validated,
  };

  if (validated.ttsEngine) {
    next.ttsMode = validated.ttsEngine === 'local' ? 'local' : 'cloud';
  } else if (validated.ttsMode) {
    next.ttsEngine =
      validated.ttsMode === 'local'
        ? 'local'
        : current.ttsEngine === 'local'
          ? 'mimo'
          : current.ttsEngine;
  }

  // Support legacy geminiApiKey alias mapped cleanly to geminiFreeApiKey
  const incomingFree =
    validated.geminiFreeApiKey !== undefined ? validated.geminiFreeApiKey : validated.geminiApiKey;
  if (incomingFree === '') {
    delete next.geminiFreeApiKey;
    delete next.geminiApiKey;
  } else if (incomingFree !== undefined) {
    next.geminiFreeApiKey = incomingFree.trim();
    delete next.geminiApiKey;
  } else {
    next.geminiFreeApiKey = current.geminiFreeApiKey || current.geminiApiKey;
    delete next.geminiApiKey;
  }

  if (validated.geminiPaidApiKey === '') {
    delete next.geminiPaidApiKey;
  } else if (validated.geminiPaidApiKey !== undefined) {
    next.geminiPaidApiKey = validated.geminiPaidApiKey.trim();
  } else {
    next.geminiPaidApiKey = current.geminiPaidApiKey;
  }

  if (validated.mimoApiKey === '') {
    delete next.mimoApiKey;
  } else if (validated.mimoApiKey !== undefined) {
    next.mimoApiKey = validated.mimoApiKey.trim();
  } else {
    next.mimoApiKey = current.mimoApiKey;
  }

  await ensureAppDirs(next.outputDir);
  const configPath = getConfigFilePath();
  await fs.writeFile(configPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.chmod(configPath, 0o600).catch(() => undefined);
  return next;
}

function resolveKeyFromEnvOrConfig(
  envNames: string[],
  configValue?: string
): { value: string; source: 'env' | 'config' | 'none' } {
  for (const name of envNames) {
    const envVal = process.env[name]?.trim();
    if (envVal) return { value: envVal, source: 'env' };
  }
  const cfgVal = configValue?.trim();
  if (cfgVal) return { value: cfgVal, source: 'config' };
  return { value: '', source: 'none' };
}

export async function resolveGeminiKeys(): Promise<{
  free: { value: string; source: 'env' | 'config' | 'none' };
  paid: { value: string; source: 'env' | 'config' | 'none' };
  policy: AppConfig['geminiKeyPolicy'];
}> {
  const cfg = await loadConfig();
  const free = resolveKeyFromEnvOrConfig(
    ['GEMINI_FREE_API_KEY', 'GEMINI_API_KEY'],
    cfg.geminiFreeApiKey || cfg.geminiApiKey
  );
  const paid = resolveKeyFromEnvOrConfig(['GEMINI_PAID_API_KEY'], cfg.geminiPaidApiKey);
  return { free, paid, policy: cfg.geminiKeyPolicy };
}

export async function getEffectiveMimoKey(): Promise<string> {
  const cfg = await loadConfig();
  return resolveKeyFromEnvOrConfig(['MIMO_API_KEY'], cfg.mimoApiKey).value;
}

export function toPublicConfig(config: AppConfig): PublicConfig {
  const free = resolveKeyFromEnvOrConfig(
    ['GEMINI_FREE_API_KEY', 'GEMINI_API_KEY'],
    config.geminiFreeApiKey || config.geminiApiKey
  );
  const paid = resolveKeyFromEnvOrConfig(['GEMINI_PAID_API_KEY'], config.geminiPaidApiKey);
  const mimo = resolveKeyFromEnvOrConfig(['MIMO_API_KEY'], config.mimoApiKey);
  const primaryGemini = free.value ? free : paid;
  const {
    geminiApiKey: _legacy,
    geminiFreeApiKey: _free,
    geminiPaidApiKey: _paid,
    mimoApiKey: _mimo,
    ...rest
  } = config;
  return {
    ...rest,
    hasGeminiApiKey: free.value.length > 0 || paid.value.length > 0,
    hasGeminiFreeKey: free.value.length > 0,
    hasGeminiPaidKey: paid.value.length > 0,
    hasMimoApiKey: mimo.value.length > 0,
    geminiKeySource: primaryGemini.source,
    geminiFreeKeySource: free.source,
    geminiPaidKeySource: paid.source,
    mimoKeySource: mimo.source,
    geminiApiKeyMasked: maskSecret(primaryGemini.value),
    geminiFreeKeyMasked: maskSecret(free.value),
    geminiPaidKeyMasked: maskSecret(paid.value),
    mimoApiKeyMasked: maskSecret(mimo.value),
  };
}

export async function getPublicConfig(): Promise<PublicConfig> {
  const cfg = await loadConfig();
  return toPublicConfig(cfg);
}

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

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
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
