import { useState } from 'react';
import { CheckCircle2, FolderCog, Loader2, Save, XCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { PublicConfig } from '../../types';

const WINDOW_MINUTE_OPTIONS = [30, 45, 60] as const;

interface BackendConfigCardProps {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
}

export function BackendConfigCard({ config, onConfigUpdated }: BackendConfigCardProps) {
  const serverDir = config?.outputDir || '';
  const serverWindow = config?.defaultWindowMinutes || 45;
  const [outputDir, setOutputDir] = useState(serverDir);
  const [windowMinutes, setWindowMinutes] = useState<number>(serverWindow);
  const [syncedStamp, setSyncedStamp] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stamp = `${serverDir}|${serverWindow}`;
  if (config && stamp !== syncedStamp) {
    setSyncedStamp(stamp);
    setOutputDir(serverDir);
    setWindowMinutes(serverWindow);
  }

  const handleChangeWindowMinutes = async (nextMinutes: number) => {
    const prevMinutes = serverWindow;
    setWindowMinutes(nextMinutes);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultWindowMinutes: nextMinutes }),
      });
      const data = (await res.json().catch(() => ({}))) as PublicConfig & { error?: string };
      if (!res.ok) {
        setWindowMinutes(prevMinutes);
        setError(data.error || '保存默认输入分窗时长失败');
        return;
      }
      onConfigUpdated(data);
      setMessage(`默认外部 AI 分窗时长已更新为 ${data.defaultWindowMinutes} 分钟。`);
    } catch (err) {
      setWindowMinutes(prevMinutes);
      setError(err instanceof Error ? err.message : '保存请求失败');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const trimmedDir = outputDir.trim();
      const payload: Record<string, unknown> = { defaultWindowMinutes: windowMinutes };
      if (trimmedDir) payload.outputDir = trimmedDir;
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as PublicConfig & { error?: string };
      if (!res.ok) {
        setError(data.error || '保存配置失败');
        return;
      }
      onConfigUpdated(data);
      setMessage('输出目录与分窗配置已保存。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存请求失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-sm flex items-center gap-1.5">
          <FolderCog className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          成品输出目录与分窗
        </CardTitle>
        <CardDescription className="text-xs">
          可将输出目录直接设为本地网盘同步文件夹（如 iCloud / 阿里云盘），成品 MP3
          自带封面与标签，手机随时收听。
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 flex flex-col gap-4">
        {error && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <AlertDescription className="text-xs">{message}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="backend-output-dir" className="text-xs">
            播客成品默认输出目录
          </Label>
          <Input
            id="backend-output-dir"
            value={outputDir}
            onChange={(e) => setOutputDir(e.target.value)}
            placeholder="留空则使用系统默认音乐目录"
            className="font-mono text-xs"
          />
        </div>

        <div className="rounded-lg bg-muted/45 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
          <span className="font-medium text-foreground">单章成片时长策略</span>
          <span className="text-muted-foreground">
            短片按原长不注水 · 超长视频自动拆为 30–45 分钟系列章节
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="text-xs font-medium text-foreground">外部 AI 导出分窗时长</div>
            <p className="text-xs text-muted-foreground">
              仅用于复制给外部网页 AI 时的长字幕切片大小。
            </p>
          </div>
          <Tabs
            value={String(
              WINDOW_MINUTE_OPTIONS.includes(windowMinutes as 30 | 45 | 60) ? windowMinutes : 45
            )}
            onValueChange={(v) => void handleChangeWindowMinutes(Number(v))}
          >
            <TabsList className="h-8 grid grid-cols-3">
              {WINDOW_MINUTE_OPTIONS.map((mins) => (
                <TabsTrigger
                  key={mins}
                  value={String(mins)}
                  className="text-xs tabular-nums px-2.5"
                >
                  {mins} 分钟
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </CardContent>

      <CardFooter className="justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          {config ? `临时任务缓存自动保留 ${config.cacheRetentionDays} 天` : '加载中...'}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => void handleSave()}
          disabled={saving}
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          保存输出目录
        </Button>
      </CardFooter>
    </Card>
  );
}
