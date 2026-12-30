import { loadConfig } from './config.ts';
import { resolveSafeCoverPath } from './covers.ts';
import { getProjectById } from './db/projectsRepo.ts';
import {
  buildChapterQueueTasks,
  type EnqueueChapterTasksOptions,
  syncChapterOnTaskCancel,
  syncChapterOnTaskDelete,
  syncChapterOnTaskRetry,
} from './longVideo/chapterQueue.ts';
import { runQueuedPodcastTask } from './queueRunner.ts';
import {
  type BranchEnqueueOptions,
  buildYouTubeBatchTasks,
  createBranchQueueTask,
  createQueueTask,
  getQueueFilePath,
  loadQueueTasksFromDisk,
  makeQueueTaskId,
  persistQueueTasks,
  pickNextQueuedTask,
  saveQueueAudioFile,
  type SharedEnqueueOptions,
  sortQueueTasks,
} from './queueStore.ts';
import type { QueuePriority, QueueStateResponse, QueueTask, SourceProjectDetail } from './types.ts';
import { detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { assertSpeakerVoiceBindings } from './voiceCastingGuard.ts';
import { listCustomVoices } from './voices.ts';
import { wsHub } from './ws.ts';

export { pickNextQueuedTask };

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
    if (this.loadPromise && this.loadPromisePath === filePath) return this.loadPromise;

    const loadTask = (async () => {
      this.running = false;
      this.paused = false;
      this.activeTaskId = null;
      this.cancelRequested = false;
      const { tasks, recovered } = await loadQueueTasksFromDisk(filePath);
      this.tasks = tasks;
      if (recovered) await persistQueueTasks(this.tasks);
      this.loadedFromPath = filePath;
    })();

    this.loadPromise = loadTask;
    this.loadPromisePath = filePath;
    try {
      await loadTask;
    } finally {
      if (this.loadPromise === loadTask) this.loadPromise = null;
    }
  }

  private snapshot(): QueueStateResponse {
    return {
      running: this.running,
      paused: this.paused,
      activeTaskId: this.activeTaskId,
      tasks: [...this.tasks],
    };
  }

  private emitState(): QueueStateResponse {
    const state = this.snapshot();
    wsHub.emitQueueUpdated(state);
    return state;
  }

  private async enqueueSingleTask(
    task: QueueTask,
    autoStart?: boolean
  ): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    this.tasks.push(task);
    await persistQueueTasks(this.tasks);
    if (autoStart && !this.running) {
      this.paused = false;
      void this.runLoop();
    }
    return { task, state: this.emitState() };
  }

  async getState(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    return this.snapshot();
  }

  async addTasks(params: SharedEnqueueOptions & { urls?: string[]; rawText?: string }): Promise<{
    added: QueueTask[];
    duplicateCount: number;
    invalidLines: string[];
    state: QueueStateResponse;
  }> {
    await this.ensureLoaded();
    const { added, duplicateCount, invalidLines } = buildYouTubeBatchTasks(this.tasks, params);
    this.tasks.push(...added);
    await persistQueueTasks(this.tasks);
    if (params.autoStart && added.length > 0 && !this.running) {
      this.paused = false;
      void this.runLoop();
    }
    return { added, duplicateCount, invalidLines, state: this.emitState() };
  }

  async addAudioTask(
    file: File,
    options?: SharedEnqueueOptions & { title?: string }
  ): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    const id = makeQueueTaskId();
    const saved = await saveQueueAudioFile(id, file, 'source');
    const fallbackTitle = (file.name || '').replace(/\.[^.]+$/, '').trim() || '本地音视频';
    return this.enqueueSingleTask(
      createQueueTask(this.tasks, {
        id,
        kind: 'audio',
        title: options?.title?.trim() || fallbackTitle,
        priority: options?.priority ?? 'normal',
        presetId: options?.presetId || 'multi-commute-refined',
        mode: options?.mode ?? 'auto',
        targetChapterMinutes: options?.targetChapterMinutes,
        customNote: (options?.customNote || '').trim(),
        ttsEngine: options?.ttsEngine,
        ...(options?.dualTtsCompare ? { dualTtsCompare: true } : {}),
        stageMessage: `已接收音频 ${saved.name}，等待后台转写`,
        attachedAudioPath: saved.dest,
        attachedAudioName: saved.name,
      }),
      options?.autoStart
    );
  }

  async addTextTask(
    options: SharedEnqueueOptions & { title?: string; rawText: string; skipRewrite?: boolean }
  ): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    const rawInputText = options.rawText.trim();
    if (!rawInputText) throw new Error('请输入要转播客的文本或脚本内容。');
    return this.enqueueSingleTask(
      createQueueTask(this.tasks, {
        kind: 'text',
        title: options.title?.trim() || '粘贴文本播客',
        rawInputText,
        skipRewrite: Boolean(options.skipRewrite),
        charCount: rawInputText.length,
        priority: options.priority ?? 'normal',
        presetId: options.presetId || 'multi-commute-refined',
        mode: options.mode ?? 'auto',
        targetChapterMinutes: options.targetChapterMinutes,
        customNote: (options.customNote || '').trim(),
        ttsEngine: options.ttsEngine,
        ...(options.dualTtsCompare ? { dualTtsCompare: true } : {}),
        stageMessage: options.skipRewrite ? '等待直接语音合成' : '等待 AI 改写与语音合成',
      }),
      options.autoStart
    );
  }

  async addBranchTask(
    options: BranchEnqueueOptions
  ): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    if (!options.segments || options.segments.length === 0)
      throw new Error('分支脚本至少需要 1 条台词片段。');
    const engine = options.ttsEngine ?? (await loadConfig()).ttsEngine;
    const speakers = Array.from(
      new Set(options.segments.map((s) => s.speaker.trim()).filter(Boolean))
    );
    const customVoices = await listCustomVoices();
    const localCaps =
      engine === 'local' && speakers.length > 1
        ? await detectLocalTtsCapabilities({ customVoiceCount: customVoices.length })
        : null;
    assertSpeakerVoiceBindings({
      speakers,
      speakerBindings: options.speakerBindings,
      ttsEngine: engine,
      customVoices,
      localPresetIds: localCaps?.presetVoices.map((v) => v.id),
      allowDuplicateVoices: options.allowDuplicateVoices,
    });
    const task = createBranchQueueTask(
      this.tasks,
      options,
      resolveSafeCoverPath(options.coverPath)
    );
    return this.enqueueSingleTask(task, options.autoStart);
  }

  async addChapterTasks(options: EnqueueChapterTasksOptions): Promise<{
    queuedTasks: QueueTask[];
    project: SourceProjectDetail;
    state: QueueStateResponse;
  }> {
    await this.ensureLoaded();
    const { added, queuedTasks } = buildChapterQueueTasks(this.tasks, options);
    this.tasks.push(...added);
    await persistQueueTasks(this.tasks);
    const updatedProject = getProjectById(options.project.id) ?? options.project;
    wsHub.emitProjectUpdated(updatedProject);
    if (options.autoStart !== false && added.length > 0 && !this.running) {
      this.paused = false;
      void this.runLoop();
    }
    return { queuedTasks, project: updatedProject, state: this.emitState() };
  }

  async start(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.paused = false;
    this.cancelRequested = false;
    if (!this.running) void this.runLoop();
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
      const active = this.tasks.find((t) => t.id === this.activeTaskId);
      await this.patchTask(this.activeTaskId, {
        status: 'failed',
        stage: 'idle',
        stageMessage: '已由用户手动中止',
        errorMessage: '任务已手动取消',
      });
      syncChapterOnTaskCancel(active);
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
      target.order =
        this.tasks.reduce((min, t) => (t.id === id ? min : Math.min(min, t.order)), target.order) -
        1;
    } else if (patch.direction) {
      const siblings = sortQueueTasks(
        this.tasks.filter((t) => t.status === 'queued' && t.priority === target.priority)
      );
      const idx = siblings.findIndex((t) => t.id === id);
      const swapIdx = patch.direction === 'up' ? idx - 1 : idx + 1;
      if (idx >= 0 && swapIdx >= 0 && swapIdx < siblings.length) {
        [siblings[idx].order, siblings[swapIdx].order] = [
          siblings[swapIdx].order,
          siblings[idx].order,
        ];
      }
    }
    await persistQueueTasks(this.tasks);
    return this.emitState();
  }

  async retryTask(id: string): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const targets =
      id === 'all-failed'
        ? this.tasks.filter((t) => t.status === 'failed')
        : this.tasks.filter((t) => t.id === id);
    if (id !== 'all-failed' && targets.length === 0) throw new Error('未找到对应的队列任务。');
    for (const task of targets) {
      Object.assign(task, {
        status: 'queued',
        stage: 'idle',
        stageMessage: '已重新加入队列等待重试',
        progressPct: 0,
        errorMessage: undefined,
      });
      syncChapterOnTaskRetry(task);
    }
    await persistQueueTasks(this.tasks);
    return this.emitState();
  }

  async attachAudio(id: string, file: File): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const target = this.tasks.find((t) => t.id === id);
    if (!target) throw new Error('未找到对应的队列任务。');
    const saved = await saveQueueAudioFile(id, file, 'attached');
    target.attachedAudioPath = saved.dest;
    target.attachedAudioName = saved.name;
    if (target.status === 'failed') {
      Object.assign(target, {
        status: 'queued',
        stage: 'idle',
        errorMessage: undefined,
        stageMessage: `已附加音频 ${saved.name}，等待转写`,
      });
    }
    await persistQueueTasks(this.tasks);
    return this.emitState();
  }

  async deleteTask(id: string): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const removed = this.tasks.find((t) => t.id === id);
    this.tasks = this.tasks.filter((t) => t.id !== id);
    await persistQueueTasks(this.tasks);
    syncChapterOnTaskDelete(removed);
    return this.emitState();
  }

  async clearCompleted(): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    this.tasks = this.tasks.filter((t) => t.status !== 'completed');
    await persistQueueTasks(this.tasks);
    return this.emitState();
  }

  private async patchTask(id: string, patch: Partial<QueueTask>): Promise<void> {
    const found = this.tasks.find((t) => t.id === id);
    if (!found) return;
    Object.assign(found, patch);
    await persistQueueTasks(this.tasks);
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
