import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { DoctorReport, InstallLogEntry, InstallTaskSnapshot } from '../../types';
import { formatFileSize } from '../../utils/podcastPipeline';
import { sharedWsClient } from '../../utils/wsClient';
import { DoctorChecksList } from './DoctorChecksList';
import { InstallConsolePanel } from './InstallConsolePanel';
import { useDoctorInstaller } from './useDoctorInstaller';

interface DoctorCardProps {
  asrBaseUrl: string;
  ttsBaseUrl: string;
  isCloudOnly?: boolean;
}

const IGNORED_IN_CLOUD_MODE = new Set(['local-asr', 'local-tts', 'mlx-audio']);

function formatPlatformName(platform: string): string {
  const lower = platform.toLowerCase();
  if (lower.includes('darwin') || lower.includes('mac')) return 'macOS';
  if (lower.includes('win')) return 'Windows';
  if (lower.includes('linux')) return 'Linux';
  return platform;
}

export function DoctorCard({ asrBaseUrl, ttsBaseUrl, isCloudOnly = false }: DoctorCardProps) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const [startingRuntimeRole, setStartingRuntimeRole] = useState<'asr' | 'tts' | null>(null);

  const installer = useDoctorInstaller({ onError: setError });
  const { appendLog, applyTaskSnapshot } = installer;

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

    return () => {
      cancelled = true;
    };
  }, [asrBaseUrl, ttsBaseUrl]);

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type === 'doctor:status') {
        setReport(msg.payload as unknown as DoctorReport);
      } else if (msg.type === 'install:log') {
        appendLog(msg.payload as unknown as InstallLogEntry);
      } else if (msg.type === 'install:status') {
        const snap = msg.payload as unknown as InstallTaskSnapshot;
        applyTaskSnapshot(snap);
        if (snap.doctorReport) {
          setReport(snap.doctorReport);
        } else if (snap.status === 'completed') {
          void runCheck();
        }
      }
    });
  }, [appendLog, applyTaskSnapshot, runCheck]);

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

  const handleStartRuntime = useCallback(
    async (role: 'asr' | 'tts') => {
      setStartingRuntimeRole(role);
      setError(null);
      try {
        const res = await fetch('/api/local/runtime/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role, mirror: 'modelscope' }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(data.error || `启动本地 ${role.toUpperCase()} 服务失败`);
          return;
        }
        await runCheck();
      } catch (err) {
        setError(err instanceof Error ? err.message : '启动本地服务请求失败');
      } finally {
        setStartingRuntimeRole(null);
      }
    },
    [runCheck]
  );

  const hasIssues = Boolean(
    report?.checks.some(
      (c) =>
        !(isCloudOnly && IGNORED_IN_CLOUD_MODE.has(c.id)) &&
        (c.status === 'missing' || c.status === 'error' || c.status === 'warn')
    )
  );
  const showDetails =
    manualExpanded !== null
      ? manualExpanded
      : hasIssues ||
        installer.isInstalling ||
        Boolean(installer.activeTask) ||
        Boolean(installer.pendingPlan) ||
        Boolean(error) ||
        installer.installLogs.length > 0;

  return (
    <Card>
      <CardHeader
        className={`flex flex-row flex-wrap items-center justify-between gap-3 ${showDetails ? 'border-b pb-4' : 'pb-4'}`}
      >
        <div className="space-y-0.5 min-w-0">
          <CardTitle className="text-sm flex items-center gap-1.5">
            {report && !hasIssues ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
            )}
            <span>
              {report && !hasIssues ? '本机环境就绪' : '启动前环境体检（Pre-flight Doctor）'}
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
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleClearCache()}
              disabled={clearing}
            >
              {clearing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              清理 7 天前缓存
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => void runCheck()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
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
            pendingPlan={installer.pendingPlan}
            mirror={installer.mirror}
            planLoading={installer.planLoading}
            starting={installer.startingInstall}
            cancelling={installer.cancellingInstall}
            activeTask={installer.activeTask}
            logs={installer.installLogs}
            onChangeMirror={installer.handleChangeMirror}
            onConfirmInstall={() => void installer.handleConfirmInstall()}
            onDismissPlan={installer.dismissPlan}
            onCancelInstall={() => void installer.handleCancelInstall()}
          />

          {report && (
            <DoctorChecksList
              checks={report.checks}
              platform={report.platform}
              isInstalling={installer.isInstalling}
              startingRuntimeRole={startingRuntimeRole}
              onOpenInstallPlan={installer.handleOpenInstallPlan}
              onStartRuntime={(role) => void handleStartRuntime(role)}
            />
          )}
        </CardContent>
      )}
    </Card>
  );
}
