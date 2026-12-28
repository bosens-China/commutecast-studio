import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ensureAppDirs, ensureJobDir, getCommuteCastHome } from './config.ts';
import type {
  ChapterTargetMinutes,
  PodcastMode,
  QueuePriority,
  QueueTask,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
} from './types.ts';
import { sanitizeUploadExt } from './urlSecurity.ts';
import { extractYouTubeVideoId } from './windowing.ts';

export interface SharedEnqueueOptions {
  priority?: QueuePriority;
  presetId?: string;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  customNote?: string;
  ttsEngine?: TtsEngine;
  autoStart?: boolean;
}

export interface BranchEnqueueOptions {
  parentEpisodeId?: string;
  groupId: string;
  title: string;
  originalTitle?: string;
  sourceUrl?: string;
  sourceAuthor?: string;
  coverPath?: string;
  coverUrl?: string;
  outline?: string[];
  segments: ScriptSegment[];
  speakerBindings: SpeakerBinding[];
  ttsEngine?: TtsEngine;
  branchLabel?: string;
  autoStart?: boolean;
}

const PRIORITY_RANK: Record<QueuePriority, number> = { high: 0, normal: 1, low: 2 };
export const getQueueFilePath = () => path.join(getCommuteCastHome(), 'queue.json');

export function sortQueueTasks(tasks: QueueTask[]): QueueTask[] {
  return [...tasks].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.order - b.order
  );
}

export function pickNextQueuedTask(tasks: QueueTask[]): QueueTask | null {
  return sortQueueTasks(tasks.filter((t) => t.status === 'queued'))[0] ?? null;
}

export async function saveQueueAudioFile(
  taskId: string,
  file: File,
  baseName: string
): Promise<{ dest: string; name: string }> {
  const jobDir = await ensureJobDir(`qaudio-${taskId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`);
  const ext = sanitizeUploadExt(file.name, '.mp3');
  const dest = path.join(jobDir, `${baseName}${ext}`);
  await pipeline(
    Readable.fromWeb(file.stream() as unknown as NodeWebReadableStream),
    createWriteStream(dest)
  );
  return { dest, name: file.name || `${baseName}${ext}` };
}

export function makeQueueTaskId(): string {
  return `q-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function createQueueTask(
  tasks: QueueTask[],
  overrides: Partial<QueueTask> & Pick<QueueTask, 'kind' | 'title'>
): QueueTask {
  return {
    id: makeQueueTaskId(),
    url: '',
    videoId: '',
    priority: 'normal',
    order: tasks.reduce((max, t) => Math.max(max, t.order), 0) + 1,
    presetId: 'multi-commute-refined',
    mode: 'auto',
    customNote: '',
    status: 'queued',
    stage: 'idle',
    stageMessage: '等待后端队列调度',
    progressPct: 0,
    attempts: 0,
    createdAt: Date.now(),
    ...overrides,
  };
}

export async function persistQueueTasks(tasks: QueueTask[]): Promise<void> {
  await ensureAppDirs();
  await fs.writeFile(getQueueFilePath(), JSON.stringify(tasks, null, 2), 'utf8');
}

export async function loadQueueTasksFromDisk(filePath: string): Promise<{
  tasks: QueueTask[];
  recovered: boolean;
}> {
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, 'utf8')) as unknown;
    if (Array.isArray(parsed)) {
      let recovered = false;
      const tasks = (parsed as QueueTask[]).map((task) => {
        if (task.status !== 'running') return task;
        recovered = true;
        return {
          ...task,
          status: 'queued' as const,
          stage: 'idle' as const,
          stageMessage: '服务重启后已自动恢复到排队队列',
          progressPct: 0,
        };
      });
      return { tasks, recovered };
    }
  } catch {
    // No queue file yet
  }
  return { tasks: [], recovered: false };
}

export function buildYouTubeBatchTasks(
  existingTasks: QueueTask[],
  params: SharedEnqueueOptions & { urls?: string[]; rawText?: string }
): {
  added: QueueTask[];
  duplicateCount: number;
  invalidLines: string[];
} {
  const rawLines = [
    ...(params.urls ?? []),
    ...(params.rawText ? params.rawText.split(/\r?\n/) : []),
  ]
    .map((line) => line.trim())
    .filter(Boolean);

  const existingVideoIds = new Set(
    existingTasks
      .filter((t) => (t.status === 'queued' || t.status === 'running') && t.videoId)
      .map((t) => t.videoId)
  );
  const seenInBatch = new Set<string>();
  let duplicateCount = 0;
  const invalidLines: string[] = [];
  const added: QueueTask[] = [];
  let maxOrder = existingTasks.reduce((max, t) => Math.max(max, t.order), 0);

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
    added.push(
      createQueueTask(existingTasks, {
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
      })
    );
  }

  return { added, duplicateCount, invalidLines };
}
