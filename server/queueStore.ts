import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ensureJobDir, getCommuteCastHome } from './config.ts';
import { getDb, runInTransaction } from './db/database.ts';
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
  dualTtsCompare?: boolean;
  cloneSourceSpeaker?: boolean;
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
  allowDuplicateVoices?: boolean;
  pronunciationHints?: Array<{ term: string; spoken: string }>;
  autoStart?: boolean;
}

interface QueueTaskRow {
  id: string;
  kind: QueueTask['kind'] | null;
  url: string;
  video_id: string;
  title: string;
  original_title: string | null;
  cover_path: string | null;
  cover_url: string | null;
  group_id: string | null;
  branch_label: string | null;
  parent_episode_id: string | null;
  project_id: string | null;
  raw_input_text: string | null;
  skip_rewrite: number;
  target_chapter_minutes: number | null;
  branch_payload_json: string | null;
  chapter_payload_json: string | null;
  author: string | null;
  video_description: string | null;
  priority: QueuePriority;
  sort_order: number;
  preset_id: string;
  mode: PodcastMode | null;
  custom_note: string;
  tts_engine: string | null;
  dual_tts_compare?: number;
  clone_source_speaker?: number;
  status: QueueTask['status'];
  stage: QueueTask['stage'];
  stage_message: string;
  progress_pct: number;
  attempts: number;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  error_message: string | null;
  episode_id: string | null;
  duration_sec: number | null;
  char_count: number | null;
  attached_audio_path: string | null;
  attached_audio_name: string | null;
}

function safeParseJson<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function mapQueueTaskRow(row: QueueTaskRow): QueueTask {
  const branchPayload = safeParseJson<QueueTask['branchPayload']>(row.branch_payload_json);
  const chapterPayload = safeParseJson<QueueTask['chapterPayload']>(row.chapter_payload_json);
  return {
    id: row.id,
    ...(row.kind ? { kind: row.kind } : {}),
    url: row.url,
    videoId: row.video_id,
    title: row.title,
    ...(row.original_title ? { originalTitle: row.original_title } : {}),
    ...(row.cover_path ? { coverPath: row.cover_path } : {}),
    ...(row.cover_url ? { coverUrl: row.cover_url } : {}),
    ...(row.group_id ? { groupId: row.group_id } : {}),
    ...(row.branch_label ? { branchLabel: row.branch_label } : {}),
    ...(row.parent_episode_id ? { parentEpisodeId: row.parent_episode_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    ...(row.raw_input_text !== null ? { rawInputText: row.raw_input_text } : {}),
    ...(row.skip_rewrite ? { skipRewrite: true } : {}),
    ...(row.target_chapter_minutes
      ? { targetChapterMinutes: row.target_chapter_minutes as ChapterTargetMinutes }
      : {}),
    ...(branchPayload ? { branchPayload } : {}),
    ...(chapterPayload ? { chapterPayload } : {}),
    ...(row.author ? { author: row.author } : {}),
    ...(row.video_description ? { videoDescription: row.video_description } : {}),
    priority: row.priority,
    order: Number(row.sort_order),
    presetId: row.preset_id,
    ...(row.mode ? { mode: row.mode } : {}),
    customNote: row.custom_note,
    ...(row.tts_engine ? { ttsEngine: row.tts_engine === 'local' ? 'local' : 'gemini' } : {}),
    ...(row.dual_tts_compare ? { dualTtsCompare: true } : {}),
    ...(row.clone_source_speaker ? { cloneSourceSpeaker: true } : {}),
    status: row.status,
    stage: row.stage,
    stageMessage: row.stage_message,
    progressPct: Number(row.progress_pct),
    attempts: Number(row.attempts),
    createdAt: Number(row.created_at),
    ...(row.started_at !== null ? { startedAt: Number(row.started_at) } : {}),
    ...(row.completed_at !== null ? { completedAt: Number(row.completed_at) } : {}),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.episode_id ? { episodeId: row.episode_id } : {}),
    ...(row.duration_sec !== null ? { durationSec: Number(row.duration_sec) } : {}),
    ...(row.char_count !== null ? { charCount: Number(row.char_count) } : {}),
    ...(row.attached_audio_path ? { attachedAudioPath: row.attached_audio_path } : {}),
    ...(row.attached_audio_name ? { attachedAudioName: row.attached_audio_name } : {}),
  };
}

const PRIORITY_RANK: Record<QueuePriority, number> = { high: 0, normal: 1, low: 2 };
export const getQueueFilePath = () => path.join(getCommuteCastHome(), 'commutecast.db');
export const sortQueueTasks = (tasks: QueueTask[]) =>
  [...tasks].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.order - b.order
  );
export const pickNextQueuedTask = (tasks: QueueTask[]) =>
  sortQueueTasks(tasks.filter((t) => t.status === 'queued'))[0] ?? null;
export const makeQueueTaskId = () =>
  `q-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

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

export function createBranchQueueTask(
  tasks: QueueTask[],
  options: BranchEnqueueOptions,
  safeCoverPath?: string
): QueueTask {
  return createQueueTask(tasks, {
    kind: 'branch',
    priority: 'high',
    presetId: 'branch',
    url: options.sourceUrl?.trim() || '',
    title: options.title.trim() || '新分支版本',
    originalTitle: options.originalTitle?.trim() || undefined,
    coverPath: safeCoverPath,
    coverUrl: options.coverUrl?.trim() || undefined,
    groupId: options.groupId.trim(),
    parentEpisodeId: options.parentEpisodeId?.trim() || undefined,
    branchLabel: options.branchLabel?.trim() || undefined,
    author: options.sourceAuthor?.trim() || undefined,
    ttsEngine: options.ttsEngine,
    stageMessage: '等待后台合成新分支版本',
    branchPayload: {
      outline: options.outline ?? [],
      segments: options.segments,
      speakerBindings: options.speakerBindings,
      sourceAuthor: options.sourceAuthor?.trim() || undefined,
      sourceUrl: options.sourceUrl?.trim() || undefined,
      ...(options.allowDuplicateVoices ? { allowDuplicateVoices: true } : {}),
      ...(options.pronunciationHints?.length
        ? { pronunciationHints: options.pronunciationHints }
        : {}),
    },
  });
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
  const db = getDb();
  runInTransaction(db, () => {
    db.prepare('DELETE FROM queue_tasks').run();
    const insert = db.prepare(
      `INSERT INTO queue_tasks (id, kind, url, video_id, title, original_title, cover_path, cover_url, group_id, branch_label, parent_episode_id, project_id, raw_input_text, skip_rewrite, target_chapter_minutes, branch_payload_json, chapter_payload_json, author, video_description, priority, sort_order, preset_id, mode, custom_note, tts_engine, dual_tts_compare, clone_source_speaker, status, stage, stage_message, progress_pct, attempts, created_at, started_at, completed_at, error_message, episode_id, duration_sec, char_count, attached_audio_path, attached_audio_name) VALUES (${Array(41).fill('?').join(',')})`
    );
    for (const t of tasks) {
      const vals = [
        t.id,
        t.kind ?? null,
        t.url,
        t.videoId,
        t.title,
        t.originalTitle ?? null,
        t.coverPath ?? null,
        t.coverUrl ?? null,
        t.groupId ?? null,
        t.branchLabel ?? null,
        t.parentEpisodeId ?? null,
        t.projectId ?? null,
        t.rawInputText ?? null,
        t.skipRewrite ? 1 : 0,
        t.targetChapterMinutes ?? null,
        t.branchPayload ? JSON.stringify(t.branchPayload) : null,
        t.chapterPayload ? JSON.stringify(t.chapterPayload) : null,
        t.author ?? null,
        t.videoDescription ?? null,
        t.priority,
        t.order,
        t.presetId,
        t.mode ?? null,
        t.customNote,
        t.ttsEngine ?? null,
        t.dualTtsCompare ? 1 : 0,
        t.cloneSourceSpeaker ? 1 : 0,
        t.status,
        t.stage,
        t.stageMessage,
        t.progressPct,
        t.attempts,
        t.createdAt,
        t.startedAt ?? null,
        t.completedAt ?? null,
        t.errorMessage ?? null,
        t.episodeId ?? null,
        t.durationSec ?? null,
        t.charCount ?? null,
        t.attachedAudioPath ?? null,
        t.attachedAudioName ?? null,
      ];
      insert.run(...vals);
    }
  });
}

export async function loadQueueTasksFromDisk(_filePath: string): Promise<{
  tasks: QueueTask[];
  recovered: boolean;
}> {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM queue_tasks ORDER BY sort_order ASC, created_at ASC')
    .all() as unknown as QueueTaskRow[];
  let recovered = false;
  const recoveredChapters: Array<{ chapterId: string; taskId: string; projectId: string }> = [];
  const tasks = rows.map(mapQueueTaskRow).map((task) => {
    if (task.status !== 'running') return task;
    recovered = true;
    if (task.kind === 'chapter' && task.chapterPayload?.chapterId) {
      recoveredChapters.push({
        chapterId: task.chapterPayload.chapterId,
        taskId: task.id,
        projectId: task.chapterPayload.projectId,
      });
    }
    return {
      ...task,
      status: 'queued' as const,
      stage: 'idle' as const,
      stageMessage: '服务重启后已自动恢复到排队队列',
      progressPct: 0,
    };
  });

  if (recoveredChapters.length > 0) {
    const now = Date.now();
    runInTransaction(db, () => {
      const resetChapter = db.prepare(
        "UPDATE project_chapters SET status = 'queued', queue_task_id = ?, updated_at = ? WHERE id = ? AND status = 'running'"
      );
      const touchProject = db.prepare('UPDATE source_projects SET updated_at = ? WHERE id = ?');
      for (const ch of recoveredChapters) {
        const res = resetChapter.run(ch.taskId, now, ch.chapterId);
        if (Number(res.changes) > 0) touchProject.run(now, ch.projectId);
      }
    });
  }

  return { tasks, recovered };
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
        ...(params.dualTtsCompare ? { dualTtsCompare: true } : {}),
        ...(params.cloneSourceSpeaker ? { cloneSourceSpeaker: true } : {}),
      })
    );
  }

  return { added, duplicateCount, invalidLines };
}
