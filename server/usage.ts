import crypto from 'node:crypto';
import { loadConfig } from './config.ts';
import { getDb, runInTransaction } from './db/database.ts';
import type { UsageOperation, UsageProvider, UsageRange, UsageRecord } from './types.ts';
import {
  buildUsageChartSeries,
  getModelRatesUsdPerMillion,
  type OperationUsageBreakdown,
  type UsageTimeBucket,
} from './usageCharts.ts';
import { wsHub } from './ws.ts';

type UsageKeyTier = 'free' | 'paid' | 'local';

interface ModelUsageBreakdown {
  provider: UsageProvider;
  model: string;
  calls: number;
  freeCalls: number;
  paidCalls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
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
  totalCachedTokens: number;
  totalAudioMinutes: number;
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
  cacheSavedCostCny: number;
  monthCostCny: number;
  monthlyBudgetCny: number;
  budgetExceeded: boolean;
  byModel: ModelUsageBreakdown[];
  byOperation: OperationUsageBreakdown[];
  timeSeries: UsageTimeBucket[];
  recentRecords: UsageRecord[];
}

interface UsageLogRow {
  id: string;
  timestamp: number;
  provider: UsageProvider;
  key_tier: UsageKeyTier;
  operation: UsageOperation;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  audio_duration_sec: number | null;
  search_used: number;
  failover_from_free: number;
  estimated_cost_usd: number;
  estimated_cost_cny: number;
  saved_cost_cny: number;
  cache_saved_cost_cny: number;
  status: 'ok' | 'error';
  job_id: string | null;
}

const USD_TO_CNY = 7.25;
const MAX_USAGE_RECORDS = 2000;

function getCacheReadRateMultiplier(provider: UsageProvider, model: string): number {
  if (provider === 'qwen') return 0.2;
  const lower = model.toLowerCase();
  return lower.includes('helium') || lower.includes('gemini-4') ? 0.05 : 0.1;
}

export function estimateTextTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  return Math.max(1, Math.ceil(cjk * 1.4 + (trimmed.length - cjk) / 4));
}

export function calculateUsageCost(params: {
  provider: UsageProvider;
  keyTier: UsageKeyTier;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  timestamp?: number;
}): {
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
  cacheSavedCostCny: number;
} {
  const rates = getModelRatesUsdPerMillion(
    params.provider,
    params.model,
    params.timestamp ?? Date.now()
  );
  const safeInput = Math.max(0, params.inputTokens);
  const clampedCached = Math.min(safeInput, Math.max(0, params.cachedTokens ?? 0));
  const uncachedInput = safeInput - clampedCached;
  const cacheReadMultiplier = getCacheReadRateMultiplier(params.provider, params.model);
  // For TTS audio outputs when outputTokens isn't provided, estimate ~25 audio tokens/sec
  const effectiveOutput =
    params.outputTokens > 0
      ? params.outputTokens
      : params.audioDurationSec && params.audioDurationSec > 0
        ? Math.round(params.audioDurationSec * 25)
        : 0;

  const effectiveInputUsd =
    ((uncachedInput + clampedCached * cacheReadMultiplier) / 1_000_000) * rates.inputUsd;
  const cacheSavedUsd = ((clampedCached * (1 - cacheReadMultiplier)) / 1_000_000) * rates.inputUsd;
  const cacheSavedCostCny = Number((cacheSavedUsd * USD_TO_CNY).toFixed(4));

  let paidEquivalentUsd =
    effectiveInputUsd + (Math.max(0, effectiveOutput) / 1_000_000) * rates.outputUsd;
  if (params.searchUsed && params.provider === 'gemini') paidEquivalentUsd += 0.035;

  const paidEquivalentCny = paidEquivalentUsd * USD_TO_CNY;
  if (params.keyTier === 'free' || params.provider === 'local') {
    return {
      estimatedCostUsd: 0,
      estimatedCostCny: 0,
      savedCostCny: Number(paidEquivalentCny.toFixed(4)),
      cacheSavedCostCny,
    };
  }
  return {
    estimatedCostUsd: Number(paidEquivalentUsd.toFixed(6)),
    estimatedCostCny: Number(paidEquivalentCny.toFixed(4)),
    savedCostCny: 0,
    cacheSavedCostCny,
  };
}

function parseUsageProvider(raw: string): UsageProvider {
  return raw === 'local' || raw === 'qwen' || raw === 'chatgpt-plan' || raw === 'openai-compat'
    ? raw
    : 'gemini';
}

function mapUsageRow(row: UsageLogRow): { record: UsageRecord; cacheSavedCostCny: number } {
  const cachedTokens = Number(row.cached_tokens ?? 0);
  const provider = parseUsageProvider(row.provider);
  const record: UsageRecord = {
    id: row.id,
    timestamp: Number(row.timestamp),
    provider,
    keyTier: row.key_tier,
    operation: row.operation,
    model: row.model,
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    ...(cachedTokens > 0 ? { cachedTokens } : {}),
    ...(row.audio_duration_sec !== null
      ? { audioDurationSec: Number(row.audio_duration_sec) }
      : {}),
    ...(row.search_used ? { searchUsed: true } : {}),
    ...(row.failover_from_free ? { failoverFromFree: true } : {}),
    estimatedCostUsd: Number(row.estimated_cost_usd),
    estimatedCostCny: Number(row.estimated_cost_cny),
    savedCostCny: Number(row.saved_cost_cny),
    status: row.status,
    ...(row.job_id ? { jobId: row.job_id } : {}),
  };
  let cacheSavedCostCny = Number(row.cache_saved_cost_cny ?? 0);
  if (
    cacheSavedCostCny === 0 &&
    cachedTokens > 0 &&
    (provider === 'gemini' || provider === 'qwen')
  ) {
    cacheSavedCostCny = calculateUsageCost({
      provider,
      keyTier: row.key_tier,
      model: row.model,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      cachedTokens,
      timestamp: record.timestamp,
    }).cacheSavedCostCny;
  }
  return { record, cacheSavedCostCny };
}

export interface RecordUsageInput {
  provider: UsageProvider;
  keyTier: UsageKeyTier;
  operation: UsageOperation;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  failoverFromFree?: boolean;
  status: 'ok' | 'error';
  jobId?: string;
  timestamp?: number;
}

export async function recordUsage(input: RecordUsageInput): Promise<UsageRecord> {
  const timestamp = input.timestamp ?? Date.now();
  const safeInput = Math.max(0, Math.round(input.inputTokens));
  const safeOutput = Math.max(0, Math.round(input.outputTokens));
  const safeCached = Math.min(safeInput, Math.max(0, Math.round(input.cachedTokens ?? 0)));
  const cost = calculateUsageCost({
    provider: input.provider,
    keyTier: input.keyTier,
    model: input.model,
    inputTokens: safeInput,
    outputTokens: safeOutput,
    cachedTokens: safeCached,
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
    inputTokens: safeInput,
    outputTokens: safeOutput,
    ...(safeCached > 0 ? { cachedTokens: safeCached } : {}),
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

  const db = getDb();
  runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO usage_logs (id, timestamp, provider, key_tier, operation, model, input_tokens, output_tokens, cached_tokens, audio_duration_sec, search_used, failover_from_free, estimated_cost_usd, estimated_cost_cny, saved_cost_cny, cache_saved_cost_cny, status, job_id) VALUES (${Array(18).fill('?').join(',')})`
    ).run(
      record.id,
      record.timestamp,
      record.provider,
      record.keyTier,
      record.operation,
      record.model,
      record.inputTokens,
      record.outputTokens,
      safeCached,
      record.audioDurationSec ?? null,
      record.searchUsed ? 1 : 0,
      record.failoverFromFree ? 1 : 0,
      record.estimatedCostUsd,
      record.estimatedCostCny,
      record.savedCostCny,
      cost.cacheSavedCostCny,
      record.status,
      record.jobId ?? null
    );
    db.prepare(
      'DELETE FROM usage_logs WHERE id NOT IN (SELECT id FROM usage_logs ORDER BY timestamp DESC LIMIT ?)'
    ).run(MAX_USAGE_RECORDS);
  });

  wsHub.emitUsageRecorded(record);
  return record;
}

function getRangeStartMs(range: UsageRange, now: Date): number {
  if (range === 'today')
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  return 0;
}

export async function getUsageSummary(range: UsageRange = 'month'): Promise<UsageSummaryResponse> {
  const rows = getDb()
    .prepare('SELECT * FROM usage_logs ORDER BY timestamp ASC')
    .all() as unknown as UsageLogRow[];
  const [entries, config] = [rows.map(mapUsageRow), await loadConfig()];
  const now = new Date();
  const startMs = getRangeStartMs(range, now);
  const monthStartMs = getRangeStartMs('month', now);

  const filtered = entries.filter((e) => e.record.timestamp >= startMs);
  const monthEntries = entries.filter((e) => e.record.timestamp >= monthStartMs);

  let [freeCalls, paidCalls, localCalls, failoverCount] = [0, 0, 0, 0];
  let [totalInputTokens, totalOutputTokens, totalCachedTokens, totalAudioSec] = [0, 0, 0, 0];
  let [estimatedCostUsd, estimatedCostCny, savedCostCny, cacheSavedCostCny] = [0, 0, 0, 0];
  const modelMap = new Map<string, ModelUsageBreakdown>();

  for (const { record: r, cacheSavedCostCny: rowCacheSaved } of filtered) {
    if (r.keyTier === 'free') freeCalls += 1;
    else if (r.keyTier === 'paid') paidCalls += 1;
    else localCalls += 1;
    if (r.failoverFromFree) failoverCount += 1;

    totalInputTokens += r.inputTokens;
    totalOutputTokens += r.outputTokens;
    totalCachedTokens += r.cachedTokens ?? 0;
    totalAudioSec += r.audioDurationSec ?? 0;
    estimatedCostUsd += r.estimatedCostUsd;
    estimatedCostCny += r.estimatedCostCny;
    savedCostCny += r.savedCostCny;
    cacheSavedCostCny += rowCacheSaved;

    const mapKey = `${r.provider}::${r.model}`;
    const b = modelMap.get(mapKey) ?? {
      provider: r.provider,
      model: r.model,
      calls: 0,
      freeCalls: 0,
      paidCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      audioMinutes: 0,
      estimatedCostCny: 0,
      savedCostCny: 0,
    };
    b.calls += 1;
    if (r.keyTier === 'free') b.freeCalls += 1;
    else if (r.keyTier === 'paid') b.paidCalls += 1;
    b.inputTokens += r.inputTokens;
    b.outputTokens += r.outputTokens;
    b.cachedTokens += r.cachedTokens ?? 0;
    b.audioMinutes = Number((b.audioMinutes + (r.audioDurationSec ?? 0) / 60).toFixed(2));
    b.estimatedCostCny = Number((b.estimatedCostCny + r.estimatedCostCny).toFixed(4));
    b.savedCostCny = Number((b.savedCostCny + r.savedCostCny).toFixed(4));
    modelMap.set(mapKey, b);
  }

  const monthCostCny = Number(
    monthEntries.reduce((sum, e) => sum + e.record.estimatedCostCny, 0).toFixed(4)
  );
  const monthlyBudgetCny = config.monthlyBudgetCny || 0;

  const { timeSeries, byOperation } = buildUsageChartSeries(
    filtered.map((e) => e.record),
    range,
    now
  );

  return {
    range,
    totalCalls: filtered.length,
    freeCalls,
    paidCalls,
    localCalls,
    failoverCount,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    totalAudioMinutes: Number((totalAudioSec / 60).toFixed(2)),
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    estimatedCostCny: Number(estimatedCostCny.toFixed(4)),
    savedCostCny: Number(savedCostCny.toFixed(4)),
    cacheSavedCostCny: Number(cacheSavedCostCny.toFixed(4)),
    monthCostCny,
    monthlyBudgetCny,
    budgetExceeded: monthlyBudgetCny > 0 && monthCostCny >= monthlyBudgetCny,
    byModel: Array.from(modelMap.values()).sort((a, b) => b.calls - a.calls),
    byOperation,
    timeSeries,
    recentRecords: [...filtered]
      .reverse()
      .slice(0, 50)
      .map((e) => e.record),
  };
}

export async function resetUsageLedger(): Promise<{ clearedCount: number }> {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS count FROM usage_logs').get() as { count: number };
  db.prepare('DELETE FROM usage_logs').run();
  return { clearedCount: Number(row?.count ?? 0) };
}
