import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Square, Terminal, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { InstallLogEntry, InstallMirror, InstallPlan, InstallTaskSnapshot } from '../../types';

interface InstallConsolePanelProps {
  pendingPlan: InstallPlan | null;
  mirror: InstallMirror;
  planLoading: boolean;
  starting: boolean;
  cancelling: boolean;
  activeTask: InstallTaskSnapshot | null;
  logs: InstallLogEntry[];
  onChangeMirror: (mirror: InstallMirror) => void;
  onConfirmInstall: () => void;
  onDismissPlan: () => void;
  onCancelInstall: () => void;
}

export function InstallConsolePanel({
  pendingPlan,
  mirror,
  planLoading,
  starting,
  cancelling,
  activeTask,
  logs,
  onChangeMirror,
  onConfirmInstall,
  onDismissPlan,
  onCancelInstall,
}: InstallConsolePanelProps) {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [logs.length]);

  const isRunning = activeTask?.status === 'running';
  const taskStartedAt = activeTask?.startedAt;

  useEffect(() => {
    if (!isRunning || !taskStartedAt) return;
    const tick = () => setLiveElapsedMs(Math.max(0, Date.now() - taskStartedAt));
    const id = window.setInterval(tick, 500);
    const immediate = window.setTimeout(tick, 0);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(immediate);
    };
  }, [isRunning, taskStartedAt]);

  const displayElapsedMs =
    isRunning && taskStartedAt
      ? Math.max(activeTask?.elapsedMs ?? 0, liveElapsedMs)
      : (activeTask?.elapsedMs ?? 0);

  if (!pendingPlan && !planLoading && !activeTask && logs.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      {(pendingPlan || planLoading) && !isRunning && (
        <div className="rounded-lg border border-border bg-muted/40 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
              <Terminal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              {planLoading
                ? '正在生成安装命令预览...'
                : `即将安装 ${pendingPlan?.target}（透明执行预览）`}
            </div>
            <Tabs value={mirror} onValueChange={(v) => onChangeMirror(v as InstallMirror)}>
              <TabsList className="h-7">
                <TabsTrigger value="official" className="text-xs px-2">
                  官方源
                </TabsTrigger>
                <TabsTrigger value="china" className="text-xs px-2">
                  国内镜像
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {pendingPlan && (
            <>
              <pre className="rounded-md bg-zinc-950 text-zinc-100 px-3 py-2 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
                {pendingPlan.commandDisplay}
              </pre>
              {pendingPlan.note && (
                <p className="text-xs text-muted-foreground leading-relaxed">{pendingPlan.note}</p>
              )}
              <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="outline" size="xs" onClick={onDismissPlan}>
                  取消
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={starting || planLoading}
                  onClick={onConfirmInstall}
                >
                  {starting ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      启动中...
                    </>
                  ) : (
                    '确认安装'
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {(activeTask || logs.length > 0) && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-100 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {isRunning ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-amber-400 shrink-0"
                  aria-hidden="true"
                />
              ) : activeTask?.status === 'completed' ? (
                <CheckCircle2
                  className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span className="font-mono truncate">
                {activeTask
                  ? `${activeTask.target} · ${
                      activeTask.status === 'running'
                        ? '安装中'
                        : activeTask.status === 'completed'
                          ? '安装完成'
                          : activeTask.status === 'cancelled'
                            ? '已终止'
                            : '安装失败'
                    } · ${(displayElapsedMs / 1000).toFixed(1)}s`
                  : '安装日志'}
              </span>
            </div>

            {isRunning && (
              <Button
                type="button"
                variant="destructive"
                size="xs"
                disabled={cancelling}
                onClick={onCancelInstall}
              >
                <Square className="h-3 w-3" aria-hidden="true" />
                {cancelling ? '终止中...' : '终止安装'}
              </Button>
            )}
          </div>

          <div className="max-h-56 overflow-y-auto px-3 py-2.5 font-mono text-xs leading-relaxed space-y-0.5">
            {logs.length === 0 ? (
              <div className="text-zinc-500">等待安装输出...</div>
            ) : (
              logs.map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  className={
                    entry.stream === 'stderr'
                      ? 'text-amber-200 whitespace-pre-wrap break-words'
                      : entry.stream === 'system'
                        ? 'text-sky-300 whitespace-pre-wrap break-words'
                        : 'text-zinc-200 whitespace-pre-wrap break-words'
                  }
                >
                  {entry.line}
                </div>
              ))
            )}
            {activeTask?.error && (
              <div className="text-rose-400 pt-1 whitespace-pre-wrap break-words">
                错误：{activeTask.error}
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>
        </div>
      )}
    </div>
  );
}
