import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ListPlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { RadarGroupId, RadarPayload, SettingsTab } from '../../types';
import { RadarSourcesDialog } from './RadarSourcesDialog';
import { RadarToolbar } from './RadarToolbar';
import { RadarVideoCard } from './RadarVideoCard';

interface WeeklyRadarSectionProps {
  onEnqueueYouTubeUrls: (urls: string[]) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onGoTasks?: () => void;
}

async function fetchRadarPayload(
  group: RadarGroupId | 'all',
  days: number,
  month: string | null,
  minMinutes: number
): Promise<RadarPayload> {
  const params = new URLSearchParams({
    days: String(days),
    minMinutes: String(minMinutes),
    group,
  });
  if (month) params.set('month', month);
  const res = await fetch(`/api/radar?${params.toString()}`);
  if (!res.ok) throw new Error('读取频道雷达失败');
  return (await res.json()) as RadarPayload;
}

export function WeeklyRadarSection({
  onEnqueueYouTubeUrls,
  onOpenSettings,
  onGoTasks,
}: WeeklyRadarSectionProps) {
  const [payload, setPayload] = useState<RadarPayload | null>(null);
  const [group, setGroup] = useState<RadarGroupId | 'all'>('all');
  const [days, setDays] = useState<30 | 7>(30);
  const [month, setMonth] = useState<string | null>(null);
  const [minMinutes, setMinMinutes] = useState<0 | 10 | 20>(10);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [selectedUrls, setSelectedUrls] = useState<Map<string, string>>(() => new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const [enqueuedJustNow, setEnqueuedJustNow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoRefreshedRef = useRef(false);
  const requestSeqRef = useRef(0);
  const filtersRef = useRef({ group, days, month, minMinutes });
  useEffect(() => {
    filtersRef.current = { group, days, month, minMinutes };
  }, [group, days, month, minMinutes]);

  const reloadRadar = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const f = filtersRef.current;
    const data = await fetchRadarPayload(f.group, f.days, f.month, f.minMinutes);
    if (seq === requestSeqRef.current) {
      setPayload(data);
      setError(null);
    }
    return data;
  }, []);

  const handleRefresh = useCallback(
    async (silent = false) => {
      setRefreshing(true);
      if (!silent) {
        setError(null);
        setNotice(null);
      }
      try {
        const res = await fetch('/api/radar/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ translate: true }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          summary?: { fetchedSources: number; translatedCount: number };
        };
        if (!res.ok) throw new Error(body.error || '刷新失败');
        await reloadRadar();
        if (!silent && body.summary) {
          const transPart =
            body.summary.translatedCount > 0
              ? `，已新增翻译 ${body.summary.translatedCount} 条标题与简介（历史译文已复用）`
              : '（已有译文均已复用，无需重复翻译）';
          setNotice(`已更新 ${body.summary.fetchedSources} 个精选订阅源${transPart}。`);
        }
      } catch (err) {
        if (!silent) setError(err instanceof Error ? err.message : '刷新频道雷达失败');
      } finally {
        setRefreshing(false);
      }
    },
    [reloadRadar]
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    const timer = window.setTimeout(() => {
      void fetchRadarPayload(group, days, month, minMinutes)
        .then((data) => {
          if (cancelled || seq !== requestSeqRef.current) return;
          setPayload(data);
          setError(null);
          if (data.stale && !autoRefreshedRef.current) {
            autoRefreshedRef.current = true;
            void handleRefresh(true);
          }
        })
        .catch((err) => {
          if (!cancelled && seq === requestSeqRef.current) {
            setError(err instanceof Error ? err.message : '加载频道雷达失败');
          }
        })
        .finally(() => {
          if (!cancelled && seq === requestSeqRef.current) setLoading(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [group, days, month, minMinutes, handleRefresh]);

  const handleBatchTranslate = async () => {
    setTranslating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/radar/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(month ? { month } : { days }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        translatedCount?: number;
        skippedNoKey?: boolean;
      };
      if (!res.ok) throw new Error(body.error || '批量翻译失败');
      await reloadRadar();
      setNotice(
        body.skippedNoKey
          ? '尚未配置 Gemini API Key，无法批量翻译。'
          : body.translatedCount
            ? `已批量翻译并持久缓存 ${body.translatedCount} 条标题与简介。`
            : '当前期数内容已全部翻译完毕，无需重复处理。'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量翻译失败');
    } finally {
      setTranslating(false);
    }
  };

  const items = useMemo(() => payload?.items ?? [], [payload?.items]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.videoId, i])), [items]);

  const toggleSelect = (videoId: string) => {
    setSelectedUrls((prev) => {
      const next = new Map(prev);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        const item = itemById.get(videoId);
        next.set(videoId, item?.url || `https://www.youtube.com/watch?v=${videoId}`);
      }
      return next;
    });
  };

  const handleBatchEnqueue = () => {
    const urls = Array.from(selectedUrls.values());
    if (urls.length === 0) return;
    onEnqueueYouTubeUrls(urls);
    setSelectedUrls(new Map());
    setEnqueuedJustNow(true);
    setNotice(`已将 ${urls.length} 期长视频加入后台播客队列。`);
    window.setTimeout(() => void reloadRadar().catch(() => {}), 800);
  };

  const rangeDesc = month ? `${month.replace('-', '年')}月刊` : `近 ${days} 天`;

  return (
    <div className="w-full flex flex-col gap-4 sm:gap-6 min-w-0">
      <RadarToolbar
        payload={payload}
        itemCount={items.length}
        group={group}
        days={days}
        month={month}
        minMinutes={minMinutes}
        refreshing={refreshing}
        translating={translating}
        onChangeGroup={setGroup}
        onSelectRollingDays={(d) => {
          setMonth(null);
          setDays(d);
        }}
        onSelectMonth={setMonth}
        onChangeMinMinutes={setMinMinutes}
        onRefresh={() => {
          setEnqueuedJustNow(false);
          void handleRefresh(false);
        }}
        onTranslate={() => {
          setEnqueuedJustNow(false);
          void handleBatchTranslate();
        }}
        onOpenManage={() => setManageOpen(true)}
      />

      <div className="flex flex-col gap-4">
        {payload && !payload.hasGeminiKey && payload.untranslatedCount > 0 && (
          <div className="rounded-lg bg-muted/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              配置 Gemini API Key 后，拉取雷达更新时可自动把外语标题与简介批量翻译并永久缓存。
            </span>
            <button
              type="button"
              onClick={() => onOpenSettings('keys')}
              className="text-foreground font-medium underline underline-offset-2 shrink-0"
            >
              前往配置密钥
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
            <span>{notice}</span>
            {enqueuedJustNow && onGoTasks && (
              <button
                type="button"
                onClick={onGoTasks}
                className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0"
              >
                前往任务中心查看进度
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {selectedUrls.size > 0 && (
          <div className="sticky top-16 z-20 rounded-lg border border-primary/30 bg-background/95 backdrop-blur-md shadow-sm px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              已选 <span className="tabular-nums">{selectedUrls.size}</span> 期长视频
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedUrls(new Map())}
                className="h-8 text-xs"
              >
                清空
              </Button>
              <Button type="button" size="sm" onClick={handleBatchEnqueue} className="h-8 text-xs">
                <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                一键入队生成播客
              </Button>
            </div>
          </div>
        )}

        {loading && !payload ? (
          <Card className="py-14 text-center">
            <CardContent className="text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              正在载入期刊雷达…
            </CardContent>
          </Card>
        ) : items.length === 0 ? (
          <Card className="py-12 text-center">
            <CardContent className="flex flex-col gap-2">
              <p className="text-sm font-medium text-foreground">
                {refreshing ? '正在拉取精选频道最新长视频…' : `${rangeDesc}暂无符合条件的长视频`}
              </p>
              <p className="text-xs text-muted-foreground">
                {refreshing
                  ? '拉取完成后若已配置 Gemini Key 会自动批量翻译中文标题与简介'
                  : '可切换往期月刊或选择「不限时长」，或点击右上角「拉取本期」。'}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5">
            {items.map((item) => (
              <RadarVideoCard
                key={item.videoId}
                item={item}
                selected={selectedUrls.has(item.videoId)}
                onToggle={toggleSelect}
              />
            ))}
          </div>
        )}
      </div>

      {payload && (
        <RadarSourcesDialog
          open={manageOpen}
          onOpenChange={setManageOpen}
          groups={payload.groups}
          sources={payload.sources}
          onSourcesChanged={async () => {
            await reloadRadar();
          }}
        />
      )}
    </div>
  );
}
