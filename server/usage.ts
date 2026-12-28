import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureAppDirs, getCommuteCastHome, loadConfig } from './config.ts';
import type { UsageOperation, UsageRange, UsageRecord } from './types.ts';
import { wsHub } from './ws.ts';

type UsageProvider = 'gemini' | 'mimo' | 'local';
type UsageKeyTier = 'free' | 'paid' | 'local';

interface ModelUsageBreakdown {
  provider: UsageProvider;
  model: string;
  calls: number;
  freeCalls: number;
  paidCalls: number;
  inputTokens: number;
  outputTokens: number;
  audioMinutes: number;
  estimatedCostCny: number;
  savedCostCny: number;
}

interface UsageSummaryResponse {
  range: UsageRange;
  totalCalls: number;
  freeCalls: number;
  paidCalls: number;
  localCalls: number;
  failoverCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalAudioMinutes: number;
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
  monthCostCny: number;
  monthlyBudgetCny: number;
  budgetExceeded: boolean;
  byModel: ModelUsageBreakdown[];
  recentRecords: UsageRecord[];
}

const USD_TO_CNY = 7.25;
const MAX_USAGE_RECORDS = 2000;
const PRICE_HIKE_2027_MS = Date.UTC(2027, 0, 1, 0, 0, 0);

let usageWriteChain: Promise<void> = Promise.resolve();

function serializeUsageWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = usageWriteChain.then(fn, fn);
  usageWriteChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function getUsageFilePath(): string {
  return path.join(getCommuteCastHome(), 'usage.json');
}

export function estimateTextTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const rest = trimmed.length - cjk;
  return Math.max(1, Math.ceil(cjk * 1.4 + rest / 4));
}

interface ModelRatePerMillion {
  inputUsd: number;
  outputUsd: number;
}

function getModelRatesUsdPerMillion(
  provider: UsageProvider,
  model: string,
  nowMs: number
): ModelRatePerMillion {
  if (provider === 'local' || provider === 'mimo') {
    return { inputUsd: 0, outputUsd: 0 };
  }
  const lower = model.toLowerCase();
  const isPost2027 = nowMs >= PRICE_HIKE_2027_MS;

  if (lower.includes('3.8-flash-lite-tts')) {
    return isPost2027 ? { inputUsd: 1.0, outputUsd: 12.0 } : { inputUsd: 0.5, outputUsd: 6.0 };
  }
  if (lower.includes('3.8-flash-tts')) {
    return isPost2027 ? { inputUsd: 1.0, outputUsd: 18.0 } : { inputUsd: 0.5, outputUsd: 9.0 };
  }
  if (lower.includes('3.5-transcribe')) {
    return { inputUsd: 2.0, outputUsd: 12.0 };
  }
  if (lower.includes('helium')) {
    return { inputUsd: 1.5, outputUsd: 7.5 };
  }
  if (lower.includes('3.5-flash-lite')) {
    return { inputUsd: 0.3, outputUsd: 2.5 };
  }
  return { inputUsd: 0.5, outputUsd: 3.0 };
}

export function calculateUsageCost(params: {
  provider: UsageProvider;
  keyTier: UsageKeyTier;
  model: string;
  inputTokens: number;
  outputTokens: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  timestamp?: number;
}): {
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
} {
  const nowMs = params.timestamp ?? Date.now();
  const rates = getModelRatesUsdPerMillion(params.provider, params.model, nowMs);

  // For TTS audio outputs when outputTokens isn't provided, estimate ~32 audio tokens/sec (~1,920 tokens/min)
  const effectiveOutputTokens =
    params.outputTokens > 0
      ? params.outputTokens
      : params.audioDurationSec && params.audioDurationSec > 0
        ? Math.round(params.audioDurationSec * 32)
        : 0;

  let paidEquivalentUsd =
    (Math.max(0, params.inputTokens) / 1_000_000) * rates.inputUsd +
    (Math.max(0, effectiveOutputTokens) / 1_000_000) * rates.outputUsd;

  // Paid Google Search Grounding query fee (~$0.035 / grounded request)
  if (params.searchUsed && params.provider === 'gemini') {
    paidEquivalentUsd += 0.035;
  }

  const paidEquivalentCny = paidEquivalentUsd * USD_TO_CNY;

  if (params.keyTier === 'free' || params.provider === 'mimo' || params.provider === 'local') {
    return {
      estimatedCostUsd: 0,
      estimatedCostCny: 0,
      savedCostCny: Number(paidEquivalentCny.toFixed(4)),
    };
  }

  return {
    estimatedCostUsd: Number(paidEquivalentUsd.toFixed(6)),
    estimatedCostCny: Number(paidEquivalentCny.toFixed(4)),
    savedCostCny: 0,
  };
}

async function loadUsageRecords(): Promise<UsageRecord[]> {
  try {
    const raw = await fs.readFile(getUsageFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as UsageRecord[]) : [];
  } catch {
    return [];
  }
}

async function saveUsageRecords(records: UsageRecord[]): Promise<void> {
  await ensureAppDirs();
  const trimmed = records.slice(-MAX_USAGE_RECORDS);
  const targetPath = getUsageFilePath();
  const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
  await fs.rename(tmpPath, targetPath);
}

export interface RecordUsageInput {
  provider: UsageProvider;
  keyTier: UsageKeyTier;
  operation: UsageOperation;
  model: string;
  inputTokens: number;
  outputTokens: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  failoverFromFree?: boolean;
  status: 'ok' | 'error';
  jobId?: string;
  timestamp?: number;
}

export async function recordUsage(input: RecordUsageInput): Promise<UsageRecord> {
  const timestamp = input.timestamp ?? Date.now();
  const cost = calculateUsageCost({
    provider: input.provider,
    keyTier: input.keyTier,
    model: input.model,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    audioDurationSec: input.audioDurationSec,
    searchUsed: input.searchUsed,
    timestamp,
  });

  const record: UsageRecord = {
    id: `usg-${timestamp.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp,
    provider: input.provider,
    keyTier: input.keyTier,
    operation: input.operation,
    model: input.model,
    inputTokens: Math.max(0, Math.round(input.inputTokens)),
    outputTokens: Math.max(0, Math.round(input.outputTokens)),
    ...(input.audioDurationSec !== undefined
      ? { audioDurationSec: Number(input.audioDurationSec.toFixed(2)) }
      : {}),
    ...(input.searchUsed ? { searchUsed: true } : {}),
    ...(input.failoverFromFree ? { failoverFromFree: true } : {}),
    estimatedCostUsd: cost.estimatedCostUsd,
    estimatedCostCny: cost.estimatedCostCny,
    savedCostCny: cost.savedCostCny,
    status: input.status,
    ...(input.jobId ? { jobId: input.jobId } : {}),
  };

  await serializeUsageWrite(async () => {
    const existing = await loadUsageRecords();
    existing.push(record);
    await saveUsageRecords(existing);
  });
  wsHub.emitUsageRecorded(record);
  return record;
}

function getRangeStartMs(range: UsageRange, now: Date): number {
  if (range === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === 'month') {
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }
  return 0;
}

export async function getUsageSummary(range: UsageRange = 'month'): Promise<UsageSummaryResponse> {
  const [records, config] = await Promise.all([loadUsageRecords(), loadConfig()]);
  const now = new Date();
  const startMs = getRangeStartMs(range, now);
  const monthStartMs = getRangeStartMs('month', now);

  const filtered = records.filter((r) => r.timestamp >= startMs);
  const monthRecords = records.filter((r) => r.timestamp >= monthStartMs);

  let freeCalls = 0;
  let paidCalls = 0;
  let localCalls = 0;
  let failoverCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalAudioSec = 0;
  let estimatedCostUsd = 0;
  let estimatedCostCny = 0;
  let savedCostCny = 0;

  const modelMap = new Map<string, ModelUsageBreakdown>();

  for (const r of filtered) {
    if (r.keyTier === 'free') freeCalls += 1;
    else if (r.keyTier === 'paid') paidCalls += 1;
    else localCalls += 1;

    if (r.failoverFromFree) failoverCount += 1;
    totalInputTokens += r.inputTokens;
    totalOutputTokens += r.outputTokens;
    totalAudioSec += r.audioDurationSec ?? 0;
    estimatedCostUsd += r.estimatedCostUsd;
    estimatedCostCny += r.estimatedCostCny;
    savedCostCny += r.savedCostCny;

    const mapKey = `${r.provider}::${r.model}`;
    const bucket = modelMap.get(mapKey) ?? {
      provider: r.provider,
      model: r.model,
      calls: 0,
      freeCalls: 0,
      paidCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      audioMinutes: 0,
      estimatedCostCny: 0,
      savedCostCny: 0,
    };
    bucket.calls += 1;
    if (r.keyTier === 'free') bucket.freeCalls += 1;
    else if (r.keyTier === 'paid') bucket.paidCalls += 1;
    bucket.inputTokens += r.inputTokens;
    bucket.outputTokens += r.outputTokens;
    bucket.audioMinutes = Number((bucket.audioMinutes + (r.audioDurationSec ?? 0) / 60).toFixed(2));
    bucket.estimatedCostCny = Number((bucket.estimatedCostCny + r.estimatedCostCny).toFixed(4));
    bucket.savedCostCny = Number((bucket.savedCostCny + r.savedCostCny).toFixed(4));
    modelMap.set(mapKey, bucket);
  }

  const monthCostCny = Number(
    monthRecords.reduce((sum, r) => sum + r.estimatedCostCny, 0).toFixed(4)
  );
  const monthlyBudgetCny = config.monthlyBudgetCny || 0;
  const budgetExceeded = monthlyBudgetCny > 0 && monthCostCny >= monthlyBudgetCny;

  return {
    range,
    totalCalls: filtered.length,
    freeCalls,
    paidCalls,
    localCalls,
    failoverCount,
    totalInputTokens,
    totalOutputTokens,
    totalAudioMinutes: Number((totalAudioSec / 60).toFixed(2)),
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    estimatedCostCny: Number(estimatedCostCny.toFixed(4)),
    savedCostCny: Number(savedCostCny.toFixed(4)),
    monthCostCny,
    monthlyBudgetCny,
    budgetExceeded,
    byModel: Array.from(modelMap.values()).sort((a, b) => b.calls - a.calls),
    recentRecords: [...filtered].reverse().slice(0, 50),
  };
}

export async function resetUsageLedger(): Promise<{ clearedCount: number }> {
  return serializeUsageWrite(async () => {
    const existing = await loadUsageRecords();
    const count = existing.length;
    await saveUsageRecords([]);
    return { clearedCount: count };
  });
}
