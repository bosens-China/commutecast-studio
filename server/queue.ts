import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ensureAppDirs, ensureJobDir, getCommuteCastHome } from './config.ts';
import { resolveSafeCoverPath } from './covers.ts';
import { runQueuedPodcastTask } from './queueRunner.ts';
import type {
  ChapterTargetMinutes, PodcastMode, QueuePriority, QueueStateResponse,
  QueueTask, ScriptSegment, SpeakerBinding, TtsEngine,
} from './types.ts';
import { sanitizeUploadExt } from './urlSecurity.ts';
import { extractYouTubeVideoId } from './windowing.ts';
import { wsHub } from './ws.ts';

interface SharedEnqueueOptions {
  priority?: QueuePriority; presetId?: string; mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes; customNote?: string; ttsEngine?: TtsEngine; autoStart?: boolean;
}

interface BranchEnqueueOptions {
  parentEpisodeId?: string; groupId: string; title: string; originalTitle?: string;
  sourceUrl?: string; sourceAuthor?: string; coverPath?: string; coverUrl?: string;
  outline?: string[]; segments: ScriptSegment[]; speakerBindings: SpeakerBinding[];
  ttsEngine?: TtsEngine; branchLabel?: string; autoStart?: boolean;
}

const PRIORITY_RANK: Record<QueuePriority, number> = { high: 0, normal: 1, low: 2 };
const getQueueFilePath = () => path.join(getCommuteCastHome(), 'queue.json');

function sortQueueTasks(tasks: QueueTask[]): QueueTask[] {
  return [...tasks].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.order - b.order);
}

export function pickNextQueuedTask(tasks: QueueTask[]): QueueTask | null {
  return sortQueueTasks(tasks.filter((t) => t.status === 'queued'))[0] ?? null;
}

async function saveQueueAudioFile(taskId: string, file: File, baseName: string): Promise<{ dest: string; name: string }> {
  const jobDir = await ensureJobDir(`qaudio-${taskId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`);
  const ext = sanitizeUploadExt(file.name, '.mp3');
  const dest = path.join(jobDir, `${baseName}${ext}`);
  await pipeline(Readable.fromWeb(file.stream() as unknown as NodeWebReadableStream), createWriteStream(dest));
  return { dest, name: file.name || `${baseName}${ext}` };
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
    if (this.loadPromise && this.loadPromisePath === filePath) return this.loadPromise;

    const loadTask = (async () => {
      this.running = false;
      this.paused = false;
      this.activeTaskId = null;
      this.cancelRequested = false;
      try {
        const parsed = JSON.parse(await fs.readFile(filePath, 'utf8')) as unknown;
        if (Array.isArray(parsed)) {
          let recovered = false;
          this.tasks = (parsed as QueueTask[]).map((task) => {
            if (task.status !== 'running') return task;
            recovered = true;
            return { ...task, status: 'queued', stage: 'idle', stageMessage: '服务重启后已自动恢复到排队队列', progressPct: 0 };
          });
          if (recovered) await this.persist();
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
      if (this.loadPromise === loadTask) this.loadPromise = null;
    }
  }

  private async persist(): Promise<void> {
    await ensureAppDirs();
    await fs.writeFile(getQueueFilePath(), JSON.stringify(this.tasks, null, 2), 'utf8');
  }

  private snapshot(): QueueStateResponse {
    return { running: this.running, paused: this.paused, activeTaskId: this.activeTaskId, tasks: [...this.tasks] };
  }

  private emitState(): QueueStateResponse {
    const state = this.snapshot();
    wsHub.emitQueueUpdated(state);
    return state;
  }

  private nextOrder(): number {
    return this.tasks.reduce((max, t) => Math.max(max, t.order), 0) + 1;
  }

  private makeTaskId(): string {
    return `q-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  }

  private createTask(overrides: Partial<QueueTask> & Pick<QueueTask, 'kind' | 'title'>): QueueTask {
    return {
      id: this.makeTaskId(), url: '', videoId: '', priority: 'normal', order: this.nextOrder(),
      presetId: 'multi-commute-refined', mode: 'auto', customNote: '', status: 'queued',
      stage: 'idle', stageMessage: '等待后端队列调度', progressPct: 0, attempts: 0, createdAt: Date.now(),
      ...overrides,
    };
  }

  private async enqueueSingleTask(task: QueueTask, autoStart?: boolean): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    this.tasks.push(task);
    await this.persist();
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

  async addTasks(
    params: SharedEnqueueOptions & { urls?: string[]; rawText?: string }
  ): Promise<{ added: QueueTask[]; duplicateCount: number; invalidLines: string[]; state: QueueStateResponse }> {
    await this.ensureLoaded();
    const rawLines = [...(params.urls ?? []), ...(params.rawText ? params.rawText.split(/\r?\n/) : [])]
      .map((line) => line.trim())
      .filter(Boolean);

    const existingVideoIds = new Set(
      this.tasks.filter((t) => (t.status === 'queued' || t.status === 'running') && t.videoId).map((t) => t.videoId)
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
      const task = this.createTask({
        kind: 'youtube',
        url: `https://www.youtube.com/watch?v=${videoId}`,
        videoId,
        title: `YouTube 视频 (${videoId})`,
        priority: params.priority ?? 'normal',
        order: maxOrder,
        presetId: params.presetId || 'multi-commute-refined',
        mode: params.mode ?? 'auto',
        targetChapterMinutes: params.targetChapterMinutes,
        customNote: (params.customNote || '').trim(),
        ttsEngine: params.ttsEngine,
      });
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

  async addAudioTask(file: File, options?: SharedEnqueueOptions & { title?: string }): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    const id = this.makeTaskId();
    const saved = await saveQueueAudioFile(id, file, 'source');
    const fallbackTitle = (file.name || '').replace(/\.[^.]+$/, '').trim() || '本地音视频';
    return this.enqueueSingleTask(this.createTask({
      id, kind: 'audio', title: options?.title?.trim() || fallbackTitle,
      priority: options?.priority ?? 'normal', presetId: options?.presetId || 'multi-commute-refined',
      mode: options?.mode ?? 'auto', targetChapterMinutes: options?.targetChapterMinutes,
      customNote: (options?.customNote || '').trim(), ttsEngine: options?.ttsEngine,
      stageMessage: `已接收音频 ${saved.name}，等待后台转写`, attachedAudioPath: saved.dest, attachedAudioName: saved.name,
    }), options?.autoStart);
  }

  async addTextTask(
    options: SharedEnqueueOptions & { title?: string; rawText: string; skipRewrite?: boolean }
  ): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    const rawInputText = options.rawText.trim();
    if (!rawInputText) throw new Error('请输入要转播客的文本或脚本内容。');
    return this.enqueueSingleTask(this.createTask({
      kind: 'text', title: options.title?.trim() || '粘贴文本播客', rawInputText,
      skipRewrite: Boolean(options.skipRewrite), charCount: rawInputText.length,
      priority: options.priority ?? 'normal', presetId: options.presetId || 'multi-commute-refined',
      mode: options.mode ?? 'auto', targetChapterMinutes: options.targetChapterMinutes,
      customNote: (options.customNote || '').trim(), ttsEngine: options.ttsEngine,
      stageMessage: options.skipRewrite ? '等待直接语音合成' : '等待 AI 改写与语音合成',
    }), options.autoStart);
  }

  async addBranchTask(options: BranchEnqueueOptions): Promise<{ task: QueueTask; state: QueueStateResponse }> {
    await this.ensureLoaded();
    if (!options.segments || options.segments.length === 0) throw new Error('分支脚本至少需要 1 条台词片段。');
    return this.enqueueSingleTask(this.createTask({
      kind: 'branch', priority: 'high', presetId: 'branch', url: options.sourceUrl?.trim() || '',
      title: options.title.trim() || '新分支版本', originalTitle: options.originalTitle?.trim() || undefined,
      coverPath: resolveSafeCoverPath(options.coverPath), coverUrl: options.coverUrl?.trim() || undefined,
      groupId: options.groupId.trim(), parentEpisodeId: options.parentEpisodeId?.trim() || undefined,
      branchLabel: options.branchLabel?.trim() || undefined, author: options.sourceAuthor?.trim() || undefined,
      ttsEngine: options.ttsEngine, stageMessage: '等待后台合成新分支版本',
      branchPayload: {
        outline: options.outline ?? [], segments: options.segments, speakerBindings: options.speakerBindings,
        sourceAuthor: options.sourceAuthor?.trim() || undefined, sourceUrl: options.sourceUrl?.trim() || undefined,
      },
    }), options.autoStart);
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
      await this.patchTask(this.activeTaskId, { status: 'failed', stage: 'idle', stageMessage: '已由用户手动中止', errorMessage: '任务已手动取消' });
    }
    return this.emitState();
  }

  async updateTask(
    id: string,
    patch: { priority?: QueuePriority; direction?: 'up' | 'down'; promoteToTop?: boolean; presetId?: string; customNote?: string }
  ): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const target = this.tasks.find((t) => t.id === id);
    if (!target) throw new Error('未找到对应的队列任务。');
    if (patch.priority) target.priority = patch.priority;
    if (patch.presetId) target.presetId = patch.presetId;
    if (typeof patch.customNote === 'string') target.customNote = patch.customNote;

    if (patch.promoteToTop) {
      target.order = this.tasks.reduce((min, t) => (t.id === id ? min : Math.min(min, t.order)), target.order) - 1;
    } else if (patch.direction) {
      const siblings = sortQueueTasks(this.tasks.filter((t) => t.status === 'queued' && t.priority === target.priority));
      const idx = siblings.findIndex((t) => t.id === id);
      const swapIdx = patch.direction === 'up' ? idx - 1 : idx + 1;
      if (idx >= 0 && swapIdx >= 0 && swapIdx < siblings.length) {
        [siblings[idx].order, siblings[swapIdx].order] = [siblings[swapIdx].order, siblings[idx].order];
      }
    }
    await this.persist();
    return this.emitState();
  }

  async retryTask(id: string): Promise<QueueStateResponse> {
    await this.ensureLoaded();
    const targets = id === 'all-failed' ? this.tasks.filter((t) => t.status === 'failed') : this.tasks.filter((t) => t.id === id);
    if (id !== 'all-failed' && targets.length === 0) throw new Error('未找到对应的队列任务。');
    for (const task of targets) {
      Object.assign(task, { status: 'queued', stage: 'idle', stageMessage: '已重新加入队列等待重试', progressPct: 0, errorMessage: undefined });
    }
    await this.persist();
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
      Object.assign(target, { status: 'queued', stage: 'idle', errorMessage: undefined, stageMessage: `已附加音频 ${saved.name}，等待转写` });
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
        await runQueuedPodcastTask({ task: next, patchTask: (id, patch) => this.patchTask(id, patch), isCancelled: () => this.cancelRequested });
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
