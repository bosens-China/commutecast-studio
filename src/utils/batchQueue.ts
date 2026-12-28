import type { BatchTask, TaskPriority } from '../types';
import { extractYouTubeVideoId } from './podcastPipeline';

const BATCH_QUEUE_KEY = 'commutecast.batchQueue.v1';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高优先级',
  normal: '普通',
  low: '低优先级',
};

export interface ParsedBatchUrls {
  validItems: Array<{ url: string; videoId: string }>;
  duplicateCount: number;
  invalidLines: string[];
}

/**
 * Parses multi-line pasted text into deduplicated valid YouTube links,
 * also tracking duplicate URLs and invalid non-empty lines for transparent UI feedback.
 */
export function parseBatchInput(
  rawText: string,
  existingVideoIds: Set<string> = new Set()
): ParsedBatchUrls {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const validItems: Array<{ url: string; videoId: string }> = [];
  const invalidLines: string[] = [];
  const seenIds = new Set<string>(existingVideoIds);
  let duplicateCount = 0;

  for (const line of lines) {
    // Allow users to paste lines that contain a URL alongside a note/title
    const urlMatch = line.match(/https?:\/\/[^\s]+/i);
    const candidate = urlMatch ? urlMatch[0].replace(/[),.;，。；]+$/, '') : line;
    const videoId = extractYouTubeVideoId(candidate);
    if (!videoId) {
      invalidLines.push(line);
      continue;
    }
    if (seenIds.has(videoId)) {
      duplicateCount++;
      continue;
    }
    seenIds.add(videoId);
    validItems.push({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
    });
  }

  return { validItems, duplicateCount, invalidLines };
}

/**
 * Orders tasks for display & scheduling:
 * 1. Running task always on top
 * 2. Queued tasks sorted by priority (high -> normal -> low), then manual order ascending
 * 3. Failed tasks next (most recently updated first)
 * 4. Completed tasks last (most recently completed first)
 */
export function sortTasksForDisplay(tasks: BatchTask[]): BatchTask[] {
  const statusRank: Record<BatchTask['status'], number> = {
    running: 0,
    queued: 1,
    failed: 2,
    completed: 3,
  };

  return [...tasks].sort((a, b) => {
    const sr = statusRank[a.status] - statusRank[b.status];
    if (sr !== 0) return sr;

    if (a.status === 'queued' && b.status === 'queued') {
      const pr = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
      if (pr !== 0) return pr;
      return a.order - b.order;
    }

    if (a.status === 'completed' && b.status === 'completed') {
      return (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt);
    }

    return b.createdAt - a.createdAt;
  });
}

/**
 * Picks the single next queued task according to strict priority scheduling
 * (high > normal > low) with ascending manual order tie-breaker.
 */
export function pickNextQueuedTask(tasks: BatchTask[]): BatchTask | null {
  const queued = tasks.filter((t) => t.status === 'queued');
  if (queued.length === 0) return null;

  queued.sort((a, b) => {
    const pr = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
    if (pr !== 0) return pr;
    return a.order - b.order;
  });

  return queued[0] ?? null;
}

/**
 * Promotes a queued task to high priority and places it ahead of all existing orders.
 */
export function promoteTaskToTop(tasks: BatchTask[], taskId: string): BatchTask[] {
  const minOrder = tasks.reduce((min, t) => Math.min(min, t.order), 0);
  return tasks.map((t) =>
    t.id === taskId
      ? {
          ...t,
          priority: 'high',
          order: minOrder - 1,
        }
      : t
  );
}

/**
 * Updates a task's priority without losing its relative queue position within that tier.
 */
export function setTaskPriority(
  tasks: BatchTask[],
  taskId: string,
  priority: TaskPriority
): BatchTask[] {
  return tasks.map((t) => (t.id === taskId ? { ...t, priority } : t));
}

/**
 * Moves a queued task up or down within its same priority tier.
 */
export function reorderQueuedTask(
  tasks: BatchTask[],
  taskId: string,
  direction: 'up' | 'down'
): BatchTask[] {
  const target = tasks.find((t) => t.id === taskId);
  if (!target || target.status !== 'queued') return tasks;

  const sameTier = tasks
    .filter((t) => t.status === 'queued' && t.priority === target.priority)
    .sort((a, b) => a.order - b.order);

  const idx = sameTier.findIndex((t) => t.id === taskId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= sameTier.length) return tasks;

  const neighbor = sameTier[swapIdx];
  const targetOrder = target.order;
  const neighborOrder = neighbor.order;

  return tasks.map((t) => {
    if (t.id === target.id) return { ...t, order: neighborOrder };
    if (t.id === neighbor.id) return { ...t, order: targetOrder };
    return t;
  });
}

/**
 * Re-queues a single failed (or completed) task so it can be restarted cleanly.
 */
export function restartTask(tasks: BatchTask[], taskId: string): BatchTask[] {
  return tasks.map((t) =>
    t.id === taskId
      ? {
          ...t,
          status: 'queued',
          stage: 'idle',
          stageMessage: '等待重新调度执行',
          progressPct: 0,
          errorMessage: undefined,
        }
      : t
  );
}

/**
 * Re-queues all currently failed tasks at once.
 */
export function restartAllFailedTasks(tasks: BatchTask[]): BatchTask[] {
  return tasks.map((t) =>
    t.status === 'failed'
      ? {
          ...t,
          status: 'queued',
          stage: 'idle',
          stageMessage: '等待批量重启',
          progressPct: 0,
          errorMessage: undefined,
        }
      : t
  );
}

/**
 * On page reload, any task previously left in 'running' state is marked as recoverable 'failed'
 * so the queue never gets stuck in a phantom running state.
 */
export function recoverInterruptedTasks(tasks: BatchTask[]): BatchTask[] {
  return tasks.map((t) =>
    t.status === 'running'
      ? {
          ...t,
          status: 'failed',
          stage: 'idle',
          stageMessage: '任务因页面刷新或关闭而中断',
          errorMessage: '页面刷新导致上次执行中断，点击「重启」即可重新执行。',
        }
      : t
  );
}

export function loadBatchTasks(): BatchTask[] {
  try {
    const raw = localStorage.getItem(BATCH_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BatchTask[];
    if (!Array.isArray(parsed)) return [];
    return recoverInterruptedTasks(parsed);
  } catch {
    return [];
  }
}

export function saveBatchTasks(tasks: BatchTask[]): void {
  try {
    localStorage.setItem(BATCH_QUEUE_KEY, JSON.stringify(tasks));
  } catch {
    // Ignore storage quota errors
  }
}

export function summarizeQueueCounts(tasks: BatchTask[]): {
  total: number;
  running: number;
  queued: number;
  completed: number;
  failed: number;
} {
  let running = 0;
  let queued = 0;
  let completed = 0;
  let failed = 0;
  for (const t of tasks) {
    if (t.status === 'running') running++;
    else if (t.status === 'queued') queued++;
    else if (t.status === 'completed') completed++;
    else if (t.status === 'failed') failed++;
  }
  return { total: tasks.length, running, queued, completed, failed };
}
