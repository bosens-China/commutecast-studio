import { getChapterById, getProjectById, updateChapterState } from '../db/projectsRepo.ts';
import { createQueueTask } from '../queueStore.ts';
import type {
  ChapterTargetMinutes,
  GeminiRewriteModel,
  PodcastMode,
  QueueTask,
  SourceProjectDetail,
  TtsEngine,
} from '../types.ts';
import { wsHub } from '../ws.ts';

const CHAPTER_PREFIX_REGEX = /^第\s*[0-9一二三四五六七八九十百]+\s*章/;

export function formatChapterDisplayTitle(
  seriesTitle: string,
  chapterIndex: number,
  chapterTitle: string,
  padWidth = 2
): string {
  const cleanSeries = seriesTitle.trim();
  const cleanChapter = chapterTitle.trim();
  const numStr = padWidth > 0 ? String(chapterIndex).padStart(padWidth, '0') : String(chapterIndex);
  if (!cleanChapter) {
    return cleanSeries ? `${cleanSeries} · 第${numStr}章` : `第${numStr}章`;
  }
  if (cleanSeries && cleanChapter.startsWith(cleanSeries)) return cleanChapter;
  if (CHAPTER_PREFIX_REGEX.test(cleanChapter)) {
    return cleanSeries ? `${cleanSeries} · ${cleanChapter}` : cleanChapter;
  }
  return cleanSeries
    ? `${cleanSeries} · 第${numStr}章 ${cleanChapter}`
    : `第${numStr}章 ${cleanChapter}`;
}

export interface EnqueueChapterTasksOptions {
  project: SourceProjectDetail;
  chapterIds: string[];
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: GeminiRewriteModel;
  customNote?: string;
  ttsEngine?: TtsEngine;
  dualTtsCompare?: boolean;
  enableSearch?: boolean;
  allowDuplicateVoices?: boolean;
  autoStart?: boolean;
}

export function buildChapterQueueTasks(
  existingTasks: QueueTask[],
  options: EnqueueChapterTasksOptions
): { added: QueueTask[]; queuedTasks: QueueTask[] } {
  const { project } = options;
  const chapterMap = new Map(project.chapters.map((ch) => [ch.id, ch]));
  const added: QueueTask[] = [];
  const queuedTasks: QueueTask[] = [];
  const allTasks = [...existingTasks];

  for (const chapterId of options.chapterIds) {
    const ch = chapterMap.get(chapterId);
    if (!ch) throw new Error(`章节 ${chapterId} 不属于当前项目。`);
    const alreadyActive = allTasks.find(
      (t) =>
        t.kind === 'chapter' &&
        t.chapterPayload?.chapterId === ch.id &&
        (t.status === 'queued' || t.status === 'running')
    );
    if (alreadyActive) {
      queuedTasks.push(alreadyActive);
      continue;
    }

    const task = createQueueTask(allTasks, {
      kind: 'chapter',
      url: project.sourceUrl,
      videoId: project.videoId || '',
      projectId: project.id,
      title: formatChapterDisplayTitle(project.title, ch.chapterIndex, ch.title),
      originalTitle: project.originalTitle,
      coverPath: project.coverPath,
      coverUrl: project.coverUrl,
      author: project.author,
      priority: 'normal',
      presetId: 'long-video-chapter',
      mode: options.mode ?? ch.suggestedMode ?? 'auto',
      targetChapterMinutes: options.targetChapterMinutes ?? project.targetChapterMinutes,
      customNote: (options.customNote || '').trim(),
      ttsEngine: options.ttsEngine,
      ...(options.dualTtsCompare ? { dualTtsCompare: true } : {}),
      stageMessage: `等待按章切片精写：第 ${ch.chapterIndex} 章「${ch.title}」`,
      chapterPayload: {
        projectId: project.id,
        chapterId: ch.id,
        chapterIndex: ch.chapterIndex,
        chapterTitle: ch.title,
        startSec: ch.startSec,
        endSec: ch.endSec,
        model: options.model,
        enableSearch: options.enableSearch,
        ...(options.allowDuplicateVoices ? { allowDuplicateVoices: true } : {}),
      },
    });
    allTasks.push(task);
    added.push(task);
    queuedTasks.push(task);
    updateChapterState(ch.id, { status: 'queued', queueTaskId: task.id, errorMessage: null });
  }

  return { added, queuedTasks };
}

function emitChapterProjectUpdate(projectId: string): void {
  const proj = getProjectById(projectId);
  if (proj) wsHub.emitProjectUpdated(proj);
}

export function syncChapterOnTaskDelete(task: QueueTask | undefined): void {
  const chapterId = task?.kind === 'chapter' ? task.chapterPayload?.chapterId : undefined;
  if (!chapterId) return;
  const ch = getChapterById(chapterId);
  if (!ch) return;
  if (ch.episodeId) {
    updateChapterState(ch.id, { status: 'completed', queueTaskId: null });
  } else {
    updateChapterState(ch.id, { status: 'pending', queueTaskId: null, errorMessage: null });
  }
  emitChapterProjectUpdate(ch.projectId);
}

export function syncChapterOnTaskCancel(task: QueueTask | undefined): void {
  const chapterId = task?.kind === 'chapter' ? task.chapterPayload?.chapterId : undefined;
  if (!chapterId) return;
  const ch = updateChapterState(chapterId, {
    status: 'failed',
    queueTaskId: null,
    errorMessage: '任务已手动取消',
  });
  if (ch) emitChapterProjectUpdate(ch.projectId);
}

export function syncChapterOnTaskRetry(task: QueueTask | undefined): void {
  if (!task || task.kind !== 'chapter' || !task.chapterPayload?.chapterId) return;
  const ch = updateChapterState(task.chapterPayload.chapterId, {
    status: 'queued',
    queueTaskId: task.id,
    errorMessage: null,
  });
  if (ch) emitChapterProjectUpdate(ch.projectId);
}
