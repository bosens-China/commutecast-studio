import { useState } from 'react';
import { Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { RadarGroupId, RadarGroupMeta, RadarSource } from '../../types';

interface RadarSourcesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: RadarGroupMeta[];
  sources: RadarSource[];
  onSourcesChanged: () => Promise<void>;
}

export function RadarSourcesDialog({
  open,
  onOpenChange,
  groups,
  sources,
  onSourcesChanged,
}: RadarSourcesDialogProps) {
  const [input, setInput] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<RadarGroupId>('custom');
  const [filterGroup, setFilterGroup] = useState<RadarGroupId | 'all'>('all');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const visibleSources =
    filterGroup === 'all' ? sources : sources.filter((s) => s.group === filterGroup);
  const enabledCount = sources.filter((s) => s.enabled).length;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/radar/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: trimmed, group: selectedGroup }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        source?: RadarSource;
        added?: boolean;
      };
      if (!res.ok) {
        throw new Error(body.error || '添加失败，请确认链接或 @handle 有效');
      }
      setInput('');
      setNotice(
        body.added
          ? `已添加「${body.source?.name}」，点刷新即可拉取最新长视频。`
          : `「${body.source?.name}」已在订阅列表中并保持开启。`
      );
      await onSourcesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加订阅源失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (source: RadarSource, enabled: boolean) => {
    setBusyId(source.id);
    setError(null);
    try {
      const res = await fetch(`/api/radar/sources/${encodeURIComponent(source.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error('更新频道开关失败');
      await onSourcesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (source: RadarSource) => {
    setBusyId(source.id);
    setError(null);
    try {
      const res = await fetch(`/api/radar/sources/${encodeURIComponent(source.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('删除订阅源失败');
      await onSourcesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleReset = async () => {
    setBusyId('reset');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/radar/sources/reset', { method: 'POST' });
      if (!res.ok) throw new Error('恢复默认精选包失败');
      setNotice('已恢复内置精选频道包，你的自定义频道已保留。');
      await onSourcesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复失败');
    } finally {
      setBusyId(null);
    }
  };

  const groupLabelMap = new Map(groups.map((g) => [g.id, g.label]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>管理精选频道与播单</DialogTitle>
          <DialogDescription>
            已启用 {enabledCount} / {sources.length} 个公开 RSS 订阅源。支持添加任意 YouTube 频道
            `@handle`、`/channel/UC...` 或「稍后听」播单链接（免登录、免 API Key）。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleAdd(e)} className="space-y-2.5 pt-1">
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="粘贴 @handle、频道 URL 或 ?list=... 播单链接"
              aria-label="新增 YouTube 频道或播单"
              className="min-w-0 flex-1"
            />
            <Button type="submit" disabled={submitting || !input.trim()} className="shrink-0">
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              添加订阅
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">归入分组：</span>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedGroup(g.id)}
                className={`rounded-full px-2.5 py-0.5 border transition-colors ${
                  selectedGroup === g.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {notice && <p className="text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>}
        </form>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/70">
          <button
            type="button"
            onClick={() => setFilterGroup('all')}
            className={`rounded-md px-2 py-1 text-xs transition-colors ${
              filterGroup === 'all'
                ? 'bg-muted text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            全部 ({sources.length})
          </button>
          {groups.map((g) => {
            const count = sources.filter((s) => s.group === g.id).length;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setFilterGroup(g.id)}
                className={`rounded-md px-2 py-1 text-xs transition-colors ${
                  filterGroup === g.id
                    ? 'bg-muted text-foreground font-medium'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {g.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border/70 border rounded-lg">
          {visibleSources.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">该分组下暂无订阅源</p>
          ) : (
            visibleSources.map((source) => (
              <div
                key={source.id}
                className="px-3 py-2.5 flex items-center justify-between gap-3 min-w-0"
              >
                <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                  <Checkbox
                    checked={source.enabled}
                    disabled={busyId === source.id}
                    onCheckedChange={(checked) => void handleToggle(source, Boolean(checked))}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-medium text-foreground truncate">
                        {source.name}
                      </span>
                      <Badge variant="secondary" className="min-w-0 shrink text-xs">
                        <span className="truncate">
                          {groupLabelMap.get(source.group) || source.group}
                        </span>
                      </Badge>
                      {source.kind === 'playlist' && (
                        <Badge variant="outline" className="min-w-0 shrink text-xs">
                          播单
                        </Badge>
                      )}
                    </div>
                    {source.description && (
                      <p className="text-xs text-muted-foreground line-clamp-1">
                        {source.description}
                      </p>
                    )}
                  </div>
                </label>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busyId === source.id}
                  onClick={() => void handleRemove(source)}
                  aria-label={`移除 ${source.name}`}
                  className="text-muted-foreground hover:text-destructive shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            ))
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busyId === 'reset'}
            onClick={() => void handleReset()}
            className="text-xs text-muted-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            恢复默认精选包
          </Button>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
