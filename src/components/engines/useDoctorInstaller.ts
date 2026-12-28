import { useCallback, useEffect, useState } from 'react';
import type {
  InstallLogEntry,
  InstallMirror,
  InstallPlan,
  InstallTarget,
  InstallTaskSnapshot,
} from '../../types';

interface UseDoctorInstallerOptions {
  onError: (message: string | null) => void;
}

export function useDoctorInstaller({ onError }: UseDoctorInstallerOptions) {
  const [selectedTarget, setSelectedTarget] = useState<InstallTarget | null>(null);
  const [mirror, setMirror] = useState<InstallMirror>('china');
  const [pendingPlan, setPendingPlan] = useState<InstallPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [startingInstall, setStartingInstall] = useState(false);
  const [cancellingInstall, setCancellingInstall] = useState(false);
  const [activeTask, setActiveTask] = useState<InstallTaskSnapshot | null>(null);
  const [installLogs, setInstallLogs] = useState<InstallLogEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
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
  }, []);

  const loadPlan = useCallback(
    async (target: InstallTarget, targetMirror: InstallMirror) => {
      setPlanLoading(true);
      onError(null);
      try {
        const params = new URLSearchParams({ target, mirror: targetMirror });
        const res = await fetch(`/api/doctor/install/plan?${params.toString()}`);
        const data = (await res.json().catch(() => ({}))) as InstallPlan & { error?: string };
        if (!res.ok) {
          onError(data.error || '获取安装计划失败');
          setPendingPlan(null);
          return;
        }
        setPendingPlan(data);
      } catch (err) {
        onError(err instanceof Error ? err.message : '获取安装计划请求失败');
        setPendingPlan(null);
      } finally {
        setPlanLoading(false);
      }
    },
    [onError]
  );

  const handleOpenInstallPlan = useCallback(
    (target: InstallTarget) => {
      setSelectedTarget(target);
      void loadPlan(target, mirror);
    },
    [loadPlan, mirror]
  );

  const handleChangeMirror = useCallback(
    (next: InstallMirror) => {
      setMirror(next);
      if (selectedTarget) void loadPlan(selectedTarget, next);
    },
    [loadPlan, selectedTarget]
  );

  const handleConfirmInstall = useCallback(async () => {
    if (!pendingPlan) return;
    setStartingInstall(true);
    onError(null);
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
        onError(data.error || '启动安装任务失败');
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
      onError(err instanceof Error ? err.message : '安装请求发送失败');
    } finally {
      setStartingInstall(false);
    }
  }, [onError, pendingPlan]);

  const handleCancelInstall = useCallback(async () => {
    setCancellingInstall(true);
    try {
      await fetch('/api/doctor/install/cancel', { method: 'POST' });
    } catch {
      setCancellingInstall(false);
    }
  }, []);

  const dismissPlan = useCallback(() => {
    setPendingPlan(null);
    setSelectedTarget(null);
  }, []);

  const appendLog = useCallback((entry: InstallLogEntry) => {
    setInstallLogs((prev) => [...prev.slice(-399), entry]);
    setActiveTask((prev) =>
      prev && prev.taskId === entry.taskId ? { ...prev, latestLine: entry.line } : prev
    );
  }, []);

  const applyTaskSnapshot = useCallback((snap: InstallTaskSnapshot) => {
    setActiveTask(snap);
    if (snap.status !== 'running') {
      setCancellingInstall(false);
    }
  }, []);

  return {
    mirror,
    pendingPlan,
    planLoading,
    startingInstall,
    cancellingInstall,
    activeTask,
    installLogs,
    isInstalling: activeTask?.status === 'running',
    handleOpenInstallPlan,
    handleChangeMirror,
    handleConfirmInstall,
    handleCancelInstall,
    dismissPlan,
    appendLog,
    applyTaskSnapshot,
  };
}
