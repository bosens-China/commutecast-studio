import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  DownloadProgressPayload,
  HardwareProfile,
  ModelMirror,
  RecommendedModel,
} from '../../types';
import { formatFileSize } from '../../utils/podcastPipeline';
import { sharedWsClient } from '../../utils/wsClient';

interface ModelDownloadCardProps {
  hardware: HardwareProfile;
  mirror: ModelMirror;
  onChangeMirror: (mirror: ModelMirror) => void;
  activeTtsModel: string;
  activeAsrModel: string;
  onSelectModel: (role: 'tts' | 'asr', modelId: string) => void;
}

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

export function ModelDownloadCard({
  hardware,
  mirror,
  onChangeMirror,
  activeTtsModel,
  activeAsrModel,
  onSelectModel,
}: ModelDownloadCardProps) {
  const [models, setModels] = useState<RecommendedModel[]>([]);
  const [downloadState, setDownloadState] = useState<DownloadProgressPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/models/recommended');
      if (!res.ok) return;
      const data = (await res.json()) as { models?: RecommendedModel[] };
      setModels(Array.isArray(data.models) ? data.models : []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadModels();
      void fetch('/api/models/download/status')
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { activeTask?: DownloadProgressPayload | null };
          if (data.activeTask) setDownloadState(data.activeTask);
        })
        .catch(() => {});
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadModels]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'download:progress') {
        const p = msg.payload as unknown as DownloadProgressPayload;
        if (p.kind !== 'model') return;
        setDownloadState((prev) => ({
          ...p,
          status: prev?.status === 'running' || !p.status ? 'running' : p.status,
        }));
      } else if (msg.type === 'download:status') {
        const p = msg.payload as unknown as DownloadProgressPayload;
        if (p.kind !== 'model') return;
        setDownloadState(p);
        if (p.status === 'completed') {
          void loadModels();
        }
      }
    });
  }, [loadModels]);

  const startDownload = async (modelId: string, fresh = false) => {
    setError(null);
    try {
      const res = await fetch('/api/models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId, mirror, fresh }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        task?: DownloadProgressPayload;
      };
      if (!res.ok) {
        setError(data.error || '启动模型下载失败');
        return;
      }
      if (data.task) {
        setDownloadState(data.task);
      } else {
        setDownloadState({
          kind: 'model',
          targetId: modelId,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          speedBytesPerSec: 0,
          status: 'running',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败');
    }
  };

  const cancelDownload = async () => {
    try {
      await fetch('/api/models/download/cancel', { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const visibleModels = models.filter((m) => m.hardware === hardware);
  const isRunning = downloadState?.status === 'running';
  const isStalledOrFailed =
    downloadState?.status === 'stalled' || downloadState?.status === 'failed';
  const activeModelId = downloadState?.targetId || '';

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-0.5">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Download className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            推荐本地模型与预下载管理
          </CardTitle>
          <CardDescription className="text-xs">
            支持 ModelScope 国内高速下载（推荐 Qwen3-TTS 1.7B-Base 高保真克隆），连续 30
            秒无进度自动判停滞并支持断点续传。
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={mirror} onValueChange={(v) => onChangeMirror(v as ModelMirror)}>
            <TabsList className="h-8 grid grid-cols-3">
              <TabsTrigger value="modelscope" className="text-xs px-2">
                ModelScope
              </TabsTrigger>
              <TabsTrigger value="hf-mirror" className="text-xs px-2">
                hf-mirror
              </TabsTrigger>
              <TabsTrigger value="official" className="text-xs px-2">
                HF 官方
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            onClick={() => void loadModels()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {downloadState && (
          <div className="rounded-lg border border-border bg-muted/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground shrink-0" />
                ) : downloadState.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                )}
                <span className="font-mono truncate">{activeModelId}</span>
                {downloadState.currentFile && (
                  <span className="text-muted-foreground truncate">
                    · {downloadState.currentFile}
                  </span>
                )}
              </div>
              <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                {Math.round(downloadState.percent)}% ·{' '}
                {formatFileSize(downloadState.downloadedBytes)}
                {downloadState.totalBytes && downloadState.totalBytes > 0
                  ? ` / ${formatFileSize(downloadState.totalBytes)}`
                  : ''}
                {isRunning ? ` · ${formatSpeed(downloadState.speedBytesPerSec)}` : ''}
              </span>
            </div>

            <Progress value={Math.max(0, Math.min(100, downloadState.percent))} />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span
                className={
                  isStalledOrFailed ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'
                }
              >
                {downloadState.status === 'stalled'
                  ? downloadState.stallReason ||
                    '连续 30 秒无字节增长已自动中断，可断点续传或清空重下。'
                  : downloadState.status === 'failed'
                    ? downloadState.error || '下载失败，请重试或切换镜像源。'
                    : downloadState.status === 'completed'
                      ? '模型已完整缓存到本地模型目录，可直接启用。'
                      : downloadState.status === 'cancelled'
                        ? '已取消下载，已下载部分仍保留以便续传。'
                        : '正在下载… 有网速永不超时，连续 30 秒无进度自动判停滞。'}
              </span>

              <div className="flex items-center gap-1.5">
                {isRunning && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    onClick={() => void cancelDownload()}
                  >
                    <Square className="h-3 w-3" />
                    取消下载
                  </Button>
                )}
                {isStalledOrFailed && activeModelId && (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => void startDownload(activeModelId, false)}
                    >
                      <RotateCcw className="h-3 w-3" />
                      从当前进度继续（断点续传）
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void startDownload(activeModelId, true)}
                    >
                      <Trash2 className="h-3 w-3" />
                      清空重下
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-lg border border-border divide-y divide-border">
          {visibleModels.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {loading ? '正在加载推荐模型列表...' : '当前硬件档位暂无推荐模型条目。'}
            </div>
          ) : (
            visibleModels.map((m) => {
              const isSelected = (m.role === 'tts' ? activeTtsModel : activeAsrModel) === m.id;
              return (
                <div
                  key={m.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-foreground">{m.label}</span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-mono uppercase text-muted-foreground">
                        {m.role}
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {m.sizeLabel}
                      </span>
                      {m.cached && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-500/10 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" />
                          已缓存{m.cachedBytes > 0 ? ` (${formatFileSize(m.cachedBytes)})` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{m.note}</p>
                    <p className="text-xs font-mono text-muted-foreground/80 truncate">{m.id}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant={isSelected ? 'secondary' : 'outline'}
                      size="xs"
                      disabled={isSelected}
                      onClick={() => onSelectModel(m.role, m.id)}
                    >
                      {isSelected ? '当前使用中' : '设为当前模型'}
                    </Button>
                    {!m.cached && (
                      <Button
                        type="button"
                        size="xs"
                        disabled={isRunning}
                        onClick={() => void startDownload(m.id, false)}
                      >
                        <Download className="h-3 w-3" />
                        预下载
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </CardContent>
    </Card>
  );
}
