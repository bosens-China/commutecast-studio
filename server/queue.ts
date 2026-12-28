import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ensureAppDirs, ensureJobDir, getCommuteCastHome } from './config.ts';
import { runQueuedPodcastTask } from './queueRunner.ts';
import type {
  PodcastMode,
  QueuePriority,
  QueueStateResponse,
  QueueTask,
  TtsEngine,
} from './types.ts';
import { sanitizeUploadExt } from './urlSecurity.ts';
import { extractYouTubeVideoId } from './windowing.ts';
import { wsHub } from './ws.ts';

const PRIORITY_RANK: Record<QueuePriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

function getQueueFilePath(): string {
  return path.join(getCommuteCastHome(), 'queue.json');
}

function sortQueueTasks(tasks: QueueTask[]): QueueTask[] {
  return [...tasks].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority];
    const pb = PRIORITY_RANK[b.priority];
    if (pa !== pb) return pa - pb;
    return a.order - b.order;
  });
}

export function pickNextQueuedTask(tasks: QueueTask[]): QueueTask | null {
  const queued = sortQueueTasks(tasks.filter((t) => t.status === 'queued'));
  return queued[0] ?? null;
}

class BackendBatchQueue {
  private tasks: QueueTask[] = [];
  private loadedFromPath = '';
  private loadPromise: Promise<void> | null = null;
  private loadPromisePath = '';
  private running = false;
  private paused = false;
  private activeTaskId: string | null = null;
  private cancelRequested = false;

  resetLoadedCache(): void {
    this.loadedFromPath = '';
    this.loadPromise = null;
    this.loadPromisePath = '';
  }

  private async ensureLoaded(): Promise<void> {
    const filePath = getQueueFilePath();
    if (this.loadedFromPath === filePath) return;
    if (this.loadPromise && this.loadPromisePath === filePath) {
      await this.loadPromise;
      return;
    }

    const loadTask = (async () => {
      this.running = false;
      this.paused = false;
      this.activeTaskId = null;
      this.cancelRequested = false;

      try {
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          let recovered = false;
          this.tasks = (parsed as QueueTask[]).map((task) => {
            if (task.status === 'running') {
              recovered = true;
              return {
                ...task,
                status: 'queued',
                stage: 'idle',
                stageMessage: '服务重启后已自动恢复到排队队列',
                progressPct: 0,
              };
            }
            return task;
          });
          if (recovered) {
            await this.persist();
          }
          this.loadedFromPath = filePath;
          return;
        }
      } catch {
        // No queue file yet
      }
      this.tasks = [];
      this.loadedFromPath = filePath;
    })();

    this.loadPromise = loadTask;
    this.loadPromisePath = filePath;
    try {
      await loadTask;
    } finally {
      if (this.loadPromise === loadTask) {
        this.loadPromise = null;
      }
    }
  }

  private async persist(): Promise<void> {
    await ensureAppDirs();
    await fs.writeFile(getQueueFilePath(), JSON.stringify(this.tasks, null, 2), 'utf8');
  }

  private emitState(): QueueStateResponse {
    const state = this.snapshot();
    wsHub.emitQueueUpdated(state);
    return state;
  }

  private snapshot(): QueueStateResponse {
    return {
      running: this.running,
      paused: this.paused,
      activeTaskId: this.activeTaskId,
      tasks: [...this.tasks],
    };
  }

  async getState(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    return this.snapshot();
  }

  async addTasks(params: {
    urls?: string[];
    rawText?: string;
    priority?: QueuePriority;
    presetId?: string;
    mode?: PodcastMode;
    customNote?: string;
    ttsEngine?: TtsEngine;
    autoStart?: boolean;
  }): Promise<{
    added: QueueTask[];
    duplicateCount: number;
    invalidLines: string[];
    state: QueueStateResponse;
  }> {
    await this.ensureLoaded();
    const priority: QueuePriority = params.priority ?? 'normal';
    const presetId = params.presetId || 'multi-commute-refined';
    const customNote = (params.customNote || '').trim();

    const rawLines = [
      ...(params.urls ?? []),
      ...(params.rawText ? params.rawText.split(/\r?\n/) : []),
    ]
      .map((line) => line.trim())
      .filter(Boolean);

    const existingVideoIds = new Set(
      this.tasks
        .filter((t) => t.status === 'queued' || t.status === 'running')
        .map((t) => t.videoId)
    );
    const seenInBatch = new Set<string>();
    let duplicateCount = 0;
    const invalidLines: string[] = [];
    const added: QueueTask[] = [];
    let maxOrder = this.tasks.reduce((max, t) => Math.max(max, t.order), 0);

    for (const line of rawLines) {
      const videoId = extractYouTubeVideoId(line);
      if (!videoId) {
        invalidLines.push(line);
        continue;
      }
      if (existingVideoIds.has(videoId) || seenInBatch.has(videoId)) {
        duplicateCount += 1;
        continue;
      }
      seenInBatch.add(videoId);
      maxOrder += 1;

      const task: QueueTask = {
        id: `q-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        videoId,
        title: `YouTube 视频 (${videoId})`,
        priority,
        order: maxOrder,
        presetId,
        mode: params.mode ?? 'auto',
        customNote,
        ttsEngine: params.ttsEngine,
        status: 'queued',
        stage: 'idle',
        stageMessage: '等待后端队列调度',
        progressPct: 0,
        attempts: 0,
        createdAt: Date.now(),
      };
      this.tasks.push(task);
      added.push(task);
    }

    await this.persist();
    if (params.autoStart && added.length > 0 && !this.running) {
      this.paused = false;
      void this.runLoop();
    }
    return { added, duplicateCount, invalidLines, state: this.emitState() };
  }

  async start(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.paused = false;
    this.cancelRequested = false;
    if (!this.running) {
      void this.runLoop();
    }
    return this.emitState();
  }

  async pause(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.paused = true;
    return this.emitState();
  }

  async cancelRunning(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.paused = true;
    this.cancelRequested = true;
    if (this.activeTaskId) {
      await this.patchTask(this.activeTaskId, {
        status: 'failed',
        stage: 'idle',
        stageMessage: '已由用户手动中止',
        errorMessage: '任务已手动取消',
      });
    }
    return this.emitState();
  }

  async updateTask(
    id: string,
    patch: {
      priority?: QueuePriority;
      direction?: 'up' | 'down';
      promoteToTop?: boolean;
      presetId?: string;
      customNote?: string;
    }
  ): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const target = this.tasks.find((t) => t.id === id);
    if (!target) throw new Error('未找到对应的队列任务。');

    if (patch.priority) target.priority = patch.priority;
    if (patch.presetId) target.presetId = patch.presetId;
    if (typeof patch.customNote === 'string') target.customNote = patch.customNote;

    if (patch.promoteToTop) {
      const minOrder = this.tasks.reduce(
        (min, t) => (t.id === id ? min : Math.min(min, t.order)),
        target.order
      );
      target.order = minOrder - 1;
    } else if (patch.direction) {
      const siblings = sortQueueTasks(
        this.tasks.filter((t) => t.status === 'queued' && t.priority === target.priority)
      );
      const idx = siblings.findIndex((t) => t.id === id);
      const swapIdx = patch.direction === 'up' ? idx - 1 : idx + 1;
      if (idx >= 0 && swapIdx >= 0 && swapIdx < siblings.length) {
        const tmp = siblings[idx].order;
        siblings[idx].order = siblings[swapIdx].order;
        siblings[swapIdx].order = tmp;
      }
    }

    await this.persist();
    return this.emitState();
  }

  async retryTask(id: string): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    if (id === 'all-failed') {
      for (const task of this.tasks) {
        if (task.status === 'failed') {
          task.status = 'queued';
          task.stage = 'idle';
          task.stageMessage = '已重新加入队列等待重试';
          task.progressPct = 0;
          task.errorMessage = undefined;
        }
      }
    } else {
      const target = this.tasks.find((t) => t.id === id);
      if (!target) throw new Error('未找到对应的队列任务。');
      target.status = 'queued';
      target.stage = 'idle';
      target.stageMessage = '已重新加入队列等待重试';
      target.progressPct = 0;
      target.errorMessage = undefined;
    }
    await this.persist();
    return this.emitState();
  }

  async attachAudio(id: string, file: File): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const target = this.tasks.find((t) => t.id === id);
    if (!target) throw new Error('未找到对应的队列任务。');

    const jobDir = await ensureJobDir(`qaudio-${id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`);
    const ext = sanitizeUploadExt(file.name, '.mp3');
    const dest = path.join(jobDir, `attached${ext}`);
    const nodeStream = Readable.fromWeb(file.stream() as unknown as NodeWebReadableStream);
    await pipeline(nodeStream, createWriteStream(dest));

    target.attachedAudioPath = dest;
    target.attachedAudioName = file.name || `attached${ext}`;
    if (target.status === 'failed') {
      target.status = 'queued';
      target.stage = 'idle';
      target.errorMessage = undefined;
      target.stageMessage = `已附加音频 ${target.attachedAudioName}，等待转写`;
    }
    await this.persist();
    return this.emitState();
  }

  async deleteTask(id: string): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.tasks = this.tasks.filter((t) => t.id !== id);
    await this.persist();
    return this.emitState();
  }

  async clearCompleted(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.tasks = this.tasks.filter((t) => t.status !== 'completed');
    await this.persist();
    return this.emitState();
  }

  private async patchTask(id: string, patch: Partial<QueueTask>): Promise<void> {
    const found = this.tasks.find((t) => t.id === id);
    if (!found) return;
    Object.assign(found, patch);
    await this.persist();
    this.emitState();
  }

  private async runLoop(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.emitState();

    try {
      while (!this.paused) {
        const next = pickNextQueuedTask(this.tasks);
        if (!next) break;
        this.activeTaskId = next.id;
        this.cancelRequested = false;
        await runQueuedPodcastTask({
          task: next,
          patchTask: (id, patch) => this.patchTask(id, patch),
          isCancelled: () => this.cancelRequested,
        });
        this.activeTaskId = null;
      }
    } finally {
      this.running = false;
      this.activeTaskId = null;
      this.emitState();
    }
  }
}

export const batchQueue = new BackendBatchQueue();
