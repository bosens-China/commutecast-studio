import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { ensureAppDirs, getConfigFilePath, getDefaultOutputDir } from './appPaths.ts';
import { getChatGptAuthStatusSync } from './chatgptAuthStore.ts';
import {
  DEFAULT_QWEN_BASE_URL,
  DEFAULT_QWEN_MODEL,
  isTextLlmConfigured,
  validateTextLlmBaseUrl,
} from './textLlmClient.ts';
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
  defaultHostVoiceByEngine: z
    .object({
      local: z.string().max(120).optional(),
      gemini: z.string().max(120).optional(),
    })
    .optional(),
  listenerProfile: z.string().max(1200).optional(),
  setupCompleted: z.boolean().optional(),
  workflowProfile: z
    .enum(['hybrid-local', 'local-only', 'cloud-full', 'custom', 'hybrid-free', 'local-offline'])
    .transform((v): 'hybrid-local' | 'local-only' | 'cloud-full' | 'custom' =>
      v === 'local-offline' ? 'hybrid-local' : v === 'hybrid-free' ? 'cloud-full' : v
    )
    .optional(),
  defaultCookiesBrowser: z.enum(COOKIES_BROWSERS).optional(),
  cacheRetentionDays: z.number().int().min(1).max(90).optional(),
  geminiKeyPolicy: z.enum(['free-first-fallback-paid', 'free-only', 'paid-first']).optional(),
  monthlyBudgetCny: z.number().min(0).max(100000).optional(),
  enableSearchGrounding: z.boolean().optional(),
  textLlmProvider: z.enum(['gemini', 'qwen', 'chatgpt-plan', 'openai-compat']).optional(),
  chatgptPlanModel: z.string().max(160).optional(),
  qwenBaseUrl: z
    .string()
    .max(512)
    .refine(
      (val) => {
        try {
          validateTextLlmBaseUrl('qwen', val);
          return true;
        } catch {
          return false;
        }
      },
      { message: '千问 Base URL 仅允许阿里云百炼官方 https:// 域名' }
    )
    .optional(),
  qwenModel: z.string().min(1).max(160).optional(),
  qwenApiKey: z.string().max(256).optional(),
  openaiBaseUrl: z
    .string()
    .max(512)
    .refine(
      (val) => {
        if (!val.trim()) return true;
        try {
          validateTextLlmBaseUrl('openai-compat', val);
          return true;
        } catch {
          return false;
        }
      },
      {
        message:
          '自定义 OpenAI Base URL 远程须为 https://（仅本机/局域网允许 http://），且禁止凭据/元数据/尾点',
      }
    )
    .optional(),
  openaiModel: z.string().max(160).optional(),
  openaiApiKey: z.string().max(256).optional(),
  geminiApiKey: z.string().max(256).optional(),
  geminiFreeApiKey: z.string().max(256).optional(),
  geminiPaidApiKey: z.string().max(256).optional(),
});

export type ConfigPatch = z.infer<typeof configPatchSchema>;

function getDefaultConfig(): AppConfig {
  const isMacArm64 = process.platform === 'darwin' && process.arch === 'arm64';
  return {
    host: '127.0.0.1',
    port: 10108,
    outputDir: getDefaultOutputDir(),
    asrMode: 'local',
    asrLocalBaseUrl: 'http://127.0.0.1:8000',
    asrLocalModel: isMacArm64 ? 'mlx-community/Qwen3-ASR-1.7B-8bit' : 'Qwen/Qwen3-ASR-1.7B',
    ttsMode: 'local',
    ttsEngine: 'local',
    ttsLocalBaseUrl: 'http://127.0.0.1:8001',
    ttsLocalModel: isMacArm64
      ? 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
      : 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    preferredHardware: isMacArm64 ? 'm1-pro' : 'rx-7700xt',
    defaultWindowMinutes: 45,
    defaultChapterTargetMinutes: 45,
    listenerProfile: '',
    setupCompleted: false,
    workflowProfile: 'hybrid-local',
    defaultCookiesBrowser: 'none',
    cacheRetentionDays: 7,
    geminiKeyPolicy: 'free-first-fallback-paid',
    monthlyBudgetCny: 0,
    enableSearchGrounding: false,
    textLlmProvider: 'gemini',
    qwenBaseUrl: DEFAULT_QWEN_BASE_URL,
    qwenModel: DEFAULT_QWEN_MODEL,
    chatgptPlanModel: '',
    openaiBaseUrl: '',
    openaiModel: '',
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
    if (sanitized.workflowProfile === 'local-offline') {
      sanitized.workflowProfile = 'hybrid-local';
    } else if (sanitized.workflowProfile === 'hybrid-free') {
      sanitized.workflowProfile = 'cloud-full';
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
  if (validated.defaultHostVoiceByEngine !== undefined) {
    const mergedMap: Partial<Record<'local' | 'gemini', string>> = {
      ...(current.defaultHostVoiceByEngine ?? {}),
    };
    for (const eng of ['local', 'gemini'] as const) {
      const incoming = validated.defaultHostVoiceByEngine[eng];
      if (incoming === undefined) continue;
      const trimmed = incoming.trim();
      if (trimmed) mergedMap[eng] = trimmed;
      else delete mergedMap[eng];
    }
    if (Object.keys(mergedMap).length > 0) next.defaultHostVoiceByEngine = mergedMap;
    else delete next.defaultHostVoiceByEngine;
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

  for (const field of ['qwenApiKey', 'openaiApiKey'] as const) {
    if (validated[field] === '') delete next[field];
    else if (validated[field] !== undefined) next[field] = validated[field].trim();
    else next[field] = current[field];
  }
  if (validated.qwenBaseUrl !== undefined) {
    next.qwenBaseUrl = validated.qwenBaseUrl.trim().replace(/\/+$/, '');
  }
  if (validated.qwenModel !== undefined) next.qwenModel = validated.qwenModel.trim();
  if (validated.chatgptPlanModel !== undefined) {
    next.chatgptPlanModel = validated.chatgptPlanModel.trim();
  }
  if (validated.openaiBaseUrl !== undefined) {
    next.openaiBaseUrl = validated.openaiBaseUrl.trim().replace(/\/+$/, '');
  }
  if (validated.openaiModel !== undefined) next.openaiModel = validated.openaiModel.trim();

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
  _pinnedModel?: GeminiRewriteModel | string,
  _explicitPolicy?: GeminiKeyPolicy
): Promise<GeminiRewriteModel> {
  // Single active text model: legacy pinned gemini-3.8-flash / gemini-3.5-flash-lite migrate to gemini-4-helium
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
    qwenApiKey,
    openaiApiKey,
    ...rest
  } = config;
  const trimmedQwenKey = qwenApiKey?.trim() ?? '';
  const trimmedOpenaiKey = openaiApiKey?.trim() ?? '';
  const chatgptStatus = getChatGptAuthStatusSync();
  return {
    ...rest,
    hasGeminiApiKey: free.value.length > 0 || paid.value.length > 0,
    hasGeminiFreeKey: free.value.length > 0,
    hasGeminiPaidKey: paid.value.length > 0,
    hasQwenApiKey: trimmedQwenKey.length > 0,
    qwenApiKeyMasked: maskSecret(trimmedQwenKey),
    hasOpenaiApiKey: trimmedOpenaiKey.length > 0,
    openaiApiKeyMasked: maskSecret(trimmedOpenaiKey),
    chatgptPlanConnected: chatgptStatus.connected,
    chatgptPlanSignedInOnly: chatgptStatus.signedInOnly,
    chatgptPlanEmail: chatgptStatus.activeEmail,
    chatgptPlanAccountLabel: chatgptStatus.activeLabel,
    hasTextLlmApiKey: isTextLlmConfigured(config),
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
