import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Cpu, Loader2, Play, Square } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  LocalRuntimeStatusResponse,
  LocalServiceRuntime,
  ModelMirror,
  RuntimeLogEntry,
} from '../../types';
import { sharedWsClient } from '../../utils/wsClient';

const MIRROR_CYCLE: ModelMirror[] = ['modelscope', 'hf-mirror', 'official'];

function formatMirrorLabel(mirror: ModelMirror): string {
  if (mirror === 'modelscope') return 'ModelScope 国内';
  if (mirror === 'hf-mirror') return '国内 hf-mirror';
  return 'HF 官方';
}

interface LocalRuntimeCardProps {
  mirror: ModelMirror;
  onChangeMirror: (mirror: ModelMirror) => void;
}

export function LocalRuntimeCard({ mirror, onChangeMirror }: LocalRuntimeCardProps) {
  const [runtime, setRuntime] = useState<LocalRuntimeStatusResponse | null>(null);
  const [logs, setLogs] = useState<RuntimeLogEntry[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [busyRole, setBusyRole] = useState<'asr' | 'tts' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyRuntime = useCallback((data: LocalRuntimeStatusResponse) => {
    setRuntime(data);
    const merged = [...(data.tts.recentLogs ?? []), ...(data.asr.recentLogs ?? [])].sort(
      (a, b) => a.timestamp - b.timestamp
    );
    if (merged.length > 0) setLogs(merged.slice(-200));
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/local/runtime/status');
      if (!res.ok) return;
      const data = (await res.json()) as LocalRuntimeStatusResponse;
      applyRuntime(data);
    } catch {
      // ignore
    }
  }, [applyRuntime]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStatus]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'runtime:status') {
        const data = msg.payload as unknown as LocalRuntimeStatusResponse;
        if (data?.asr && data?.tts) {
          applyRuntime(data);
        }
      } else if (msg.type === 'runtime:log') {
        const entry = msg.payload as unknown as RuntimeLogEntry;
        setLogs((prev) => [...prev.slice(-199), entry]);
      }
    });
  }, [applyRuntime]);

  const handleAction = async (role: 'asr' | 'tts', action: 'start' | 'stop') => {
    setBusyRole(role);
    setError(null);
    try {
      const res = await fetch(`/api/local/runtime/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'start' ? { role, mirror } : { role }),
      });
      const data = (await res.json().catch(() => ({}))) as LocalRuntimeStatusResponse & {
        error?: string;
      };
      if (!res.ok) {
        setError(
          data.error || `${action === 'start' ? '启动' : '停止'} ${role.toUpperCase()} 失败`
        );
        return;
      }
      if (data.asr && data.tts) applyRuntime(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作请求失败');
    } finally {
      setBusyRole(null);
    }
  };

  const isMlx = runtime?.backend === 'mlx-audio';
  const ttsInstalled = runtime ? (runtime.ttsInstalled ?? runtime.installed) : false;
  const asrInstalled = runtime ? (runtime.asrInstalled ?? (isMlx && runtime.installed)) : false;

  const services: LocalServiceRuntime[] = runtime
    ? [runtime.tts, runtime.asr]
    : [
        {
          role: 'tts',
          port: 8001,
          baseUrl: 'http://127.0.0.1:8001',
          status: 'stopped',
          managedByApp: false,
          recentLogs: [],
        },
        {
          role: 'asr',
          port: 8000,
          baseUrl: 'http://127.0.0.1:8000',
          status: 'stopped',
          managedByApp: false,
          recentLogs: [],
        },
      ];

  const cycleMirror = () => {
    onChangeMirror(MIRROR_CYCLE[(MIRROR_CYCLE.indexOf(mirror) + 1) % MIRROR_CYCLE.length]);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-0.5 min-w-0 flex-1">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Cpu className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            本机语音服务受控启停
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {isMlx
              ? '受控启停本机 mlx-audio（mlx_audio.server · 127.0.0.1），主服务退出时自动回收托管子进程。'
              : '受控启停本机 Qwen3-TTS 1.7B-Base 本地克隆服务，主服务退出时自动回收托管子进程。'}
          </CardDescription>
        </div>

        <button
          type="button"
          onClick={cycleMirror}
          className="text-xs rounded-md border border-border px-2.5 py-1 text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          下载源：{formatMirrorLabel(mirror)}
        </button>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {runtime && !ttsInstalled && (
          <Alert>
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <AlertDescription className="text-xs">
              {isMlx
                ? '尚未检测到 mlx_audio.server，请先在上方「启动前环境体检」中点击「一键安装」。'
                : '尚未检测到 ~/.commutecast/local-tts 本地克隆环境，请先在上方「启动前环境体检」点击「一键安装」完成部署。'}
            </AlertDescription>
          </Alert>
        )}

        {runtime?.bothRunningWarning && (
          <Alert>
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <AlertDescription className="text-xs">
              提示：ASR（8000）与 TTS（8001）当前同时运行。16GB 统一内存 / 12GB
              显存设备建议串行使用，避免同时驻留占用过多内存。
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {services.map((svc) => {
            const isRunning = svc.status === 'running' || svc.status === 'starting';
            const roleInstalled = svc.role === 'tts' ? ttsInstalled : asrInstalled;
            const roleLabel =
              svc.role === 'tts'
                ? isMlx
                  ? '本地 TTS（mlx-audio）'
                  : 'Qwen3-TTS 本地克隆服务'
                : isMlx
                  ? '本地 ASR（mlx-audio）'
                  : '本地 ASR（外部服务）';
            return (
              <div
                key={svc.role}
                className="rounded-lg border border-border p-3.5 flex items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <span className="truncate">{roleLabel}</span>
                    <span className="font-mono text-muted-foreground shrink-0">:{svc.port}</span>
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        svc.status === 'running'
                          ? 'bg-emerald-500'
                          : svc.status === 'starting'
                            ? 'bg-amber-500'
                            : svc.status === 'error'
                              ? 'bg-rose-500'
                              : 'bg-zinc-400'
                      }`}
                    />
                    <span className="truncate">
                      {svc.status === 'running'
                        ? svc.managedByApp
                          ? '运行中（由本程序托管）'
                          : '运行中（外部进程）'
                        : svc.status === 'starting'
                          ? '启动并加载模型中...'
                          : svc.status === 'error'
                            ? svc.lastError || '启动异常'
                            : !roleInstalled && svc.role === 'asr' && !isMlx
                              ? '可使用云端 Gemini 或外部 8000 服务'
                              : '未启动'}
                    </span>
                  </div>
                </div>

                {isRunning ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={busyRole === svc.role || !svc.managedByApp}
                    onClick={() => void handleAction(svc.role, 'stop')}
                  >
                    {busyRole === svc.role ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Square className="h-3 w-3" />
                    )}
                    停止
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    disabled={busyRole === svc.role || (runtime !== null && !roleInstalled)}
                    onClick={() => void handleAction(svc.role, 'start')}
                  >
                    {busyRole === svc.role ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    一键启动
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {showLogs ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            {showLogs ? '收起运行日志' : `查看实时运行日志（${logs.length} 行）`}
          </button>

          {showLogs && (
            <div className="rounded-md bg-zinc-950 text-zinc-200 font-mono text-xs leading-relaxed p-3 max-h-44 overflow-y-auto space-y-0.5">
              {logs.length === 0 ? (
                <div className="text-zinc-500">暂无日志输出。</div>
              ) : (
                logs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp}-${idx}`}
                    className={
                      entry.stream === 'stderr'
                        ? 'text-amber-200 whitespace-pre-wrap break-words'
                        : entry.stream === 'system'
                          ? 'text-sky-300 whitespace-pre-wrap break-words'
                          : 'whitespace-pre-wrap break-words'
                    }
                  >
                    [{entry.role}:{entry.role === 'tts' ? 8001 : 8000}] {entry.line}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
