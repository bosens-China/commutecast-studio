import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FolderCog,
  KeyRound,
  Loader2,
  Save,
  XCircle,
} from 'lucide-react';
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
import type { EngineSettings, PublicConfig } from '../../types';

const WINDOW_MINUTE_OPTIONS = [30, 45, 60] as const;

interface BackendConfigCardProps {
  onSyncedFromServer?: (patch: Partial<EngineSettings>) => void;
  onOpenKeysView: () => void;
}

export function BackendConfigCard({ onSyncedFromServer, onOpenKeysView }: BackendConfigCardProps) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [outputDir, setOutputDir] = useState('');
  const [windowMinutes, setWindowMinutes] = useState<number>(45);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: PublicConfig) => {
        if (cancelled) return;
        setConfig(data);
        setOutputDir(data.outputDir || '');
        setWindowMinutes(data.defaultWindowMinutes || 45);
        onSyncedFromServer?.({
          asrMode: data.asrMode,
          asrLocalBaseUrl: data.asrLocalBaseUrl,
          asrLocalModel: data.asrLocalModel,
          ttsEngine: data.ttsEngine ?? (data.ttsMode === 'local' ? 'local' : 'mimo'),
          ttsMode: data.ttsMode,
          ttsLocalBaseUrl: data.ttsLocalBaseUrl,
          ttsLocalModel: data.ttsLocalModel,
          mimoModel: data.mimoModel ?? 'mimo-v2.5-tts',
          preferredHardware: data.preferredHardware,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '读取服务端配置失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [onSyncedFromServer]);

  const handleChangeWindowMinutes = async (nextMinutes: number) => {
    const prevMinutes = config?.defaultWindowMinutes ?? windowMinutes;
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
      setConfig(data);
      setWindowMinutes(data.defaultWindowMinutes);
      setMessage(`默认输入分窗时长已更新为 ${data.defaultWindowMinutes} 分钟。`);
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
      setConfig(data);
      setOutputDir(data.outputDir);
      setWindowMinutes(data.defaultWindowMinutes);
      setMessage('输出目录与分窗配置已写入本机 ~/.commutecast/config.json。');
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
          输出目录与密钥状态概览
        </CardTitle>
        <CardDescription className="text-xs">
          所有 API Key 已统一收口到「密钥与用量」页面管理（支持免费/付费双 Key 无缝接力）。
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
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

        <div className="space-y-1.5">
          <Label htmlFor="backend-output-dir" className="text-xs">
            播客成品默认输出目录
          </Label>
          <Input
            id="backend-output-dir"
            value={outputDir}
            onChange={(e) => setOutputDir(e.target.value)}
            placeholder="~/Music/CommuteCast"
            className="font-mono text-xs"
          />
        </div>

        <div className="rounded-lg bg-muted/45 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
          <span className="font-medium text-foreground">单章成片时长策略</span>
          <span className="text-muted-foreground">
            30–60 分钟深度播客 · AI 依内容密度自适应（后台分节精写，短素材按原长不注水）
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-medium text-foreground">默认输入分窗时长</div>
            <p className="text-xs text-muted-foreground">
              仅用于外部 AI 分窗导出长字幕的切片大小（不影响站内 30–60 分钟自适应成片）。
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

        <div className="rounded-lg bg-muted/45 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <KeyRound className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <span className="text-muted-foreground">
              Gemini 免费：
              <strong
                className={
                  config?.hasGeminiFreeKey || config?.hasGeminiApiKey
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-foreground'
                }
              >
                {config?.hasGeminiFreeKey || config?.hasGeminiApiKey ? '已配置' : '未配置'}
              </strong>
            </span>
            <span className="text-muted-foreground">
              Gemini 付费：
              <strong
                className={
                  config?.hasGeminiPaidKey
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-foreground'
                }
              >
                {config?.hasGeminiPaidKey ? '已配置' : '未配置'}
              </strong>
            </span>
            <span className="text-muted-foreground">
              小米 MiMo：
              <strong
                className={
                  config?.hasMimoApiKey
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-foreground'
                }
              >
                {config?.hasMimoApiKey ? '已配置' : '未配置'}
              </strong>
            </span>
          </div>
          <Button type="button" variant="outline" size="xs" onClick={onOpenKeysView}>
            前往「密钥与用量」管理 Key
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Button>
        </div>
      </CardContent>

      <CardFooter className="justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          {config
            ? `服务监听：${config.host}:${config.port} · 缓存保留 ${config.cacheRetentionDays} 天`
            : '加载中...'}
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
