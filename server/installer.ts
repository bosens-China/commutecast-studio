import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { runDoctor } from './doctor.ts';
import { getEnhancedEnv } from './envPath.ts';
import { resolveInstallPlan } from './installPlans.ts';
import type {
  InstallLogEntry,
  InstallMirror,
  InstallPlan,
  InstallTaskSnapshot,
  InstallTarget,
} from './types.ts';
import { isChildAlive, safeKillChild } from './urlSecurity.ts';
import { wsHub } from './ws.ts';

const MAX_RECENT_LOGS = 400;

export class InstallConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'InstallConflictError';
  }
}

class DependencyInstallerManager {
  private activeTask: InstallTaskSnapshot | null = null;
  private activeChild: ChildProcess | null = null;
  private recentLogs: InstallLogEntry[] = [];
  private cancelRequested = false;
  private starting = false;

  getStatus(): { activeTask: InstallTaskSnapshot | null; recentLogs: InstallLogEntry[] } {
    if (!this.activeTask) {
      return { activeTask: null, recentLogs: [...this.recentLogs] };
    }
    const elapsedMs =
      this.activeTask.status === 'running'
        ? Date.now() - this.activeTask.startedAt
        : this.activeTask.elapsedMs;
    return {
      activeTask: { ...this.activeTask, elapsedMs },
      recentLogs: [...this.recentLogs],
    };
  }

  private pushLog(
    taskId: string,
    target: InstallTarget,
    stream: InstallLogEntry['stream'],
    line: string
  ): void {
    const cleaned = stripVTControlCharacters(line).trimEnd();
    if (!cleaned) return;
    const entry: InstallLogEntry = {
      taskId,
      target,
      stream,
      line: cleaned,
      timestamp: Date.now(),
    };
    this.recentLogs.push(entry);
    if (this.recentLogs.length > MAX_RECENT_LOGS) {
      this.recentLogs = this.recentLogs.slice(-MAX_RECENT_LOGS);
    }
    wsHub.emitInstallLog(entry);
  }

  async startInstall(
    target: InstallTarget,
    mirror: InstallMirror = 'official'
  ): Promise<{ task: InstallTaskSnapshot; plan: InstallPlan }> {
    if (this.starting || (this.activeTask && this.activeTask.status === 'running')) {
      throw new InstallConflictError(
        `当前正在安装 ${this.activeTask?.target || target}，请等待完成或先终止当前安装任务。`
      );
    }

    this.starting = true;
    try {
      const spec = await resolveInstallPlan(target, mirror);
      const { envOverrides, ...publicPlan } = spec;
      const taskId = `inst-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const startedAt = Date.now();

      this.cancelRequested = false;
      this.recentLogs = [];
      this.activeTask = {
        taskId,
        target: spec.target,
        mirror: spec.mirror,
        commandDisplay: spec.commandDisplay,
        status: 'running',
        startedAt,
        elapsedMs: 0,
      };

      wsHub.emitInstallStatus({ ...this.activeTask });
      this.pushLog(taskId, spec.target, 'system', `$ ${spec.commandDisplay}`);

      // Strictly spawn allowlisted binary with shell: false
      const child = spawn(spec.binary, spec.args, {
        shell: false,
        env: getEnhancedEnv(envOverrides),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      const attachLineReader = (
        stream: NodeJS.ReadableStream | null,
        kind: 'stdout' | 'stderr'
      ): void => {
        if (!stream) return;
        let remainder = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          const combined = remainder + chunk;
          const parts = combined.split(/\r\n|\n|\r/);
          remainder = parts.pop() ?? '';
          for (const part of parts) {
            this.pushLog(taskId, spec.target, kind, part);
          }
        });
        stream.on('end', () => {
          if (remainder.trim()) {
            this.pushLog(taskId, spec.target, kind, remainder);
          }
        });
      };

      attachLineReader(child.stdout, 'stdout');
      attachLineReader(child.stderr, 'stderr');

      let finalized = false;
      const finalize = async (params: {
        status: 'completed' | 'failed' | 'cancelled';
        exitCode?: number | null;
        error?: string;
      }) => {
        if (finalized) return;
        finalized = true;
        this.activeChild = null;
        const endedAt = Date.now();
        const updated: InstallTaskSnapshot = {
          taskId,
          target: spec.target,
          mirror: spec.mirror,
          commandDisplay: spec.commandDisplay,
          status: params.status,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
          exitCode: params.exitCode,
          error: params.error,
        };
        this.activeTask = updated;

        if (params.status === 'completed') {
          this.pushLog(
            taskId,
            spec.target,
            'system',
            `安装完成（耗时 ${(updated.elapsedMs / 1000).toFixed(1)}s），正在刷新环境体检...`
          );
        } else if (params.status === 'cancelled') {
          this.pushLog(taskId, spec.target, 'system', '安装任务已由用户手动终止。');
        } else {
          this.pushLog(
            taskId,
            spec.target,
            'system',
            `安装失败：${params.error || `exit code ${params.exitCode}`}`
          );
        }

        const doctorReport = await runDoctor().catch(() => undefined);
        wsHub.emitInstallStatus({ ...updated, doctorReport });
        if (doctorReport) {
          wsHub.emitDoctorStatus(doctorReport);
        }
      };

      child.on('error', (err) => {
        void finalize({
          status: this.cancelRequested ? 'cancelled' : 'failed',
          exitCode: null,
          error: `无法启动安装命令 ${spec.binary}：${err.message}`,
        });
      });

      child.on('close', (code) => {
        if (this.cancelRequested) {
          void finalize({ status: 'cancelled', exitCode: code });
        } else if (code === 0) {
          void finalize({ status: 'completed', exitCode: 0 });
        } else {
          void finalize({
            status: 'failed',
            exitCode: code,
            error: `命令退出码 ${code ?? 'unknown'}，请查看上方日志定位网络或权限问题。`,
          });
        }
      });

      return { task: { ...this.activeTask }, plan: publicPlan };
    } finally {
      this.starting = false;
    }
  }

  cancelInstall(): { ok: boolean; task: InstallTaskSnapshot | null } {
    if (
      !isChildAlive(this.activeChild) ||
      !this.activeTask ||
      this.activeTask.status !== 'running'
    ) {
      return { ok: false, task: this.activeTask ? { ...this.activeTask } : null };
    }
    this.cancelRequested = true;
    const child = this.activeChild;
    safeKillChild(child, 'SIGTERM');
    setTimeout(() => {
      safeKillChild(child, 'SIGKILL');
    }, 3000).unref();
    return { ok: true, task: { ...this.activeTask } };
  }
}

export const dependencyInstaller = new DependencyInstallerManager();
