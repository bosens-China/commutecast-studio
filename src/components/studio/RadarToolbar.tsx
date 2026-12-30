import {
  BookOpen,
  Calendar,
  Clock,
  Languages,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { RadarGroupId, RadarPayload } from '../../types';
import { formatRadarRelativeTime } from './RadarVideoCard';

interface RadarToolbarProps {
  payload: RadarPayload | null;
  itemCount: number;
  group: RadarGroupId | 'all';
  days: 30 | 7;
  month: string | null;
  minMinutes: 0 | 10 | 20;
  refreshing: boolean;
  translating: boolean;
  onChangeGroup: (group: RadarGroupId | 'all') => void;
  onSelectRollingDays: (days: 30 | 7) => void;
  onSelectMonth: (month: string | null) => void;
  onChangeMinMinutes: (minMinutes: 0 | 10 | 20) => void;
  onRefresh: () => void;
  onTranslate: () => void;
  onOpenManage: () => void;
}

const DURATION_LABELS: Record<0 | 10 | 20, string> = {
  10: '≥ 10 分钟',
  20: '≥ 20 分钟',
  0: '不限时长',
};

const INLINE_ARCHIVE_LIMIT = 3;

export function RadarToolbar({
  payload,
  itemCount,
  group,
  days,
  month,
  minMinutes,
  refreshing,
  translating,
  onChangeGroup,
  onSelectRollingDays,
  onSelectMonth,
  onChangeMinMinutes,
  onRefresh,
  onTranslate,
  onOpenManage,
}: RadarToolbarProps) {
  const months = payload?.availableMonths ?? [];
  const inlineMonths = months.slice(0, INLINE_ARCHIVE_LIMIT);
  const overflowMonths = months.slice(INLINE_ARCHIVE_LIMIT);
  const selectedOverflow = month ? overflowMonths.find((m) => m.key === month) : null;
  const activeIssueLabel = month
    ? `${months.find((m) => m.key === month)?.label ?? month.replace('-', '年') + '月'}刊`
    : '最新一期';

  return (
    <div className="flex flex-col gap-3 min-w-0">
      {/* Row 1: Title + concise issue meta + unified outline actions */}
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] whitespace-nowrap">期刊雷达</h1>
          {payload && (
            <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
              {activeIssueLabel} · {itemCount} 期长视频
              {payload.lastRefreshedAt
                ? ` · 更新于 ${formatRadarRelativeTime(payload.lastRefreshedAt)}`
                : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          {payload?.hasGeminiKey && (payload.untranslatedCount ?? 0) > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={translating}
              onClick={onTranslate}
              className="h-8 px-2.5 text-xs whitespace-nowrap"
            >
              {translating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              补译 ({payload.untranslatedCount})
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={onRefresh}
            className="h-8 px-2.5 text-xs whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {refreshing ? '拉取中…' : '拉取本期'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenManage}
            className="h-8 px-2.5 text-xs whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            管理频道
          </Button>
        </div>
      </div>

      {/* Row 2: Periodical Issue Switcher (Latest Issue vs Monthly Archives) + Window & Duration */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-2xl bg-card ring-1 ring-black/[0.06] dark:ring-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.03)] px-3 py-2 min-w-0">
        <div
          role="tablist"
          aria-label="期刊期号切换"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap min-w-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={month === null}
            onClick={() => onSelectMonth(null)}
            className={`inline-flex items-center gap-1.5 h-8 rounded-[10px] px-3 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              month === null
                ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/80'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>最新一期</span>
          </button>

          {inlineMonths.map((m) => {
            const active = month === m.key;
            return (
              <button
                key={m.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectMonth(m.key)}
                className={`inline-flex items-center gap-1 h-8 rounded-[10px] px-3 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/80'
                }`}
              >
                <span>{m.label}刊</span>
                <span className="opacity-65">({m.count})</span>
              </button>
            );
          })}

          {overflowMonths.length > 0 && (
            <Select
              value={selectedOverflow ? selectedOverflow.key : ''}
              onValueChange={(val) => {
                if (val) onSelectMonth(val);
              }}
            >
              <SelectTrigger
                aria-label="更多往期月刊"
                className={`h-8 text-xs px-2.5 gap-1.5 w-auto min-w-[104px] shrink-0 ${
                  selectedOverflow
                    ? 'bg-background font-medium border-border'
                    : 'bg-transparent border-dashed text-muted-foreground'
                }`}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <SelectValue placeholder="更早往期">
                  {selectedOverflow ? `${selectedOverflow.label}刊` : '更早往期'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {overflowMonths.map((m) => (
                  <SelectItem key={m.key} value={m.key}>
                    {m.label}刊 · {m.count} 期
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {month === null && (
            <div
              role="group"
              aria-label="本期时间范围"
              className="inline-flex items-center rounded-md border border-border bg-background p-0.5 shrink-0"
            >
              {([30, 7] as const).map((d) => {
                const active = days === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onSelectRollingDays(d)}
                    className={`h-7 rounded-sm px-2 text-xs whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    近 {d} 天
                  </button>
                );
              })}
            </div>
          )}

          <Select
            value={String(minMinutes)}
            onValueChange={(val) => {
              const num = Number(val);
              if (num === 0 || num === 10 || num === 20) onChangeMinMinutes(num);
            }}
          >
            <SelectTrigger
              aria-label="最短时长筛选"
              className="h-8 text-xs px-2.5 gap-1.5 bg-background w-auto min-w-[100px]"
            >
              <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
              <SelectValue>{DURATION_LABELS[minMinutes]}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {([10, 20, 0] as const).map((m) => (
                <SelectItem key={m} value={String(m)}>
                  {DURATION_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Row 3: Category pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap min-w-0 -mx-1 px-1 py-0.5">
        <button
          type="button"
          onClick={() => onChangeGroup('all')}
          className={`inline-flex items-center h-8 rounded-full px-3 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            group === 'all'
              ? 'bg-primary text-primary-foreground font-medium'
              : 'bg-muted/70 text-muted-foreground hover:text-foreground'
          }`}
        >
          全部
        </button>
        {(payload?.groups ?? []).map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => onChangeGroup(g.id)}
            className={`inline-flex items-center h-8 rounded-full px-3 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              group === g.id
                ? 'bg-primary text-primary-foreground font-medium'
                : 'bg-muted/70 text-muted-foreground hover:text-foreground'
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>
    </div>
  );
}
