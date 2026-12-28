import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { UsageRange, UsageSummary } from '../../types';
import { sharedWsClient } from '../../utils/wsClient';

function formatCny(val: number): string {
  return `¥${val.toFixed(val < 0.1 && val > 0 ? 4 : 2)}`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const OP_LABEL: Record<string, string> = {
  asr: '语音转写',
  rewrite: 'AI 改写',
  tts: '语音合成',
  voicedesign: '声线生成',
  voiceclone: '声音克隆',
};

export function UsageDashboardCard() {
  const [range, setRange] = useState<UsageRange>('month');
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);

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

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex flex-col gap-0.5">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <BarChart3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            本地用量与费用账本
          </CardTitle>
          <CardDescription className="text-xs">
            实时统计免费额度省下金额、上下文缓存命中节约、付费预估费用与自动接力次数（1 USD = 7.25
            CNY）。
          </CardDescription>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
          <Tabs value={range} onValueChange={(v) => setRange(v as UsageRange)}>
            <TabsList className="group-data-horizontal/tabs:h-9 sm:group-data-horizontal/tabs:h-8 grid grid-cols-3 w-full sm:w-auto sm:inline-flex">
              <TabsTrigger value="today" className="text-xs px-2.5">
                今日
              </TabsTrigger>
              <TabsTrigger value="month" className="text-xs px-2.5">
                本月
              </TabsTrigger>
              <TabsTrigger value="all" className="text-xs px-2.5">
                全部
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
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
              variant="ghost"
              size="sm"
              disabled={resetting}
              onClick={() => void handleReset()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空记录
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-6">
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

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">免费累计省下</div>
            <div className="text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatCny(summary?.savedCostCny ?? 0)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {summary?.freeCalls ?? 0} 免费 / {summary?.localCalls ?? 0} 本地
            </div>
          </div>

          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">付费预估费用</div>
            <div className="text-lg font-semibold tabular-nums text-foreground">
              {formatCny(summary?.estimatedCostCny ?? 0)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {summary?.paidCalls ?? 0} 次付费调用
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

          <div className="rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">免费→付费接力</div>
            <div className="text-lg font-semibold tabular-nums text-foreground">
              {summary?.failoverCount ?? 0} 次
            </div>
            <div className="text-xs text-muted-foreground">超限或拥堵自动切</div>
          </div>

          <div className="col-span-2 lg:col-span-1 rounded-lg bg-muted/45 p-3.5 flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">Token / 音频时长</div>
            <div className="text-lg font-semibold tabular-nums text-foreground">
              {formatTokens(totalTokens)}
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              {audioMinutes} 分钟音频
            </div>
          </div>
        </div>

        {summary && summary.byModel.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-xs font-medium text-muted-foreground">按模型分布</div>

            {/* H5 stacked summary rows (zero horizontal swipe) */}
            <div className="md:hidden divide-y divide-border border-t border-b border-border">
              {summary.byModel.map((row) => (
                <div key={`m-${row.provider}-${row.model}`} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-mono text-xs font-medium text-foreground truncate">
                      {row.model}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground shrink-0">
                      {row.calls} 次 · {formatTokens(row.inputTokens + row.outputTokens)} Token
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      省下 {formatCny(row.savedCostCny)}
                      {(row.cachedTokens ?? 0) > 0
                        ? ` · 缓存 ${formatTokens(row.cachedTokens ?? 0)}`
                        : ''}
                    </span>
                    <span className="text-foreground">付费 {formatCny(row.estimatedCostCny)}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* PC/Tablet data table */}
            <div className="hidden md:block border-t border-b border-border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-2">模型</TableHead>
                    <TableHead className="text-right">调用</TableHead>
                    <TableHead className="text-right">Token</TableHead>
                    <TableHead className="text-right">缓存命中</TableHead>
                    <TableHead className="text-right">省下</TableHead>
                    <TableHead className="text-right pr-2">预估费用</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.byModel.map((row) => (
                    <TableRow key={`${row.provider}-${row.model}`}>
                      <TableCell className="pl-2 font-mono text-xs">{row.model}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.calls}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {formatTokens(row.inputTokens + row.outputTokens)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-muted-foreground">
                        {(row.cachedTokens ?? 0) > 0 ? formatTokens(row.cachedTokens ?? 0) : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-emerald-600 dark:text-emerald-400">
                        {formatCny(row.savedCostCny)}
                      </TableCell>
                      <TableCell className="text-right pr-2 tabular-nums text-xs">
                        {formatCny(row.estimatedCostCny)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="text-xs font-medium text-muted-foreground tabular-nums">
            最近调用明细（共 {summary?.recentRecords.length ?? 0} 条）
          </div>
          {!summary || summary.recentRecords.length === 0 ? (
            <div className="rounded-lg bg-muted/35 py-8 text-center text-xs text-muted-foreground">
              当前时间范围内暂无调用记录。
            </div>
          ) : (
            <div className="border-t border-b border-border divide-y divide-border max-h-64 overflow-y-auto">
              {summary.recentRecords.slice(0, 50).map((rec) => (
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
                      {OP_LABEL[rec.operation] || rec.operation}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground truncate">
                      {rec.model}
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
