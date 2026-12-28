import { useEffect, useMemo, useState } from 'react';
import { FileText, FolderOpen, Headphones, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { PodcastEpisode } from '../types';
import { formatFileSize, formatTimestamp } from '../utils/podcastPipeline';
import { CommutePlayer } from './CommutePlayer';

interface LibraryViewProps {
  episodes: PodcastEpisode[];
  onDeleteEpisode: (id: string) => Promise<void>;
  onGoCreateNew: () => void;
}

export function LibraryView({ episodes, onDeleteEpisode, onGoCreateNew }: LibraryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(episodes[0]?.id ?? null);
  const [showScript, setShowScript] = useState(false);
  const [outputDir, setOutputDir] = useState<string>('~/Music/CommuteCast');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { outputDir?: string } | null) => {
        if (!cancelled && data?.outputDir) setOutputDir(data.outputDir);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        ep.sourceAuthor.toLowerCase().includes(q) ||
        ep.speakers.some((s) => s.toLowerCase().includes(q))
    );
  }, [episodes, search]);

  const activeEpisode = useMemo(() => {
    if (filtered.length === 0) return null;
    return filtered.find((e) => e.id === selectedId) ?? filtered[0];
  }, [filtered, selectedId]);

  const formatDate = (ts: number) =>
    new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));

  const handleReveal = (id: string) => {
    void fetch(`/api/episodes/${encodeURIComponent(id)}/reveal`, { method: 'POST' }).catch(
      () => {}
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">车载音频库</h1>
          <p className="text-sm text-muted-foreground">
            成品 MP3 持久化保存至系统目录{' '}
            <code className="text-foreground font-mono text-xs">{outputDir}</code>，支持拖动进度条与断点续播。
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="搜索已保存播客"
            placeholder="搜索标题、频道或角色..."
            className="pl-8"
          />
        </div>
      </div>

      {episodes.length === 0 ? (
        <Card className="py-12 text-center">
          <CardContent className="space-y-4">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Headphones className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-medium">音频库里还没有播客</h2>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                在工作流或批量队列中合成第一期通勤播客后，会自动写入 {outputDir} 并显示在这里。
              </p>
            </div>
            <Button type="button" onClick={onGoCreateNew}>
              前往制作第一期播客
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {activeEpisode && (
            <div className="space-y-2.5">
              <CommutePlayer episode={activeEpisode} />
              {activeEpisode.segments.length > 0 && (
                <>
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowScript((v) => !v)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      {showScript ? '收起完整台词' : '查看完整台词'}
                    </Button>
                  </div>
                  {showScript && (
                    <Card>
                      <CardContent className="pt-4 space-y-2 max-h-72 overflow-y-auto">
                        {activeEpisode.segments.map((seg) => (
                          <p key={seg.id} className="text-sm leading-relaxed text-foreground/90">
                            <span className="font-medium text-foreground mr-1.5">
                              〔{seg.speaker}〕
                            </span>
                            {seg.text}
                          </p>
                        ))}
                      </CardContent>
                    </Card>
                  )}
                </>
              )}
            </div>
          )}

          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">播客单集</TableHead>
                  <TableHead>角色与引擎</TableHead>
                  <TableHead className="text-right">时长</TableHead>
                  <TableHead className="text-right">体积</TableHead>
                  <TableHead className="text-right">生成时间</TableHead>
                  <TableHead className="text-right pr-4">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((ep) => {
                  const selected = activeEpisode?.id === ep.id;
                  return (
                    <TableRow key={ep.id} data-state={selected ? 'selected' : undefined}>
                      <TableCell className="pl-4 whitespace-normal">
                        <button
                          type="button"
                          onClick={() => setSelectedId(ep.id)}
                          className="text-left font-medium text-foreground hover:underline underline-offset-4"
                        >
                          {ep.title}
                        </button>
                        <div className="text-xs text-muted-foreground mt-0.5">{ep.sourceAuthor}</div>
                      </TableCell>
                      <TableCell className="text-xs whitespace-normal">
                        <div>{ep.speakers.join('、')}</div>
                        <div className="text-muted-foreground mt-0.5">{ep.engineLabel}</div>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatTimestamp(ep.durationSec)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {formatFileSize(ep.byteSize)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                        {formatDate(ep.createdAt)}
                      </TableCell>
                      <TableCell className="text-right pr-4 whitespace-nowrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleReveal(ep.id)}
                          aria-label={`在文件夹中显示「${ep.title}」`}
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => void onDeleteEpisode(ep.id)}
                          aria-label={`删除播客「${ep.title}」`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </div>
      )}
    </div>
  );
}
