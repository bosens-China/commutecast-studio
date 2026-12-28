import test from 'node:test';
import assert from 'node:assert/strict';
import type { BatchTask } from '../types';
import {
  parseBatchInput,
  pickNextQueuedTask,
  promoteTaskToTop,
  recoverInterruptedTasks,
  reorderQueuedTask,
  restartAllFailedTasks,
  restartTask,
  setTaskPriority,
  sortTasksForDisplay,
} from './batchQueue';

function makeTask(overrides: Partial<BatchTask>): BatchTask {
  return {
    id: overrides.id ?? 't1',
    url: overrides.url ?? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    videoId: overrides.videoId ?? 'dQw4w9WgXcQ',
    title: overrides.title ?? '测试任务',
    priority: overrides.priority ?? 'normal',
    order: overrides.order ?? 1,
    presetId: 'multi-commute-refined',
    customNote: '',
    status: overrides.status ?? 'queued',
    stage: overrides.stage ?? 'idle',
    stageMessage: '等待调度',
    progressPct: 0,
    attempts: overrides.attempts ?? 0,
    createdAt: overrides.createdAt ?? 1000,
    completedAt: overrides.completedAt,
    errorMessage: overrides.errorMessage,
  };
}

test('parseBatchInput extracts valid YouTube URLs, deduplicates, and reports invalid lines', () => {
  const input = `
    https://www.youtube.com/watch?v=dQw4w9WgXcQ
    分享一个视频 https://youtu.be/abcDEF123_-?t=30
    https://www.youtube.com/watch?v=dQw4w9WgXcQ
    https://evil.example.com/watch?v=12345678901
    不是链接的文本
  `;
  const parsed = parseBatchInput(input);
  assert.equal(parsed.validItems.length, 2);
  assert.equal(parsed.validItems[0].videoId, 'dQw4w9WgXcQ');
  assert.equal(parsed.validItems[1].videoId, 'abcDEF123_-');
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.invalidLines.length, 2);
});

test('pickNextQueuedTask strictly schedules high > normal > low and respects order within tier', () => {
  const tasks: BatchTask[] = [
    makeTask({ id: 'low-1', priority: 'low', order: 1, status: 'queued' }),
    makeTask({ id: 'norm-2', priority: 'normal', order: 2, status: 'queued' }),
    makeTask({ id: 'high-3', priority: 'high', order: 3, status: 'queued' }),
    makeTask({ id: 'high-1', priority: 'high', order: 1, status: 'queued' }),
    makeTask({ id: 'done-0', priority: 'high', order: 0, status: 'completed' }),
  ];

  assert.equal(pickNextQueuedTask(tasks)?.id, 'high-1');

  const promoted = promoteTaskToTop(tasks, 'low-1');
  assert.equal(pickNextQueuedTask(promoted)?.id, 'low-1');
});

test('setTaskPriority and reorderQueuedTask adjust execution order predictably', () => {
  let tasks: BatchTask[] = [
    makeTask({ id: 'a', priority: 'normal', order: 1 }),
    makeTask({ id: 'b', priority: 'normal', order: 2 }),
    makeTask({ id: 'c', priority: 'low', order: 3 }),
  ];

  tasks = reorderQueuedTask(tasks, 'b', 'up');
  assert.equal(pickNextQueuedTask(tasks)?.id, 'b');

  tasks = setTaskPriority(tasks, 'c', 'high');
  assert.equal(pickNextQueuedTask(tasks)?.id, 'c');
});

test('restartTask, restartAllFailedTasks, and recoverInterruptedTasks restore clean queued/failed states', () => {
  const tasks: BatchTask[] = [
    makeTask({ id: 'r1', status: 'running', stage: 'rewriting' }),
    makeTask({ id: 'f1', status: 'failed', errorMessage: '无字幕' }),
    makeTask({ id: 'f2', status: 'failed', errorMessage: '超时' }),
    makeTask({ id: 'c1', status: 'completed', completedAt: 5000 }),
  ];

  const recovered = recoverInterruptedTasks(tasks);
  assert.equal(recovered.find((t) => t.id === 'r1')?.status, 'failed');
  assert.equal(recovered.find((t) => t.id === 'c1')?.status, 'completed');

  const restartedOne = restartTask(recovered, 'f1');
  assert.equal(restartedOne.find((t) => t.id === 'f1')?.status, 'queued');
  assert.equal(restartedOne.find((t) => t.id === 'f1')?.errorMessage, undefined);
  assert.equal(restartedOne.find((t) => t.id === 'f2')?.status, 'failed');

  const restartedAll = restartAllFailedTasks(restartedOne);
  assert.equal(restartedAll.filter((t) => t.status === 'queued').length, 3);
  assert.equal(restartedAll.filter((t) => t.status === 'completed').length, 1);

  const sorted = sortTasksForDisplay(restartedAll);
  assert.equal(sorted[sorted.length - 1].id, 'c1');
});
