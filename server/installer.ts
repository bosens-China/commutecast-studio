import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { runDoctor } from './doctor.ts';
import { getEnhancedEnv } from './envPath.ts';
import { type InstallStepSpec, resolveInstallPlan } from './installPlans.ts';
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
    if (this.activeTask && this.activeTask.taskId === taskId) {
      this.activeTask.latestLine = cleaned;
    }
    wsHub.emitInstallLog(entry);
  }

  private runStepProcess(
    taskId: string,
    target: InstallTarget,
    step: InstallStepSpec,
    defaultEnv?: Record<string, string>
  ): Promise<{ code: number | null; error?: string }> {
    return new Promise((resolve) => {
      let child: ChildProcess;
      try {
        // Strictly spawn allowlisted binary with shell: false
        child = spawn(step.binary, step.args, {
          shell: false,
          ...(step.cwd ? { cwd: step.cwd } : {}),
          env: getEnhancedEnv(step.envOverrides ?? defaultEnv),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        resolve({ code: null, error: `无法启动安装命令 ${step.binary}：${msg}` });
        return;
      }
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
            this.pushLog(taskId, target, kind, part);
          }
        });
        stream.on('end', () => {
          if (remainder.trim()) {
            this.pushLog(taskId, target, kind, remainder);
          }
        });
      };

      attachLineReader(child.stdout, 'stdout');
      attachLineReader(child.stderr, 'stderr');

      let settled = false;
      const done = (result: { code: number | null; error?: string }) => {
        if (settled) return;
        settled = true;
        if (this.activeChild === child) {
          this.activeChild = null;
        }
        resolve(result);
      };

      child.on('error', (err) => {
        done({ code: null, error: `无法启动安装命令 ${step.binary}：${err.message}` });
      });

      child.on('close', (code) => {
        if (code === 0) {
          done({ code: 0 });
        } else {
          done({
            code,
            error: `步骤「${step.label}」退出码 ${code ?? 'unknown'}，请展开日志定位网络或权限问题。`,
          });
        }
      });
    });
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
      const { envOverrides, steps: rawSteps, ...publicPlan } = spec;
      const steps: InstallStepSpec[] =
        rawSteps && rawSteps.length > 0
          ? rawSteps
          : [
              {
                label: `正在安装 ${spec.target}`,
                binary: spec.binary,
                args: spec.args,
                envOverrides,
              },
            ];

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
        phase: steps.length > 1 ? `步骤 1/${steps.length}：${steps[0].label}` : steps[0].label,
        progressPct: 5,
        latestLine: `准备安装 ${spec.target}...`,
        startedAt,
        elapsedMs: 0,
      };

      wsHub.emitInstallStatus({ ...this.activeTask });

      const executeSteps = async () => {
        let lastExitCode: number | null = 0;
        let finalStatus: 'completed' | 'failed' | 'cancelled' = 'completed';
        let finalError: string | undefined;

        for (let i = 0; i < steps.length; i++) {
          if (this.cancelRequested) {
            finalStatus = 'cancelled';
            break;
          }
          const step = steps[i];
          const phase =
            steps.length > 1 ? `步骤 ${i + 1}/${steps.length}：${step.label}` : step.label;
          const progressPct = Math.min(92, Math.round(8 + (i / steps.length) * 82));

          if (this.activeTask && this.activeTask.taskId === taskId) {
            this.activeTask.phase = phase;
            this.activeTask.progressPct = progressPct;
            this.activeTask.elapsedMs = Date.now() - startedAt;
            wsHub.emitInstallStatus({ ...this.activeTask });
          }

          this.pushLog(taskId, spec.target, 'system', `==> ${phase}`);

          try {
            if (step.beforeRun) {
              await step.beforeRun();
            }
          } catch (err) {
            finalStatus = 'failed';
            lastExitCode = null;
            finalError = err instanceof Error ? err.message : `准备步骤「${step.label}」失败`;
            break;
          }

          if (step.writeOnly) {
            this.pushLog(taskId, spec.target, 'system', `已完成：${step.label}`);
            continue;
          }

          this.pushLog(taskId, spec.target, 'system', `$ ${[step.binary, ...step.args].join(' ')}`);

          const res = await this.runStepProcess(taskId, spec.target, step, envOverrides);
          lastExitCode = res.code;
          if (this.cancelRequested) {
            finalStatus = 'cancelled';
            break;
          }
          if (res.code !== 0) {
            finalStatus = 'failed';
            finalError = res.error;
            break;
          }
        }

        const endedAt = Date.now();
        const updated: InstallTaskSnapshot = {
          taskId,
          target: spec.target,
          mirror: spec.mirror,
          commandDisplay: spec.commandDisplay,
          status: finalStatus,
          phase:
            finalStatus === 'completed'
              ? '安装完成'
              : finalStatus === 'cancelled'
                ? '已终止'
                : '安装失败',
          progressPct: finalStatus === 'completed' ? 100 : (this.activeTask?.progressPct ?? 0),
          latestLine: this.activeTask?.latestLine,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
          exitCode: lastExitCode,
          ...(finalError ? { error: finalError } : {}),
        };
        this.activeTask = updated;

        if (finalStatus === 'completed') {
          this.pushLog(
            taskId,
            spec.target,
            'system',
            `安装完成（耗时 ${(updated.elapsedMs / 1000).toFixed(1)}s），正在刷新环境体检...`
          );
        } else if (finalStatus === 'cancelled') {
          this.pushLog(taskId, spec.target, 'system', '安装任务已由用户手动终止。');
        } else {
          this.pushLog(
            taskId,
            spec.target,
            'system',
            `安装失败：${finalError || `exit code ${lastExitCode}`}`
          );
        }

        const doctorReport = await runDoctor().catch(() => undefined);
        wsHub.emitInstallStatus({ ...updated, doctorReport });
        if (doctorReport) {
          wsHub.emitDoctorStatus(doctorReport);
        }
      };

      void executeSteps().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.activeTask && this.activeTask.taskId === taskId) {
          this.activeTask = {
            ...this.activeTask,
            status: 'failed',
            endedAt: Date.now(),
            elapsedMs: Date.now() - startedAt,
            error: msg,
          };
          wsHub.emitInstallStatus({ ...this.activeTask });
        }
      });

      return { task: { ...this.activeTask }, plan: publicPlan };
    } finally {
      this.starting = false;
    }
  }

  cancelInstall(): { ok: boolean; task: InstallTaskSnapshot | null } {
    if (!this.activeTask || this.activeTask.status !== 'running') {
      return { ok: false, task: this.activeTask ? { ...this.activeTask } : null };
    }
    this.cancelRequested = true;
    const child = this.activeChild;
    if (isChildAlive(child)) {
      safeKillChild(child, 'SIGTERM');
      setTimeout(() => {
        safeKillChild(child, 'SIGKILL');
      }, 3000).unref();
    }
    return { ok: true, task: { ...this.activeTask } };
  }
}

export const dependencyInstaller = new DependencyInstallerManager();
