import {
  Calendar,
  Languages,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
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
  pickingAi: boolean;
  onChangeGroup: (group: RadarGroupId | 'all') => void;
  onSelectRollingDays: (days: 30 | 7) => void;
  onSelectMonth: (month: string | null) => void;
  onChangeMinMinutes: (minMinutes: 0 | 10 | 20) => void;
  onRefresh: () => void;
  onTranslate: () => void;
  onAiPicks: () => void;
  onOpenManage: () => void;
}

export function RadarToolbar({
  payload,
  itemCount,
  group,
  days,
  month,
  minMinutes,
  refreshing,
  translating,
  pickingAi,
  onChangeGroup,
  onSelectRollingDays,
  onSelectMonth,
  onChangeMinMinutes,
  onRefresh,
  onTranslate,
  onAiPicks,
  onOpenManage,
}: RadarToolbarProps) {
  const months = payload?.availableMonths ?? [];
  const selectedMonthMeta = month ? months.find((m) => m.key === month) : null;

  return (
    <div className="space-y-2.5 sm:space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
        <div className="space-y-0.5 sm:space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight">精选雷达</h1>
            {payload && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                {itemCount} 期长视频
              </span>
            )}
            {payload?.lastRefreshedAt && (
              <span className="text-xs text-muted-foreground">
                更新于 {formatRadarRelativeTime(payload.lastRefreshedAt)}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground">
            面向前端/构建、多语言工程、AI 与理性经济的一手长视频清单，已持久化归档并过滤 Shorts；勾完直接入队生成中文播客。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {payload?.hasGeminiKey && itemCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pickingAi}
              onClick={onAiPicks}
              className="h-7 sm:h-8 px-2 sm:px-2.5 text-xs"
            >
              {pickingAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              AI 挑 3 期
            </Button>
          )}
          {payload?.hasGeminiKey && (payload.untranslatedCount ?? 0) > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={translating}
              onClick={onTranslate}
              className="h-7 sm:h-8 px-2 sm:px-2.5 text-xs"
            >
              {translating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              批量补译 ({payload.untranslatedCount})
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={onRefresh}
            className="h-7 sm:h-8 px-2 sm:px-2.5 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {refreshing ? '拉取中…' : '刷新'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenManage}
            className="h-7 sm:h-8 px-2 sm:px-2.5 text-xs"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            管理频道
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onChangeGroup('all')}
            className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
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
              className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                group === g.id
                  ? 'bg-primary text-primary-foreground font-medium'
                  : 'bg-muted/70 text-muted-foreground hover:text-foreground'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full text-xs">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            {([30, 7] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onSelectRollingDays(d)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  !month && days === d
                    ? 'bg-background text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                近 {d} 天
              </button>
            ))}
          </div>

          {months.length > 0 && (
            <Select
              value={month ?? '__rolling__'}
              onValueChange={(val) => onSelectMonth(!val || val === '__rolling__' ? null : val)}
            >
              <SelectTrigger
                size="sm"
                aria-label="按月期数切换"
                className={`h-7 text-xs px-2 ${
                  month ? 'border-primary/50 text-foreground font-medium' : 'text-muted-foreground'
                }`}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <SelectValue>
                  {selectedMonthMeta ? `${selectedMonthMeta.label}期` : '往期月份'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="__rolling__">按最近天数（近 {days} 天）</SelectItem>
                {months.map((m) => (
                  <SelectItem key={m.key} value={m.key}>
                    {m.label}期 · {m.count} 期
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            {([10, 20, 0] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMinMinutes(m)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  minMinutes === m
                    ? 'bg-background text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {m === 0 ? '不限时长' : `≥${m}分`}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
