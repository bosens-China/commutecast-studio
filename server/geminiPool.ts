import { GoogleGenAI } from '@google/genai';
import { getEffectiveMimoKey, loadConfig, resolveGeminiKeys } from './config.ts';
import type { GeminiKeyPolicy, KeyTestProvider, UsageOperation } from './types.ts';
import { sanitizeMimoBaseUrl } from './urlSecurity.ts';
import { wsHub } from './ws.ts';

function isRateLimitOrQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number | string; message?: string };
  if (e.status === 429 || e.code === 429) return true;
  const msg = (e.message || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('quota')
  );
}

export function isRetryableTransientError(err: unknown): boolean {
  if (isRateLimitOrQuotaError(err)) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number | string; message?: string };
  if (e.status === 503 || e.code === 503) return true;
  return (e.message || '').toLowerCase().includes('503');
}

function createGeminiClientsForKey(apiKey: string): { ai: GoogleGenAI; audioAi: GoogleGenAI } {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const audioAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return { ai, audioAi };
}

export interface GeminiPoolExecutionOptions {
  model: string;
  operation: UsageOperation;
  requiresPaidFeature?: boolean;
  paidFeatureName?: string;
  jobId?: string;
  label?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  keyOverride?: {
    freeKey?: string;
    paidKey?: string;
    policy?: GeminiKeyPolicy;
  };
}

export interface GeminiPoolExecutionResult<T> {
  data: T;
  keyTier: 'free' | 'paid';
  failoverFromFree: boolean;
}

async function runWithRetry<T>(
  operation: () => Promise<T>,
  options: { jobId?: string; label: string; maxRetries: number; baseDelayMs: number }
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= options.maxRetries || !isRetryableTransientError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 400);
      const delayMs = options.baseDelayMs * 2 ** attempt + jitter;
      if (options.jobId) {
        wsHub.emitProgress(options.jobId, {
          stage: 'retrying',
          progressPct: 0,
          message: `${options.label}触发限流（429），${(delayMs / 1000).toFixed(1)}s 后进行第 ${attempt + 1}/${options.maxRetries} 次退避重试...`,
          retryInMs: delayMs,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

/**
 * Executes a Gemini API call using the configured Free/Paid dual-key pool policy:
 * - `requiresPaidFeature` (e.g. Google Search Grounding): routes straight to Paid Key.
 * - `free-first-fallback-paid`: tries Free Key first; on 429/RESOURCE_EXHAUSTED seamlessly fails over to Paid Key.
 * - `free-only`: strictly uses Free Key, never touches Paid Key.
 * - `paid-first`: uses Paid Key directly (or Free Key if Paid Key is unset).
 */
export async function executeWithGeminiPool<T>(
  options: GeminiPoolExecutionOptions,
  runner: (ctx: {
    apiKey: string;
    keyTier: 'free' | 'paid';
    ai: GoogleGenAI;
    audioAi: GoogleGenAI;
  }) => Promise<T>
): Promise<GeminiPoolExecutionResult<T>> {
  const resolved = options.keyOverride
    ? {
        free: { value: options.keyOverride.freeKey?.trim() ?? '' },
        paid: { value: options.keyOverride.paidKey?.trim() ?? '' },
        policy: options.keyOverride.policy ?? ('free-first-fallback-paid' as GeminiKeyPolicy),
      }
    : await resolveGeminiKeys();

  const freeKey = resolved.free.value;
  const paidKey = resolved.paid.value;
  const policy = resolved.policy;
  const label = options.label || `Gemini (${options.model})`;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1800;

  if (options.requiresPaidFeature) {
    if (!paidKey) {
      const feature = options.paidFeatureName || '联网搜索增强（Google Search Grounding）';
      throw new Error(
        `${feature}需要 Gemini 付费层 Key（第 1 层级）。请前往左侧「密钥与用量」配置 Gemini 付费层 Key，或关闭该开关后重试。`
      );
    }
    const clients = createGeminiClientsForKey(paidKey);
    const data = await runWithRetry(
      () => runner({ apiKey: paidKey, keyTier: 'paid', ...clients }),
      { jobId: options.jobId, label, maxRetries, baseDelayMs }
    );
    return { data, keyTier: 'paid', failoverFromFree: false };
  }

  if (!freeKey && !paidKey) {
    throw new Error(
      '尚未配置 Gemini API Key。请前往左侧「密钥与用量」填写免费层 Key 或付费层 Key（或配置环境变量 GEMINI_FREE_API_KEY / GEMINI_PAID_API_KEY）。'
    );
  }

  if (policy === 'free-only') {
    if (!freeKey) {
      throw new Error(
        '当前策略为「仅用免费 Key（绝不扣费）」，但尚未配置 Gemini 免费层 Key。请前往「密钥与用量」填写免费层 Key 或调整接力策略。'
      );
    }
    const clients = createGeminiClientsForKey(freeKey);
    const data = await runWithRetry(
      () => runner({ apiKey: freeKey, keyTier: 'free', ...clients }),
      { jobId: options.jobId, label: `${label} [免费层]`, maxRetries, baseDelayMs }
    );
    return { data, keyTier: 'free', failoverFromFree: false };
  }

  if (policy === 'paid-first') {
    const key = paidKey || freeKey;
    const tier: 'free' | 'paid' = paidKey ? 'paid' : 'free';
    const clients = createGeminiClientsForKey(key);
    const data = await runWithRetry(() => runner({ apiKey: key, keyTier: tier, ...clients }), {
      jobId: options.jobId,
      label,
      maxRetries,
      baseDelayMs,
    });
    return { data, keyTier: tier, failoverFromFree: false };
  }

  // Default: 'free-first-fallback-paid'
  if (freeKey && paidKey) {
    try {
      const freeClients = createGeminiClientsForKey(freeKey);
      let freeErr: unknown;
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          const data = await runner({ apiKey: freeKey, keyTier: 'free', ...freeClients });
          return { data, keyTier: 'free', failoverFromFree: false };
        } catch (err) {
          freeErr = err;
          if (isRateLimitOrQuotaError(err)) {
            throw err;
          }
          // Retry transient 503 on Free Key before giving up
          if (attempt < 2 && isRetryableTransientError(err)) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
      throw freeErr;
    } catch (err) {
      if (!isRateLimitOrQuotaError(err)) {
        throw err;
      }
      const reason = err instanceof Error ? err.message.slice(0, 160) : 'HTTP 429 / Quota exceeded';
      wsHub.emitUsageFailover({
        fromTier: 'free',
        toTier: 'paid',
        model: options.model,
        operation: options.operation,
        reason,
        jobId: options.jobId,
      });
      if (options.jobId) {
        wsHub.emitProgress(options.jobId, {
          stage: 'retrying',
          progressPct: 0,
          message: `免费层 Key 触发限额（429），已自动无缝切换至付费层 Key 继续执行 ${options.model}...`,
        });
      }
      const paidClients = createGeminiClientsForKey(paidKey);
      const data = await runWithRetry(
        () => runner({ apiKey: paidKey, keyTier: 'paid', ...paidClients }),
        { jobId: options.jobId, label: `${label} [付费接力]`, maxRetries, baseDelayMs }
      );
      return { data, keyTier: 'paid', failoverFromFree: true };
    }
  }

  // Only one key configured under free-first-fallback-paid
  const singleKey = freeKey || paidKey;
  const singleTier: 'free' | 'paid' = freeKey ? 'free' : 'paid';
  const clients = createGeminiClientsForKey(singleKey);
  const data = await runWithRetry(
    () => runner({ apiKey: singleKey, keyTier: singleTier, ...clients }),
    { jobId: options.jobId, label, maxRetries, baseDelayMs }
  );
  return { data, keyTier: singleTier, failoverFromFree: false };
}

export async function testApiKey(
  provider: KeyTestProvider,
  draftApiKey?: string
): Promise<{
  ok: boolean;
  provider: KeyTestProvider;
  latencyMs: number;
  status?: number;
  message: string;
  testedDraft: boolean;
}> {
  const started = Date.now();
  const cleanDraft = draftApiKey?.trim() || '';
  const testedDraft = cleanDraft.length > 0;

  if (provider === 'mimo') {
    const apiKey = testedDraft ? cleanDraft : await getEffectiveMimoKey();
    if (!apiKey) {
      return {
        ok: false,
        provider,
        latencyMs: 0,
        message: '尚未配置小米 MiMo API Key。',
        testedDraft,
      };
    }
    const cfg = await loadConfig();
    const base = sanitizeMimoBaseUrl(cfg.mimoBaseUrl || 'https://api.xiaomimimo.com/v1');
    try {
      const res = await fetch(`${base}/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - started;
      if (res.ok) {
        return {
          ok: true,
          provider,
          latencyMs,
          status: res.status,
          message: '小米 MiMo API 连通正常',
          testedDraft,
        };
      }
      return {
        ok: false,
        provider,
        latencyMs,
        status: res.status,
        message:
          res.status === 401 || res.status === 403
            ? 'MiMo API Key 鉴权失败（请检查密钥是否有效）'
            : `MiMo API 返回 HTTP ${res.status}`,
        testedDraft,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        latencyMs: Date.now() - started,
        message: `无法连接 MiMo API（${err instanceof Error ? err.message : '网络异常'}）`,
        testedDraft,
      };
    }
  }

  const keys = await resolveGeminiKeys();
  const targetKey = testedDraft
    ? cleanDraft
    : provider === 'gemini-free'
      ? keys.free.value
      : keys.paid.value;
  const tierLabel = provider === 'gemini-free' ? 'Gemini 免费层 Key' : 'Gemini 付费层 Key';

  if (!targetKey) {
    return { ok: false, provider, latencyMs: 0, message: `尚未配置 ${tierLabel}。`, testedDraft };
  }

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      method: 'GET',
      headers: { 'x-goog-api-key': targetKey },
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - started;
    if (res.ok) {
      return {
        ok: true,
        provider,
        latencyMs,
        status: res.status,
        message: `${tierLabel} 鉴权与连通正常`,
        testedDraft,
      };
    }
    return {
      ok: false,
      provider,
      latencyMs,
      status: res.status,
      message:
        res.status === 400 || res.status === 401 || res.status === 403
          ? `${tierLabel} 无效或无权限（HTTP ${res.status}）`
          : `Gemini 接口返回 HTTP ${res.status}`,
      testedDraft,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      latencyMs: Date.now() - started,
      message: `无法连接 Google Gemini API（${err instanceof Error ? err.message : '网络异常'}）`,
      testedDraft,
    };
  }
}
