import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  DoctorCheckItem,
  DoctorReport,
  InstallLogEntry,
  InstallMirror,
  InstallPlan,
  InstallTarget,
  InstallTaskSnapshot,
} from '../../types';
import { formatFileSize } from '../../utils/podcastPipeline';
import { sharedWsClient } from '../../utils/wsClient';
import { InstallConsolePanel } from './InstallConsolePanel';

interface DoctorCardProps {
  asrBaseUrl: string;
  ttsBaseUrl: string;
  isCloudOnly?: boolean;
}

function getPlatformInstallCommand(item: DoctorCheckItem, platform: string): string | undefined {
  if (!item.installCommands) return undefined;
  const lower = platform.toLowerCase();
  if (lower.includes('darwin') || lower.includes('mac')) return item.installCommands.macos;
  if (lower.includes('win')) return item.installCommands.windows;
  return item.installCommands.linux || item.installCommands.macos;
}

function formatPlatformName(platform: string): string {
  const lower = platform.toLowerCase();
  if (lower.includes('darwin') || lower.includes('mac')) return 'macOS';
  if (lower.includes('win')) return 'Windows';
  if (lower.includes('linux')) return 'Linux';
  return platform;
}

function StatusBadge({ status }: { status: DoctorCheckItem['status'] }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        正常
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        提醒
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      {status === 'missing' ? '缺失' : '异常'}
    </span>
  );
}

export function DoctorCard({ asrBaseUrl, ttsBaseUrl, isCloudOnly = false }: DoctorCardProps) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);

  // Transparent one-click installer state
  const [selectedTarget, setSelectedTarget] = useState<InstallTarget | null>(null);
  const [mirror, setMirror] = useState<InstallMirror>('official');
  const [pendingPlan, setPendingPlan] = useState<InstallPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [startingInstall, setStartingInstall] = useState(false);
  const [cancellingInstall, setCancellingInstall] = useState(false);
  const [activeTask, setActiveTask] = useState<InstallTaskSnapshot | null>(null);
  const [installLogs, setInstallLogs] = useState<InstallLogEntry[]>([]);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (asrBaseUrl.trim()) params.set('asrBaseUrl', asrBaseUrl.trim());
      if (ttsBaseUrl.trim()) params.set('ttsBaseUrl', ttsBaseUrl.trim());
      const res = await fetch(`/api/doctor?${params.toString()}`);
      const data = (await res.json()) as DoctorReport & { error?: string };
      if (!res.ok) {
        setError(data.error || '环境体检接口返回异常');
        return;
      }
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法连接本机体检接口');
    } finally {
      setLoading(false);
    }
  }, [asrBaseUrl, ttsBaseUrl]);

  const loadPlan = useCallback(async (target: InstallTarget, targetMirror: InstallMirror) => {
    setPlanLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ target, mirror: targetMirror });
      const res = await fetch(`/api/doctor/install/plan?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as InstallPlan & { error?: string };
      if (!res.ok) {
        setError(data.error || '获取安装计划失败');
        setPendingPlan(null);
        return;
      }
      setPendingPlan(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '获取安装计划请求失败');
      setPendingPlan(null);
    } finally {
      setPlanLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (asrBaseUrl.trim()) params.set('asrBaseUrl', asrBaseUrl.trim());
    if (ttsBaseUrl.trim()) params.set('ttsBaseUrl', ttsBaseUrl.trim());

    fetch(`/api/doctor?${params.toString()}`)
      .then(async (res) => {
        const data = (await res.json()) as DoctorReport & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || '环境体检接口返回异常');
          return;
        }
        setReport(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '无法连接本机体检接口');
      });

    fetch('/api/doctor/install/status')
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          activeTask?: InstallTaskSnapshot | null;
          recentLogs?: InstallLogEntry[];
        };
        if (cancelled) return;
        if (data.activeTask) setActiveTask(data.activeTask);
        if (Array.isArray(data.recentLogs) && data.recentLogs.length > 0) {
          setInstallLogs(data.recentLogs);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [asrBaseUrl, ttsBaseUrl]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'doctor:status') {
        setReport(msg.payload as unknown as DoctorReport);
      } else if (msg.type === 'install:log') {
        const entry = msg.payload as unknown as InstallLogEntry;
        setInstallLogs((prev) => [...prev.slice(-399), entry]);
      } else if (msg.type === 'install:status') {
        const snap = msg.payload as unknown as InstallTaskSnapshot;
        setActiveTask(snap);
        if (snap.doctorReport) {
          setReport(snap.doctorReport);
        } else if (snap.status === 'completed') {
          void runCheck();
        }
        if (snap.status !== 'running') {
          setCancellingInstall(false);
        }
      }
    });
  }, [runCheck]);

  const handleOpenInstallPlan = (target: InstallTarget) => {
    setSelectedTarget(target);
    void loadPlan(target, mirror);
  };

  const handleChangeMirror = (next: InstallMirror) => {
    setMirror(next);
    if (selectedTarget) void loadPlan(selectedTarget, next);
  };

  const handleConfirmInstall = async () => {
    if (!pendingPlan) return;
    setStartingInstall(true);
    setError(null);
    setInstallLogs([]);
    try {
      const res = await fetch('/api/doctor/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: pendingPlan.target, mirror: pendingPlan.mirror }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        task?: InstallTaskSnapshot;
        taskId?: string;
      };
      if (!res.ok) {
        setError(data.error || '启动安装任务失败');
        return;
      }
      setPendingPlan(null);
      setActiveTask(
        data.task ?? {
          taskId: data.taskId || `install-${Date.now()}`,
          target: pendingPlan.target,
          mirror: pendingPlan.mirror,
          commandDisplay: pendingPlan.commandDisplay,
          status: 'running',
          startedAt: Date.now(),
          elapsedMs: 0,
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '安装请求发送失败');
    } finally {
      setStartingInstall(false);
    }
  };

  const handleCancelInstall = async () => {
    setCancellingInstall(true);
    try {
      await fetch('/api/doctor/install/cancel', { method: 'POST' });
    } catch {
      setCancellingInstall(false);
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    setCacheNotice(null);
    try {
      const res = await fetch('/api/cache/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ olderThanDays: 7 }),
      });
      const data = (await res.json()) as {
        removedJobs?: number;
        removedFiles?: number;
        freedBytes?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || '清理缓存失败');
        return;
      }
      setCacheNotice(
        `已清理 7 天前缓存：移除 ${data.removedJobs ?? 0} 个任务 / ${data.removedFiles ?? 0} 个文件，释放 ${formatFileSize(data.freedBytes ?? 0)}。`
      );
      void runCheck();
    } catch (err) {
      setError(err instanceof Error ? err.message : '清理缓存请求失败');
    } finally {
      setClearing(false);
    }
  };

  const handleCopyInstall = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const isInstalling = activeTask?.status === 'running';
  const ignoredInCloudMode = new Set(['local-asr', 'local-tts', 'mlx-audio']);
  const hasIssues = Boolean(
    report?.checks.some(
      (c) =>
        !(isCloudOnly && ignoredInCloudMode.has(c.id)) &&
        (c.status === 'missing' || c.status === 'error' || c.status === 'warn')
    )
  );
  const showDetails =
    manualExpanded !== null
      ? manualExpanded
      : hasIssues || isInstalling || Boolean(pendingPlan) || Boolean(error) || installLogs.length > 0;

  return (
    <Card>
      <CardHeader className={`flex flex-row flex-wrap items-center justify-between gap-3 ${showDetails ? 'border-b pb-4' : 'pb-4'}`}>
        <div className="space-y-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-1.5">
            {report && !hasIssues ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            )}
            <span>
              {report && !hasIssues
                ? '本机环境就绪'
                : '启动前环境体检（Pre-flight Doctor）'}
            </span>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed break-words">
            {report
              ? `系统：${formatPlatformName(report.platform)} · 剩余空间：${formatFileSize(report.diskFreeBytes)} · 输出目录：${report.outputDir}`
              : '自动检测 ffmpeg、yt-dlp、mlx-audio、本地 ASR/TTS 与磁盘空间'}
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setManualExpanded((prev) => !(prev ?? showDetails))}
          >
            {showDetails ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                收起详情
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                展开详情
              </>
            )}
          </Button>
          {showDetails && (
            <Button type="button" variant="outline" size="sm" onClick={() => void handleClearCache()} disabled={clearing}>
              {clearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              清理 7 天前缓存
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => void runCheck()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            重新体检
          </Button>
        </div>
      </CardHeader>

      {showDetails && (
      <CardContent className="pt-4 space-y-3">
        {error && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {cacheNotice && (
          <Alert>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <AlertDescription className="text-xs">{cacheNotice}</AlertDescription>
          </Alert>
        )}

        <InstallConsolePanel
          pendingPlan={pendingPlan}
          mirror={mirror}
          planLoading={planLoading}
          starting={startingInstall}
          cancelling={cancellingInstall}
          activeTask={activeTask}
          logs={installLogs}
          onChangeMirror={handleChangeMirror}
          onConfirmInstall={() => void handleConfirmInstall()}
          onDismissPlan={() => {
            setPendingPlan(null);
            setSelectedTarget(null);
          }}
          onCancelInstall={() => void handleCancelInstall()}
        />

        {report && (
          <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
            {report.checks.map((item) => {
              const cmd = getPlatformInstallCommand(item, report.platform);
              const showVersion = Boolean(item.version) && !item.detail.includes(item.version ?? '');
              const canOneClickInstall = Boolean(item.installTarget) && (item.status === 'missing' || item.status === 'warn');
              return (
                <div key={item.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-foreground">{item.label}</span>
                      <StatusBadge status={item.status} />
                      {showVersion && <span className="text-xs tabular-nums text-muted-foreground">v{item.version}</span>}
                      <span className="text-xs text-muted-foreground">· {item.requiredFor}</span>
                    </div>
                    <p className="text-xs text-muted-foreground break-words leading-relaxed">{item.detail}</p>
                  </div>

                  {(canOneClickInstall || cmd) && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-start sm:self-center">
                      {canOneClickInstall && item.installTarget && (
                        <Button
                          type="button"
                          size="xs"
                          disabled={isInstalling}
                          onClick={() => handleOpenInstallPlan(item.installTarget!)}
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          一键安装
                        </Button>
                      )}
                      {cmd && (
                        <Button type="button" variant="outline" size="xs" onClick={() => void handleCopyInstall(item.id, cmd)}>
                          {copiedId === item.id ? (
                            <><Check className="h-3 w-3 text-emerald-600" />已复制命令</>
                          ) : (
                            <><Copy className="h-3 w-3" />复制安装命令</>
                          )}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
      )}
    </Card>
  );
}
