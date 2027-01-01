import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { TextLlmProvider, UsageRange, UsageSummary } from '../../types';
import { CHATGPT_USAGE_SETTINGS_URL } from '../../utils/textLlm';
import { sharedWsClient } from '../../utils/wsClient';
import { UsageChartsPanel } from './UsageChartsPanel';
import { formatCny, formatTokens, formatUsageModelName, USAGE_OP_LABEL } from './usageFormatters';

export function UsageDashboardCard({ textLlmProvider }: { textLlmProvider?: TextLlmProvider }) {
  const [range, setRange] = useState<UsageRange>('month');
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const loadUsage = useCallback(async (targetRange: UsageRange) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/usage?range=${targetRange}`);
      if (!res.ok) return;
      const data = (await res.json()) as UsageSummary;
      setSummary(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsage(range);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [range, loadUsage]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'usage:recorded') {
        void loadUsage(range);
      }
    });
  }, [range, loadUsage]);

  const handleReset = async () => {
    setResetting(true);
    try {
      await fetch('/api/usage/reset', { method: 'POST' });
      await loadUsage(range);
    } finally {
      setResetting(false);
    }
  };

  const totalTokens = (summary?.totalInputTokens ?? 0) + (summary?.totalOutputTokens ?? 0);
  const totalCachedTokens = summary?.totalCachedTokens ?? 0;
  const cacheSavedCostCny = summary?.cacheSavedCostCny ?? 0;
  const audioMinutes = (summary?.totalAudioMinutes ?? 0).toFixed(1);
  const recentRecords = summary?.recentRecords ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 border-b pb-4">
        <div className="flex flex-col gap-0.5">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <BarChart3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Token 用量与费用看板
          </CardTitle>
          <CardDescription className="text-xs">
            实时可视化统计 Token 消耗趋势、上下文缓存命中与费用分布（1 USD = 7.25 CNY）。
          </CardDescription>
        </div>

        <div className="flex flex-nowrap items-center justify-between gap-2 w-full">
          <Tabs
            value={range}
            onValueChange={(v) => {
              setRange(v as UsageRange);
              setShowLogs(false);
            }}
          >
            <TabsList className="group-data-horizontal/tabs:h-8 inline-flex">
              <TabsTrigger value="today" className="text-xs px-2 sm:px-3">
                今日
              </TabsTrigger>
              <TabsTrigger value="month" className="text-xs px-2 sm:px-3">
                本月
              </TabsTrigger>
              <TabsTrigger value="all" className="text-xs px-2 sm:px-3">
                全部
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap"
              disabled={loading}
              onClick={() => void loadUsage(range)}
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap"
              disabled={resetting}
              onClick={() => void handleReset()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空记录
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-5">
        {summary?.budgetExceeded && (
          <Alert>
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <AlertDescription className="text-xs">
              本月预估付费费用 <strong>{formatCny(summary.monthCostCny)}</strong> 已超过警戒线{' '}
              <strong>{formatCny(summary.monthlyBudgetCny)}</strong>，可考虑切换为「仅用免费
              Key」或本地引擎。
            </AlertDescription>
          </Alert>
        )}

        {(textLlmProvider === 'chatgpt-plan' ||
          summary?.byModel.some((m) => m.provider === 'chatgpt-plan')) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              ChatGPT 订阅调用消耗套餐额度（不计入按量 API 费用），可在官方设置查看配额与限额。
            </span>
            <a
              href={CHATGPT_USAGE_SETTINGS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 shrink-0"
            >
              管理用量
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}

        {/* Compact 4-KPI Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">免费累计省下</div>
            <div className="text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatCny(summary?.savedCostCny ?? 0)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {summary?.freeCalls ?? 0} 免费 · {summary?.localCalls ?? 0} 本地
            </div>
          </div>

          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">付费预估费用</div>
            <div className="text-lg font-semibold tabular-nums text-foreground">
              {formatCny(summary?.estimatedCostCny ?? 0)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {summary?.paidCalls ?? 0} 次付费 · 接力 {summary?.failoverCount ?? 0} 次
            </div>
          </div>

          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">总 Token / 音频</div>
            <div className="text-lg font-semibold tabular-nums text-foreground">
              {formatTokens(totalTokens)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {audioMinutes} 分钟音频
            </div>
          </div>

          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">上下文缓存节约</div>
            <div
              className={`text-lg font-semibold tabular-nums ${
                cacheSavedCostCny > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground'
              }`}
            >
              {formatCny(cacheSavedCostCny)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              命中 {formatTokens(totalCachedTokens)} Token
            </div>
          </div>
        </div>

        {/* Visual Charts: Trend + Breakdown */}
        <UsageChartsPanel summary={summary} />

        {/* Collapsible Raw Call Logs (collapsed by default) */}
        <div className="border-t border-border pt-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              原始调用明细（共 {recentRecords.length} 条）
            </span>
            {recentRecords.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setShowLogs((prev) => !prev)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {showLogs ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    收起明细
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    展开明细
                  </>
                )}
              </Button>
            )}
          </div>

          {showLogs && recentRecords.length > 0 && (
            <div className="border-t border-b border-border divide-y divide-border max-h-80 overflow-y-auto">
              {recentRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-xs font-medium ${
                        rec.failoverFromFree
                          ? 'border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                          : rec.keyTier === 'free'
                            ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : rec.keyTier === 'paid'
                              ? 'border-blue-600/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                              : 'border-transparent bg-muted text-muted-foreground'
                      }`}
                    >
                      {rec.failoverFromFree
                        ? '免费→付费接力'
                        : rec.keyTier === 'free'
                          ? '免费'
                          : rec.keyTier === 'paid'
                            ? '付费'
                            : '本地'}
                    </span>
                    <span className="font-medium text-foreground">
                      {USAGE_OP_LABEL[rec.operation] || rec.operation}
                    </span>
                    <span className="text-xs text-muted-foreground truncate" title={rec.model}>
                      {formatUsageModelName(rec.model)}
                    </span>
                    {rec.searchUsed && (
                      <span className="text-xs text-blue-600 dark:text-blue-400">+搜索</span>
                    )}
                    {(rec.cachedTokens ?? 0) > 0 && (
                      <span className="text-xs text-emerald-600 dark:text-emerald-400 tabular-nums">
                        缓存 {formatTokens(rec.cachedTokens ?? 0)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 tabular-nums text-xs text-muted-foreground shrink-0">
                    <span>{formatTokens(rec.inputTokens + rec.outputTokens)} Token</span>
                    <span
                      className={
                        rec.keyTier === 'free'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-foreground'
                      }
                    >
                      {rec.keyTier === 'free'
                        ? `省 ${formatCny(rec.savedCostCny)}`
                        : formatCny(rec.estimatedCostCny)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
