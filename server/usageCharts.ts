import type { UsageOperation, UsageProvider, UsageRange, UsageRecord } from './types.ts';

const PRICE_HIKE_2027_MS = Date.UTC(2027, 0, 1, 0, 0, 0);
const USD_TO_CNY = 7.25;

export function getModelRatesUsdPerMillion(provider: UsageProvider, model: string, nowMs: number) {
  if (provider === 'local' || provider === 'openai-compat' || provider === 'chatgpt-plan') {
    return { inputUsd: 0, outputUsd: 0 };
  }
  const lower = model.toLowerCase();
  if (provider === 'qwen') {
    const cny = (inputCny: number, outputCny: number) => ({
      inputUsd: inputCny / USD_TO_CNY,
      outputUsd: outputCny / USD_TO_CNY,
    });
    if (lower.includes('qwen4-max') || lower.includes('qwen-max')) return cny(10, 30);
    if (lower.includes('qwen3.7-plus')) return cny(2, 8);
    if (lower.includes('qwen3.8-flash')) return cny(0.8, 2.7);
    if (lower.includes('qwen-plus')) return cny(0.8, 2);
    if (lower.includes('qwen-flash')) return cny(0.15, 1.5);
    if (lower.includes('qwen-long')) return cny(0.5, 2);
    if (lower.includes('qwen-turbo')) return cny(0.3, 0.6);
    return cny(0.8, 2);
  }
  const post2027 = nowMs >= PRICE_HIKE_2027_MS;
  if (lower.includes('3.8-flash-lite-tts')) {
    return post2027 ? { inputUsd: 1.0, outputUsd: 12.0 } : { inputUsd: 0.5, outputUsd: 6.0 };
  }
  if (lower.includes('3.8-flash-tts')) {
    return post2027 ? { inputUsd: 1.0, outputUsd: 18.0 } : { inputUsd: 0.5, outputUsd: 9.0 };
  }
  if (lower.includes('3.5-transcribe')) return { inputUsd: 2.0, outputUsd: 12.0 };
  if (lower.includes('helium')) return { inputUsd: 1.5, outputUsd: 7.5 };
  if (lower.includes('3.8-flash')) {
    return post2027 ? { inputUsd: 1.5, outputUsd: 7.5 } : { inputUsd: 0.75, outputUsd: 3.75 };
  }
  if (lower.includes('3.5-flash-lite')) return { inputUsd: 0.3, outputUsd: 2.5 };
  return { inputUsd: 0.5, outputUsd: 3.0 };
}

export interface UsageTimeBucket {
  key: string;
  label: string;
  calls: number;
  uncachedInputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
  savedCostCny: number;
}

export interface OperationUsageBreakdown {
  operation: UsageOperation;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
  savedCostCny: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function bucketKeyAndLabel(ts: number, range: UsageRange): { key: string; label: string } {
  const d = new Date(ts);
  if (range === 'today') {
    const h = pad2(d.getHours());
    return {
      key: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${h}`,
      label: `${h}:00`,
    };
  }
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  return { key: `${d.getFullYear()}-${mm}-${dd}`, label: `${mm}-${dd}` };
}

export function buildUsageChartSeries(
  records: UsageRecord[],
  range: UsageRange,
  now = new Date()
): {
  timeSeries: UsageTimeBucket[];
  byOperation: OperationUsageBreakdown[];
} {
  const bucketMap = new Map<string, UsageTimeBucket>();
  const opMap = new Map<UsageOperation, OperationUsageBreakdown>();

  // Pre-seed trailing slots so charts have a clean continuous time axis
  if (range === 'today') {
    const maxHour = Math.max(now.getHours(), 5);
    for (let h = 0; h <= maxHour; h++) {
      const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h);
      const { key, label } = bucketKeyAndLabel(slot.getTime(), 'today');
      bucketMap.set(key, {
        key,
        label,
        calls: 0,
        uncachedInputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostCny: 0,
        savedCostCny: 0,
      });
    }
  } else if (range === 'month') {
    const todayDay = now.getDate();
    for (let day = 1; day <= todayDay; day++) {
      const slot = new Date(now.getFullYear(), now.getMonth(), day);
      const { key, label } = bucketKeyAndLabel(slot.getTime(), 'month');
      bucketMap.set(key, {
        key,
        label,
        calls: 0,
        uncachedInputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostCny: 0,
        savedCostCny: 0,
      });
    }
  }

  for (const r of records) {
    const cached = Math.min(r.inputTokens, r.cachedTokens ?? 0);
    const uncached = Math.max(0, r.inputTokens - cached);
    const total = r.inputTokens + r.outputTokens;

    const { key, label } = bucketKeyAndLabel(r.timestamp, range);
    const b = bucketMap.get(key) ?? {
      key,
      label,
      calls: 0,
      uncachedInputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostCny: 0,
      savedCostCny: 0,
    };
    b.calls += 1;
    b.uncachedInputTokens += uncached;
    b.cachedTokens += cached;
    b.outputTokens += r.outputTokens;
    b.totalTokens += total;
    b.estimatedCostCny = Number((b.estimatedCostCny + r.estimatedCostCny).toFixed(4));
    b.savedCostCny = Number((b.savedCostCny + r.savedCostCny).toFixed(4));
    bucketMap.set(key, b);

    const op = opMap.get(r.operation) ?? {
      operation: r.operation,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      estimatedCostCny: 0,
      savedCostCny: 0,
    };
    op.calls += 1;
    op.inputTokens += r.inputTokens;
    op.outputTokens += r.outputTokens;
    op.cachedTokens += cached;
    op.totalTokens += total;
    op.estimatedCostCny = Number((op.estimatedCostCny + r.estimatedCostCny).toFixed(4));
    op.savedCostCny = Number((op.savedCostCny + r.savedCostCny).toFixed(4));
    opMap.set(r.operation, op);
  }

  const timeSeries = Array.from(bucketMap.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-31);
  const byOperation = Array.from(opMap.values()).sort((a, b) => b.totalTokens - a.totalTokens);

  return { timeSeries, byOperation };
}
