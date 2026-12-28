import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Play,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DoctorCheckItem, InstallTarget } from '../../types';

interface DoctorChecksListProps {
  checks: DoctorCheckItem[];
  platform: string;
  isInstalling: boolean;
  startingRuntimeRole?: 'asr' | 'tts' | null;
  onOpenInstallPlan: (target: InstallTarget) => void;
  onStartRuntime?: (role: 'asr' | 'tts') => void;
}

function getPlatformInstallCommand(item: DoctorCheckItem, platform: string): string | undefined {
  if (!item.installCommands) return undefined;
  const lower = platform.toLowerCase();
  if (lower.includes('darwin') || lower.includes('mac')) return item.installCommands.macos;
  if (lower.includes('win')) return item.installCommands.windows;
  return item.installCommands.linux || item.installCommands.macos;
}

function StatusBadge({ status }: { status: DoctorCheckItem['status'] }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 shrink-0">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        正常
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 shrink-0">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        提醒
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive shrink-0">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      {status === 'missing' ? '缺失' : '异常'}
    </span>
  );
}

export function DoctorChecksList({
  checks,
  platform,
  isInstalling,
  startingRuntimeRole = null,
  onOpenInstallPlan,
  onStartRuntime,
}: DoctorChecksListProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyInstall = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
      {checks.map((item) => {
        const isNotOk =
          item.status === 'missing' || item.status === 'warn' || item.status === 'error';
        const cmd = isNotOk ? getPlatformInstallCommand(item, platform) : undefined;
        const showVersion = Boolean(item.version) && !item.detail.includes(item.version ?? '');
        const runtimeRole: 'asr' | 'tts' | null =
          isNotOk && item.runtimeAction === 'start-tts'
            ? 'tts'
            : isNotOk && item.runtimeAction === 'start-asr'
              ? 'asr'
              : null;
        const canDirectStart = Boolean(runtimeRole && onStartRuntime);
        const canOneClickInstall = Boolean(item.installTarget) && isNotOk && !canDirectStart;
        const hasPrimaryAction = canDirectStart || canOneClickInstall;

        return (
          <div
            key={item.id}
            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-foreground break-words">
                  {item.label}
                </span>
                <StatusBadge status={item.status} />
                {showVersion && (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    v{item.version}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">· {item.requiredFor}</span>
              </div>
              <p className="text-xs text-muted-foreground break-words leading-relaxed">
                {item.detail}
              </p>
            </div>

            {isNotOk && (hasPrimaryAction || cmd) && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-start sm:self-center">
                {canDirectStart && runtimeRole && onStartRuntime && (
                  <Button
                    type="button"
                    size="xs"
                    disabled={startingRuntimeRole !== null}
                    onClick={() => onStartRuntime(runtimeRole)}
                  >
                    {startingRuntimeRole === runtimeRole ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="h-3 w-3" aria-hidden="true" />
                    )}
                    {startingRuntimeRole === runtimeRole ? '启动中...' : '立即启动'}
                  </Button>
                )}
                {canOneClickInstall && item.installTarget && (
                  <Button
                    type="button"
                    size="xs"
                    disabled={isInstalling}
                    onClick={() => onOpenInstallPlan(item.installTarget!)}
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    一键安装
                  </Button>
                )}
                {cmd && (
                  <Button
                    type="button"
                    variant={hasPrimaryAction ? 'ghost' : 'outline'}
                    size="xs"
                    title="复制手动安装命令"
                    aria-label={copiedId === item.id ? '已复制安装命令' : '复制手动安装命令'}
                    onClick={() => void handleCopyInstall(item.id, cmd)}
                  >
                    {copiedId === item.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        {!hasPrimaryAction && '已复制'}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        {!hasPrimaryAction && '复制命令'}
                      </>
                    )}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
