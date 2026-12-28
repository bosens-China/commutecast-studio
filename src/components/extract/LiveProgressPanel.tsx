import { AlertTriangle, Loader2, Radio } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { DownloadProgressPayload, JobChunkPayload, JobProgressPayload } from '../../types';
import { formatFileSize, formatTimestamp } from '../../utils/podcastPipeline';

interface LiveProgressPanelProps {
  progress: JobProgressPayload | null;
  downloadProgress?: DownloadProgressPayload | null;
  chunks: JobChunkPayload[];
  active: boolean;
}

const STAGE_LABEL_MAP: Record<JobProgressPayload['stage'], string> = {
  extracting: '提取字幕与元信息',
  downloading: '下载音轨',
  splitting: '静音检测切分',
  transcribing: '流式语音转写',
  rewriting: 'AI 播客改写',
  synthesizing: '语音合成',
  retrying: '触发限流重试中',
};

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

export function LiveProgressPanel({
  progress,
  downloadProgress,
  chunks,
  active,
}: LiveProgressPanelProps) {
  if (!active && chunks.length === 0 && downloadProgress?.status !== 'stalled') return null;

  const isStalled = downloadProgress?.status === 'stalled';
  const showDownloadStats =
    downloadProgress &&
    (progress?.stage === 'downloading' ||
      downloadProgress.status === 'running' ||
      downloadProgress.status === 'stalled');

  const pct = Math.max(
    0,
    Math.min(
      100,
      Math.round(showDownloadStats ? downloadProgress.percent : (progress?.progressPct ?? 0))
    )
  );
  const stageText = isStalled
    ? '下载停滞（连续 30 秒无进度）'
    : progress
      ? STAGE_LABEL_MAP[progress.stage] || progress.stage
      : '准备任务';

  return (
    <Card>
      <CardHeader className="pb-3 border-b">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isStalled ? (
              <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            ) : active ? (
              <Loader2 className="h-4 w-4 animate-spin text-foreground" aria-hidden="true" />
            ) : (
              <Radio className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            )}
            <CardTitle className="text-sm">实时处理进度 · {stageText}</CardTitle>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">{pct}%</span>
        </div>
        <CardDescription className="text-xs">
          {showDownloadStats ? (
            <span className="font-mono tabular-nums">
              {formatFileSize(downloadProgress.downloadedBytes)}
              {downloadProgress.totalBytes && downloadProgress.totalBytes > 0
                ? ` / ${formatFileSize(downloadProgress.totalBytes)}`
                : ''}
              {' · '}
              {formatSpeed(downloadProgress.speedBytesPerSec)}
              {isStalled ? ' · 已自动中断，再次提交将断点续传' : ' · 有网速永不超时'}
            </span>
          ) : (
            <>
              {progress?.message || (active ? '正在连接本机任务流...' : '已完成流式转写')}
              {progress?.currentChunk && progress?.totalChunks
                ? `（分片 ${progress.currentChunk} / ${progress.totalChunks}）`
                : ''}
              {progress?.retryInMs ? ` · 将在 ${Math.ceil(progress.retryInMs / 1000)}s 后重试` : ''}
            </>
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        <Progress value={pct} />

        {chunks.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              实时转写流（已收到 {chunks.length} 片）
            </div>
            <div className="max-h-48 overflow-y-auto rounded-md bg-muted/40 p-3 space-y-2.5 text-xs leading-relaxed">
              {chunks.map((chunk) => (
                <div key={chunk.chunkIndex} className="space-y-1">
                  <div className="font-mono tabular-nums text-[11px] text-muted-foreground">
                    分片 {String(chunk.chunkIndex + 1).padStart(2, '0')} / {chunk.totalChunks} ·{' '}
                    {formatTimestamp(chunk.startSec)} - {formatTimestamp(chunk.endSec)}（
                    {chunk.charCount.toLocaleString()} 字）
                  </div>
                  <p className="text-foreground/90 whitespace-pre-wrap">{chunk.text}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
