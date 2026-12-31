import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { ensureAppDirs, getConfigFilePath, getDefaultOutputDir } from './appPaths.ts';
import type { AppConfig, GeminiKeyPolicy, GeminiRewriteModel, PublicConfig } from './types.ts';
import { localServiceUrlSchema } from './urlSecurity.ts';

export {
  ensureAppDirs,
  getCommuteCastHome,
  getCoversRootDir,
  getDefaultOutputDir,
  getJobsRootDir,
  getVoicePreviewsRootDir,
  getVoicesRootDir,
} from './appPaths.ts';
export {
  cleanupJobCache,
  ensureJobDir,
  getJobDir,
  isValidJobId,
  loadJobData,
  writeJobArtifacts,
} from './jobStorage.ts';

const COOKIES_BROWSERS = ['none', 'chrome', 'safari', 'edge', 'firefox', 'arc'] as const;

export const configPatchSchema = z.object({
  host: z.string().min(1).max(128).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  outputDir: z.string().min(1).max(512).optional(),
  asrMode: z.enum(['cloud', 'local']).optional(),
  asrLocalBaseUrl: localServiceUrlSchema.optional(),
  asrLocalModel: z.string().min(1).max(200).optional(),
  ttsMode: z.enum(['cloud', 'local']).optional(),
  ttsEngine: z.enum(['local', 'gemini']).optional(),
  ttsLocalBaseUrl: localServiceUrlSchema.optional(),
  ttsLocalModel: z.string().min(1).max(200).optional(),
  preferredHardware: z.enum(['m1-pro', 'rx-7700xt']).optional(),
  defaultWindowMinutes: z.number().int().min(10).max(120).optional(),
  defaultChapterTargetMinutes: z
    .union([z.literal(10), z.literal(20), z.literal(30), z.literal(45), z.literal(60)])
    .optional(),
  defaultHostVoiceId: z.string().max(80).optional(),
  listenerProfile: z.string().max(1200).optional(),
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
});

export type ConfigPatch = z.infer<typeof configPatchSchema>;

function getDefaultConfig(): AppConfig {
  const isMacArm64 = process.platform === 'darwin' && process.arch === 'arm64';
  return {
    host: '127.0.0.1',
    port: 3000,
    outputDir: getDefaultOutputDir(),
    asrMode: 'cloud',
    asrLocalBaseUrl: 'http://127.0.0.1:8000',
    asrLocalModel: isMacArm64 ? 'mlx-community/Qwen3-ASR-1.7B-8bit' : 'Qwen/Qwen3-ASR-1.7B',
    ttsMode: 'cloud',
    ttsEngine: 'gemini',
    ttsLocalBaseUrl: 'http://127.0.0.1:8001',
    ttsLocalModel: isMacArm64
      ? 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
      : 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    preferredHardware: isMacArm64 ? 'm1-pro' : 'rx-7700xt',
    defaultWindowMinutes: 45,
    defaultChapterTargetMinutes: 45,
    listenerProfile: '',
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

export async function loadConfig(): Promise<AppConfig> {
  const defaults = getDefaultConfig();
  const filePath = getConfigFilePath();
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // Gracefully migrate legacy config.json files that stored deprecated mimo or speechPacing fields
    const sanitized: Record<string, unknown> = { ...parsed };
    if (sanitized.ttsEngine !== 'local' && sanitized.ttsEngine !== 'gemini') {
      if (sanitized.ttsEngine !== undefined) sanitized.ttsEngine = 'gemini';
    }
    if (
      typeof sanitized.defaultChapterTargetMinutes === 'number' &&
      sanitized.defaultChapterTargetMinutes > 45
    ) {
      sanitized.defaultChapterTargetMinutes = 45;
    }
    if (typeof sanitized.asrLocalModel === 'string' && /0\.6b/i.test(sanitized.asrLocalModel)) {
      sanitized.asrLocalModel = defaults.asrLocalModel;
    }
    if (typeof sanitized.ttsLocalModel === 'string' && /0\.6b/i.test(sanitized.ttsLocalModel)) {
      sanitized.ttsLocalModel = defaults.ttsLocalModel;
    }
    delete sanitized.mimoModel;
    delete sanitized.mimoBaseUrl;
    delete sanitized.mimoApiKey;
    delete sanitized.speechPacing;

    // Validate field-by-field so one invalid/legacy value never wipes valid API keys or settings
    const fieldSchemas = configPatchSchema.shape as Record<string, z.ZodTypeAny>;
    const validPatch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(sanitized)) {
      const schema = fieldSchemas[key];
      if (!schema || value === undefined) continue;
      const res = schema.safeParse(value);
      if (res.success) validPatch[key] = res.data;
    }
    const merged: AppConfig = {
      ...defaults,
      ...(validPatch as Partial<AppConfig>),
    };
    if (!validPatch.ttsEngine && validPatch.ttsMode === 'local') {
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
  if (validated.listenerProfile !== undefined) {
    next.listenerProfile = validated.listenerProfile.trim();
  }
  if (validated.defaultHostVoiceId !== undefined) {
    const trimmedHost = validated.defaultHostVoiceId.trim();
    if (trimmedHost) next.defaultHostVoiceId = trimmedHost;
    else delete next.defaultHostVoiceId;
  }

  if (validated.ttsEngine) {
    next.ttsMode = validated.ttsEngine === 'local' ? 'local' : 'cloud';
  } else if (validated.ttsMode) {
    next.ttsEngine = validated.ttsMode === 'local' ? 'local' : 'gemini';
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

  await ensureAppDirs(next.outputDir);
  const configPath = getConfigFilePath();
  const tmpPath = `${configPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.chmod(tmpPath, 0o600).catch(() => undefined);
    await fs.rename(tmpPath, configPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
  return next;
}

export async function resolveDefaultRewriteModel(
  pinnedModel?: GeminiRewriteModel,
  explicitPolicy?: GeminiKeyPolicy
): Promise<GeminiRewriteModel> {
  if (pinnedModel) {
    // Map legacy queued gemini-3.5-flash-lite tasks to gemini-3.8-flash instead of upgrading to helium
    return pinnedModel === 'gemini-3.8-flash' || (pinnedModel as string) === 'gemini-3.5-flash-lite'
      ? 'gemini-3.8-flash'
      : 'gemini-4-helium';
  }
  const resolved = await resolveGeminiKeys();
  const policy = explicitPolicy ?? resolved.policy;
  const hasPaidKey = Boolean(resolved.paid.value);
  if (policy === 'free-only' || !hasPaidKey) {
    return 'gemini-3.8-flash';
  }
  return 'gemini-4-helium';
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

export function toPublicConfig(config: AppConfig): PublicConfig {
  const free = resolveKeyFromEnvOrConfig(
    ['GEMINI_FREE_API_KEY', 'GEMINI_API_KEY'],
    config.geminiFreeApiKey || config.geminiApiKey
  );
  const paid = resolveKeyFromEnvOrConfig(['GEMINI_PAID_API_KEY'], config.geminiPaidApiKey);
  const primaryGemini = free.value ? free : paid;
  const {
    geminiApiKey: _legacy,
    geminiFreeApiKey: _free,
    geminiPaidApiKey: _paid,
    ...rest
  } = config;
  return {
    ...rest,
    hasGeminiApiKey: free.value.length > 0 || paid.value.length > 0,
    hasGeminiFreeKey: free.value.length > 0,
    hasGeminiPaidKey: paid.value.length > 0,
    geminiKeySource: primaryGemini.source,
    geminiFreeKeySource: free.source,
    geminiPaidKeySource: paid.source,
    geminiApiKeyMasked: maskSecret(primaryGemini.value),
    geminiFreeKeyMasked: maskSecret(free.value),
    geminiPaidKeyMasked: maskSecret(paid.value),
  };
}

export async function getPublicConfig(): Promise<PublicConfig> {
  const cfg = await loadConfig();
  return toPublicConfig(cfg);
}
