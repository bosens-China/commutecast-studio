import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getEnhancedEnv } from './envPath.ts';
import { getLocalTtsVenvPython } from './localTtsScript.ts';
import {
  computeDirSizeBytes,
  getModelCacheFolderPath,
  getModelScopeTargetDir,
  validateModelId,
} from './modelCatalog.ts';
import type { DownloadMirror, DownloadStatusSnapshot } from './p0p1Types.ts';
import { StallWatchdog } from './stallWatchdog.ts';
import { isChildAlive, safeKillChild } from './urlSecurity.ts';
import { wsHub } from './ws.ts';

const HF_MIRROR_URL = 'https://hf-mirror.com';
const STALL_TIMEOUT_MS = 30_000;

export class ModelDownloadConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ModelDownloadConflictError';
  }
}

async function resolvePythonForDownload(): Promise<string> {
  const candidates = [
    getLocalTtsVenvPython(),
    path.join(os.homedir(), '.local', 'share', 'uv', 'tools', 'mlx-audio', 'bin', 'python'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate, fsConstants.F_OK);
      return candidate;
    } catch {
      // try next
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

const HF_DOWNLOAD_SCRIPT = `
import json, sys
from huggingface_hub import HfApi, snapshot_download

model_id = sys.argv[1]
api = HfApi()
info = api.model_info(model_id, files_metadata=True)
total_bytes = sum((s.size or 0) for s in (info.siblings or []))
print(json.dumps({"event": "meta", "totalBytes": total_bytes, "files": len(info.siblings or [])}), flush=True)
path = snapshot_download(repo_id=model_id)
print(json.dumps({"event": "done", "path": path, "totalBytes": total_bytes}), flush=True)
`.trim();

const MODELSCOPE_DOWNLOAD_SCRIPT = `
import json, sys
from modelscope.hub.api import HubApi
from modelscope.hub.snapshot_download import snapshot_download

model_id = sys.argv[1]
local_dir = sys.argv[2]
total_bytes = 0
try:
    api = HubApi()
    files = api.get_model_files(model_id=model_id, recursive=True)
    total_bytes = sum((f.get("Size") or 0) for f in (files or []) if isinstance(f, dict))
    print(json.dumps({"event": "meta", "totalBytes": total_bytes, "files": len(files or [])}), flush=True)
except Exception:
    pass
path = snapshot_download(model_id=model_id, local_dir=local_dir)
print(json.dumps({"event": "done", "path": path, "totalBytes": total_bytes}), flush=True)
`.trim();

export function resolveDefaultMirror(modelId: string, requested?: DownloadMirror): DownloadMirror {
  if (requested === 'modelscope' || requested === 'hf-mirror' || requested === 'official') {
    return requested;
  }
  return modelId.startsWith('mlx-community/') ? 'hf-mirror' : 'modelscope';
}

class ModelDownloadManager {
  private activeTask: DownloadStatusSnapshot | null = null;
  private activeChild: ChildProcess | null = null;
  private cancelRequested = false;
  private starting = false;

  getStatus(): { activeTask: DownloadStatusSnapshot | null } {
    if (!this.activeTask) return { activeTask: null };
    const elapsedMs =
      this.activeTask.status === 'running'
        ? Date.now() - this.activeTask.startedAt
        : this.activeTask.elapsedMs;
    return { activeTask: { ...this.activeTask, elapsedMs } };
  }

  async startDownload(params: {
    modelId: string;
    mirror?: DownloadMirror;
    fresh?: boolean;
  }): Promise<{ task: DownloadStatusSnapshot }> {
    if (this.starting || (this.activeTask && this.activeTask.status === 'running')) {
      throw new ModelDownloadConflictError(
        `当前正在下载 ${this.activeTask?.targetId || params.modelId}，请等待完成或先取消当前下载。`
      );
    }

    this.starting = true;
    try {
      const modelId = validateModelId(params.modelId);
      const mirror = resolveDefaultMirror(modelId, params.mirror);
      const isModelScope = mirror === 'modelscope';
      const targetRoot = isModelScope
        ? getModelScopeTargetDir(modelId)
        : getModelCacheFolderPath(modelId);
      const watchDir = isModelScope ? targetRoot : path.join(targetRoot, 'blobs');

      if (params.fresh) {
        await fs.rm(targetRoot, { recursive: true, force: true });
      }
      if (isModelScope) {
        await fs.mkdir(targetRoot, { recursive: true });
      }

      const pythonBin = await resolvePythonForDownload();
      const taskId = `mdl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const startedAt = Date.now();
      this.cancelRequested = false;

      const initialBytes = await computeDirSizeBytes(watchDir);
      this.activeTask = {
        taskId,
        kind: 'model',
        targetId: modelId,
        mirror,
        status: 'running',
        percent: 0,
        downloadedBytes: initialBytes,
        speedBytesPerSec: 0,
        startedAt,
        elapsedMs: 0,
      };
      wsHub.emitDownloadStatus({ ...this.activeTask });

      const envOverrides: Record<string, string> = {
        HF_HUB_DISABLE_TELEMETRY: '1',
        PYTHONUNBUFFERED: '1',
      };
      if (mirror === 'hf-mirror') {
        envOverrides.HF_ENDPOINT = HF_MIRROR_URL;
      }

      const spawnArgs = isModelScope
        ? ['-c', MODELSCOPE_DOWNLOAD_SCRIPT, modelId, targetRoot]
        : ['-c', HF_DOWNLOAD_SCRIPT, modelId];

      const child = spawn(pythonBin, spawnArgs, {
        shell: false,
        env: getEnhancedEnv(envOverrides),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      let totalBytes = 0;
      let lastBytes = initialBytes;
      let lastSampleAt = Date.now();
      let stderrTail = '';
      let stalledReason = '';
      let finalized = false;
      let polling = false;

      const watchdog = new StallWatchdog({
        stallTimeoutMs: STALL_TIMEOUT_MS,
        onStall: ({ stalledForMs, lastProgressBytes }) => {
          stalledReason = `下载已连续 ${Math.round(stalledForMs / 1000)} 秒无字节进度（当前 ${(lastProgressBytes / (1024 * 1024)).toFixed(1)} MB），已自动停止，可点击「断点续传」或切换镜像后继续。`;
          safeKillChild(child, 'SIGTERM');
          setTimeout(() => {
            safeKillChild(child, 'SIGKILL');
          }, 2500).unref();
        },
      });
      watchdog.reportProgress(initialBytes, true);
      watchdog.start();

      const pollTimer = setInterval(async () => {
        if (finalized || polling) return;
        polling = true;
        try {
          const now = Date.now();
          const curBytes = await computeDirSizeBytes(watchDir);
          if (finalized) return;

          const dtSec = Math.max(0.1, (now - lastSampleAt) / 1000);
          const delta = Math.max(0, curBytes - lastBytes);
          const speed = Math.round(delta / dtSec);

          if (curBytes > lastBytes) {
            watchdog.reportProgress(curBytes);
          }
          lastBytes = curBytes;
          lastSampleAt = now;

          let currentFile: string | undefined;
          try {
            const files = await fs.readdir(watchDir);
            const incomplete = files.find((f) => f.endsWith('.incomplete') || f.endsWith('.part'));
            if (incomplete) currentFile = incomplete;
          } catch {
            // Ignore
          }
          if (finalized) return;

          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((curBytes / totalBytes) * 100)) : 0;

          if (this.activeTask && this.activeTask.taskId === taskId) {
            this.activeTask = {
              ...this.activeTask,
              percent,
              downloadedBytes: curBytes,
              ...(totalBytes > 0 ? { totalBytes } : {}),
              speedBytesPerSec: speed,
              currentFile,
              elapsedMs: now - startedAt,
            };
            wsHub.emitDownloadProgress({
              taskId,
              kind: 'model',
              targetId: modelId,
              percent,
              downloadedBytes: curBytes,
              ...(totalBytes > 0 ? { totalBytes } : {}),
              speedBytesPerSec: speed,
              currentFile,
              elapsedMs: now - startedAt,
            });
          }
        } finally {
          polling = false;
        }
      }, 500);
      pollTimer.unref?.();

      const finalize = async (
        status: 'completed' | 'stalled' | 'failed' | 'cancelled',
        error?: string
      ) => {
        if (finalized) return;
        finalized = true;
        clearInterval(pollTimer);
        watchdog.stop();
        this.activeChild = null;

        const endedAt = Date.now();
        const finalBytes = await computeDirSizeBytes(watchDir);
        const percent =
          status === 'completed'
            ? 100
            : totalBytes > 0
              ? Math.min(99, Math.round((finalBytes / totalBytes) * 100))
              : (this.activeTask?.percent ?? 0);

        const snapshot: DownloadStatusSnapshot = {
          taskId,
          kind: 'model',
          targetId: modelId,
          mirror,
          status,
          percent,
          downloadedBytes: finalBytes,
          ...(totalBytes > 0 ? { totalBytes } : {}),
          speedBytesPerSec: 0,
          startedAt,
          endedAt,
          elapsedMs: endedAt - startedAt,
          ...(error ? { error } : {}),
          ...(stalledReason ? { stallReason: stalledReason } : {}),
        };
        this.activeTask = snapshot;
        wsHub.emitDownloadStatus(snapshot);
      };

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        for (const line of chunk.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const msg = JSON.parse(trimmed) as { event?: string; totalBytes?: number };
            if (typeof msg.totalBytes === 'number' && msg.totalBytes > 0) {
              totalBytes = msg.totalBytes;
              watchdog.reportProgress(lastBytes, true);
            }
          } catch {
            // Non-JSON stdout
          }
        }
      });

      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrTail = `${stderrTail}${chunk}`.slice(-1200);
      });

      child.on('error', (err) => {
        void finalize('failed', `无法启动模型下载进程：${err.message}`);
      });

      child.on('close', (code) => {
        if (this.cancelRequested) {
          void finalize('cancelled');
        } else if (watchdog.isStalled) {
          void finalize('stalled', stalledReason);
        } else if (code === 0) {
          void finalize('completed');
        } else {
          const cleanedErr = stderrTail.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 260);
          const hint = isModelScope
            ? '可先在「启动前环境体检」一键安装 local-tts（内置 modelscope）或切换下载源。'
            : '可尝试切换国内 ModelScope / hf-mirror 镜像，或确认已安装 huggingface_hub。';
          void finalize(
            'failed',
            cleanedErr || `模型下载失败（退出码 ${code ?? 'unknown'}），${hint}`
          );
        }
      });

      return { task: { ...this.activeTask } };
    } finally {
      this.starting = false;
    }
  }

  cancelDownload(): { ok: boolean; task: DownloadStatusSnapshot | null } {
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
    }, 2500).unref();
    return { ok: true, task: { ...this.activeTask } };
  }
}

export const modelDownloadManager = new ModelDownloadManager();
