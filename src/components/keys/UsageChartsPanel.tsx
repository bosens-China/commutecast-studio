import { useMemo, useState } from 'react';
import type { UsageSummary } from '../../types';
import { formatCny, formatTokens, formatUsageModelName, USAGE_OP_LABEL } from './usageFormatters';

interface UsageChartsPanelProps {
  summary: UsageSummary | null;
}

type BreakdownTab = 'model' | 'operation';

export function UsageChartsPanel({ summary }: UsageChartsPanelProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('model');

  const series = useMemo(() => summary?.timeSeries ?? [], [summary?.timeSeries]);
  const maxBarTokens = useMemo(() => Math.max(1, ...series.map((b) => b.totalTokens)), [series]);
  const activeDays = useMemo(() => series.filter((b) => b.totalTokens > 0), [series]);
  const hasAnyTrend = activeDays.length > 0;

  const peakBucket = useMemo(() => {
    if (activeDays.length === 0) return null;
    return activeDays.reduce((best, cur) => (cur.totalTokens > best.totalTokens ? cur : best));
  }, [activeDays]);

  const latestActiveBucket = activeDays[activeDays.length - 1] ?? null;

  const activeBucket = useMemo(() => {
    if (hoveredKey) {
      const hit = series.find((b) => b.key === hoveredKey);
      if (hit) return hit;
    }
    return latestActiveBucket;
  }, [series, hoveredKey, latestActiveBucket]);

  const cacheHitRatePct = useMemo(() => {
    const totalInput = summary?.totalInputTokens ?? 0;
    const cached = summary?.totalCachedTokens ?? 0;
    if (totalInput <= 0 || cached <= 0) return 0;
    return Math.min(100, Math.round((cached / totalInput) * 100));
  }, [summary?.totalInputTokens, summary?.totalCachedTokens]);

  const breakdownRows = useMemo(() => {
    if (!summary) return [];
    if (breakdownTab === 'operation') {
      return (summary.byOperation ?? []).map((row) => ({
        key: row.operation,
        label: USAGE_OP_LABEL[row.operation] || row.operation,
        subLabel: `${row.calls} 次`,
        uncached: Math.max(0, row.inputTokens - row.cachedTokens),
        cached: row.cachedTokens,
        output: row.outputTokens,
        total: row.totalTokens,
        savedCostCny: row.savedCostCny,
        estimatedCostCny: row.estimatedCostCny,
      }));
    }
    return summary.byModel
      .map((row) => {
        const cached = Math.min(row.inputTokens, row.cachedTokens ?? 0);
        return {
          key: `${row.provider}-${row.model}`,
          label: formatUsageModelName(row.model),
          subLabel: `${row.calls} 次`,
          uncached: Math.max(0, row.inputTokens - cached),
          cached,
          output: row.outputTokens,
          total: row.inputTokens + row.outputTokens,
          savedCostCny: row.savedCostCny,
          estimatedCostCny: row.estimatedCostCny,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [summary, breakdownTab]);

  const maxBreakdownTokens = useMemo(
    () => Math.max(1, ...breakdownRows.map((r) => r.total)),
    [breakdownRows]
  );

  const labelStride = series.length > 20 ? 5 : series.length > 12 ? 3 : series.length > 6 ? 2 : 1;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch min-w-0">
      {/* Chart 1: Edge-to-Edge Apple Screen Time Style Stacked Bar Chart */}
      <div className="lg:col-span-7 rounded-2xl bg-muted/40 dark:bg-white/[0.035] p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5 min-w-0">
            <h3 className="text-sm font-medium text-foreground">Token 消耗趋势</h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              {activeBucket && hasAnyTrend ? (
                <>
                  <span className="font-medium text-foreground">{activeBucket.label}</span> · 共{' '}
                  {formatTokens(activeBucket.totalTokens)}（输入{' '}
                  {formatTokens(activeBucket.uncachedInputTokens)} · 缓存{' '}
                  {formatTokens(activeBucket.cachedTokens)} · 输出{' '}
                  {formatTokens(activeBucket.outputTokens)}）
                </>
              ) : (
                '按时间展示输入、缓存命中与输出 Token 堆叠分布'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full bg-[#0066d6] dark:bg-[#0a84ff]"
                aria-hidden="true"
              />
              输入
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full bg-[#34c759] dark:bg-[#30d158]"
                aria-hidden="true"
              />
              缓存
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full bg-[#ff9500] dark:bg-[#ff9f0a]"
                aria-hidden="true"
              />
              输出
            </span>
          </div>
        </div>

        {!hasAnyTrend ? (
          <div className="flex-1 min-h-[200px] rounded-xl bg-card/60 flex items-center justify-center text-xs text-muted-foreground">
            当前时间范围内暂无 Token 消耗数据。
          </div>
        ) : (
          <div
            className="flex-1 flex flex-col justify-end min-h-[210px] min-w-0"
            onMouseLeave={() => setHoveredKey(null)}
          >
            {/* Plot Area with full-width hairline grid */}
            <div className="relative h-44 sm:h-48 w-full flex flex-col justify-end">
              {/* Background gridlines + top/mid Y-axis ticks */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex flex-col justify-between"
              >
                <div className="relative border-t border-dashed border-border/70">
                  <span className="absolute -top-4 left-0 text-xs text-muted-foreground/80 tabular-nums">
                    {formatTokens(maxBarTokens)}
                  </span>
                </div>
                <div className="relative border-t border-dashed border-border/50">
                  <span className="absolute -top-4 left-0 text-xs text-muted-foreground/60 tabular-nums">
                    {formatTokens(Math.round(maxBarTokens / 2))}
                  </span>
                </div>
                <div className="border-t border-border/80" />
              </div>

              {/* Interactive Full-Width Stacked Bars */}
              <div
                role="img"
                aria-label="Token 消耗时间趋势堆叠柱状图"
                className="relative z-10 h-full flex items-stretch gap-[3px] sm:gap-1.5 pt-2 w-full"
              >
                {series.map((bucket) => {
                  const hasData = bucket.totalTokens > 0;
                  const heightPct = hasData
                    ? Math.max(4, (bucket.totalTokens / maxBarTokens) * 100)
                    : 0;
                  const uncachedShare = hasData
                    ? (bucket.uncachedInputTokens / bucket.totalTokens) * 100
                    : 0;
                  const cachedShare = hasData
                    ? (bucket.cachedTokens / bucket.totalTokens) * 100
                    : 0;
                  const outputShare = hasData ? Math.max(0, 100 - uncachedShare - cachedShare) : 0;
                  const isFocused = activeBucket?.key === bucket.key;
                  const isDimmed = hoveredKey !== null && hoveredKey !== bucket.key;

                  return (
                    <button
                      key={bucket.key}
                      type="button"
                      onMouseEnter={() => {
                        if (hasData) setHoveredKey(bucket.key);
                      }}
                      onFocus={() => {
                        if (hasData) setHoveredKey(bucket.key);
                      }}
                      onClick={() => {
                        if (hasData) setHoveredKey(bucket.key);
                      }}
                      aria-label={`${bucket.label}：${formatTokens(bucket.totalTokens)} Token`}
                      className={`group flex-1 h-full flex flex-col justify-end items-center focus:outline-none ${
                        hasData ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {hasData ? (
                        <div
                          className={`w-full max-w-[26px] rounded-t-[5px] overflow-hidden flex flex-col-reverse transition-opacity duration-150 ${
                            isDimmed ? 'opacity-40' : 'opacity-100'
                          } ${isFocused ? 'ring-2 ring-primary/35 ring-offset-1 ring-offset-transparent' : ''}`}
                          style={{ height: `${heightPct}%` }}
                        >
                          {uncachedShare > 0 && (
                            <div
                              className="w-full bg-[#0066d6]/90 dark:bg-[#0a84ff]/90"
                              style={{ height: `${uncachedShare}%` }}
                            />
                          )}
                          {cachedShare > 0 && (
                            <div
                              className="w-full bg-[#34c759]/90 dark:bg-[#30d158]/90"
                              style={{ height: `${cachedShare}%` }}
                            />
                          )}
                          {outputShare > 0 && (
                            <div
                              className="w-full bg-[#ff9500]/90 dark:bg-[#ff9f0a]/90"
                              style={{ height: `${outputShare}%` }}
                            />
                          )}
                        </div>
                      ) : (
                        <div className="w-full max-w-[14px] h-[2px] rounded-full bg-border/60" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clean Full-Width X-Axis Labels */}
            <div className="flex items-center gap-[3px] sm:gap-1.5 pt-2 w-full">
              {series.map((bucket, idx) => {
                const showLabel = idx === 0 || idx === series.length - 1 || idx % labelStride === 0;
                const isFocused = activeBucket?.key === bucket.key;
                return (
                  <div key={`lbl-${bucket.key}`} className="flex-1 text-center min-w-0">
                    {showLabel && (
                      <span
                        className={`text-xs tabular-nums whitespace-nowrap ${
                          isFocused ? 'text-foreground font-medium' : 'text-muted-foreground'
                        }`}
                      >
                        {bucket.label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Balanced Footer Meta Strip */}
        {hasAnyTrend && (
          <div className="pt-2.5 border-t border-border/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>活跃时段 {activeDays.length} 个</span>
            {peakBucket && (
              <span>
                峰值 {peakBucket.label}（{formatTokens(peakBucket.totalTokens)}）
              </span>
            )}
            <span>缓存命中率 {cacheHitRatePct}%</span>
          </div>
        )}
      </div>

      {/* Chart 2: Model / Operation Horizontal Distribution */}
      <div className="lg:col-span-5 rounded-2xl bg-muted/40 dark:bg-white/[0.035] p-4 sm:p-5 flex flex-col gap-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-foreground">消耗占比分布</h3>
          <div className="inline-flex items-center rounded-[9px] bg-[rgba(118,118,128,0.12)] dark:bg-[rgba(118,118,128,0.24)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setBreakdownTab('model')}
              className={`h-7 rounded-[7px] px-2.5 transition-colors cursor-pointer ${
                breakdownTab === 'model'
                  ? 'bg-white dark:bg-[#3a3a3c] text-foreground font-medium shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              按模型
            </button>
            <button
              type="button"
              onClick={() => setBreakdownTab('operation')}
              className={`h-7 rounded-[7px] px-2.5 transition-colors cursor-pointer ${
                breakdownTab === 'operation'
                  ? 'bg-white dark:bg-[#3a3a3c] text-foreground font-medium shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              按环节
            </button>
          </div>
        </div>

        {breakdownRows.length === 0 ? (
          <div className="flex-1 min-h-[200px] rounded-xl bg-card/60 flex items-center justify-center text-xs text-muted-foreground">
            暂无分布数据。
          </div>
        ) : (
          <div className="flex flex-col gap-3.5 min-w-0">
            {breakdownRows.slice(0, 6).map((row) => {
              const barPct = Math.max(4, Math.round((row.total / maxBreakdownTokens) * 100));
              const uncachedShare = row.total > 0 ? (row.uncached / row.total) * 100 : 100;
              const cachedShare = row.total > 0 ? (row.cached / row.total) * 100 : 0;
              const outputShare = Math.max(0, 100 - uncachedShare - cachedShare);

              return (
                <div key={row.key} className="flex flex-col gap-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                    <span className="font-medium text-foreground truncate" title={row.label}>
                      {row.label}
                    </span>
                    <span className="tabular-nums text-muted-foreground shrink-0">
                      {formatTokens(row.total)} · {row.subLabel}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full flex overflow-hidden rounded-full"
                      style={{ width: `${barPct}%` }}
                    >
                      {uncachedShare > 0 && (
                        <div
                          className="h-full bg-[#0066d6]/90 dark:bg-[#0a84ff]/90"
                          style={{ width: `${uncachedShare}%` }}
                        />
                      )}
                      {cachedShare > 0 && (
                        <div
                          className="h-full bg-[#34c759]/90 dark:bg-[#30d158]/90"
                          style={{ width: `${cachedShare}%` }}
                        />
                      )}
                      {outputShare > 0 && (
                        <div
                          className="h-full bg-[#ff9500]/90 dark:bg-[#ff9f0a]/90"
                          style={{ width: `${outputShare}%` }}
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      省 {formatCny(row.savedCostCny)}
                    </span>
                    <span>付费 {formatCny(row.estimatedCostCny)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
