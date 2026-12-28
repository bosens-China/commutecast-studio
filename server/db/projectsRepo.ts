import crypto from 'node:crypto';
import type {
  ChapterStatus,
  ChapterTargetMinutes,
  PodcastMode,
  ProjectChapter,
  ProjectStatus,
  SourceProjectDetail,
  SourceProjectSummary,
} from '../types.ts';
import { getDb, runInTransaction } from './database.ts';

interface ProjectSummaryRow {
  id: string;
  source_type: 'youtube' | 'audio' | 'text';
  video_id: string | null;
  source_url: string;
  title: string;
  original_title: string | null;
  author: string | null;
  description: string | null;
  cover_path: string | null;
  cover_url: string | null;
  duration_sec: number;
  char_count: number;
  language: string | null;
  source_job_id: string;
  status: ProjectStatus;
  error_message: string | null;
  target_chapter_minutes: number | null;
  created_at: number;
  updated_at: number;
  chapter_count: number;
  completed_chapter_count: number;
  queued_chapter_count: number;
}

interface ChapterRow {
  id: string;
  project_id: string;
  chapter_index: number;
  title: string;
  start_sec: number;
  end_sec: number;
  time_range: string;
  summary: string | null;
  outline_json: string;
  suggested_mode: PodcastMode | null;
  estimated_minutes: number | null;
  status: ChapterStatus;
  episode_id: string | null;
  queue_task_id: string | null;
  error_message: string | null;
  draft_script_json: string | null;
  created_at: number;
  updated_at: number;
}

const PROJECT_SUMMARY_SELECT = `
  SELECT p.*,
    COUNT(c.id) AS chapter_count,
    COALESCE(SUM(CASE WHEN c.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_chapter_count,
    COALESCE(SUM(CASE WHEN c.status IN ('queued', 'running') THEN 1 ELSE 0 END), 0) AS queued_chapter_count
  FROM source_projects p
  LEFT JOIN project_chapters c ON c.project_id = p.id
`;

function mapProjectSummary(r: ProjectSummaryRow): SourceProjectSummary {
  return {
    id: r.id,
    sourceType: r.source_type,
    sourceUrl: r.source_url,
    ...(r.video_id ? { videoId: r.video_id } : {}),
    sourceJobId: r.source_job_id,
    title: r.title,
    ...(r.original_title ? { originalTitle: r.original_title } : {}),
    ...(r.author ? { author: r.author } : {}),
    ...(r.description ? { description: r.description } : {}),
    ...(r.cover_path ? { coverPath: r.cover_path } : {}),
    ...(r.cover_url ? { coverUrl: r.cover_url } : {}),
    durationSec: Number(r.duration_sec ?? 0),
    charCount: Number(r.char_count ?? 0),
    ...(r.language ? { language: r.language } : {}),
    status: r.status,
    ...(r.target_chapter_minutes
      ? { targetChapterMinutes: r.target_chapter_minutes as ChapterTargetMinutes }
      : {}),
    ...(r.error_message ? { errorMessage: r.error_message } : {}),
    chapterCount: Number(r.chapter_count ?? 0),
    completedChapterCount: Number(r.completed_chapter_count ?? 0),
    queuedChapterCount: Number(r.queued_chapter_count ?? 0),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function parseOutline(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function mapChapter(r: ChapterRow): ProjectChapter {
  return {
    id: r.id,
    projectId: r.project_id,
    chapterIndex: Number(r.chapter_index),
    title: r.title,
    startSec: Number(r.start_sec),
    endSec: Number(r.end_sec),
    timeRange: r.time_range,
    ...(r.summary ? { summary: r.summary } : {}),
    outline: parseOutline(r.outline_json),
    ...(r.suggested_mode ? { suggestedMode: r.suggested_mode } : {}),
    ...(r.estimated_minutes !== null && r.estimated_minutes !== undefined
      ? { estimatedMinutes: Number(r.estimated_minutes) }
      : {}),
    status: r.status,
    ...(r.episode_id ? { episodeId: r.episode_id } : {}),
    ...(r.queue_task_id ? { queueTaskId: r.queue_task_id } : {}),
    ...(r.error_message ? { errorMessage: r.error_message } : {}),
    ...(r.draft_script_json ? { draftScriptJson: r.draft_script_json } : {}),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function listChaptersForProject(projectId: string): ProjectChapter[] {
  const rows = getDb()
    .prepare(
      'SELECT * FROM project_chapters WHERE project_id = ? ORDER BY chapter_index ASC, created_at ASC'
    )
    .all(projectId) as unknown as ChapterRow[];
  return rows.map(mapChapter);
}

export function listProjects(): SourceProjectSummary[] {
  const rows = getDb()
    .prepare(`${PROJECT_SUMMARY_SELECT} GROUP BY p.id ORDER BY p.updated_at DESC`)
    .all() as unknown as ProjectSummaryRow[];
  return rows.map(mapProjectSummary);
}

export function getProjectById(id: string): SourceProjectDetail | null {
  const row = getDb()
    .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.id = ? GROUP BY p.id`)
    .get(id) as unknown as ProjectSummaryRow | undefined;
  return row ? { ...mapProjectSummary(row), chapters: listChaptersForProject(row.id) } : null;
}

export function getProjectByVideoId(videoId: string): SourceProjectDetail | null {
  const cleanId = videoId.trim();
  if (!cleanId) return null;
  const row = getDb()
    .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.video_id = ? GROUP BY p.id`)
    .get(cleanId) as unknown as ProjectSummaryRow | undefined;
  return row ? { ...mapProjectSummary(row), chapters: listChaptersForProject(row.id) } : null;
}

interface UpsertSourceProjectInput {
  id?: string;
  sourceType?: 'youtube' | 'audio' | 'text';
  videoId?: string;
  sourceUrl: string;
  sourceJobId: string;
  title: string;
  originalTitle?: string;
  author?: string;
  description?: string;
  coverPath?: string;
  coverUrl?: string;
  durationSec: number;
  charCount: number;
  language?: string;
  status?: ProjectStatus;
  targetChapterMinutes?: ChapterTargetMinutes;
  errorMessage?: string;
}

export function upsertSourceProject(input: UpsertSourceProjectInput): SourceProjectDetail {
  const db = getDb();
  const now = Date.now();
  const cleanVideoId = input.videoId?.trim() || null;

  const existing =
    (input.id
      ? (db.prepare('SELECT id FROM source_projects WHERE id = ?').get(input.id) as
          | { id: string }
          | undefined)
      : undefined) ??
    (cleanVideoId
      ? (db.prepare('SELECT id FROM source_projects WHERE video_id = ?').get(cleanVideoId) as
          | { id: string }
          | undefined)
      : undefined);

  const id =
    existing?.id ?? input.id ?? `proj-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

  db.prepare(`
    INSERT INTO source_projects (
      id, source_type, video_id, source_url, title, original_title, author,
      description, cover_path, cover_url, duration_sec, char_count, language,
      source_job_id, status, error_message, target_chapter_minutes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      source_type = excluded.source_type,
      video_id = COALESCE(excluded.video_id, source_projects.video_id),
      source_url = excluded.source_url,
      title = excluded.title,
      original_title = COALESCE(excluded.original_title, source_projects.original_title),
      author = COALESCE(excluded.author, source_projects.author),
      description = COALESCE(excluded.description, source_projects.description),
      cover_path = COALESCE(excluded.cover_path, source_projects.cover_path),
      cover_url = COALESCE(excluded.cover_url, source_projects.cover_url),
      duration_sec = excluded.duration_sec,
      char_count = excluded.char_count,
      language = COALESCE(excluded.language, source_projects.language),
      source_job_id = excluded.source_job_id,
      status = COALESCE(?, source_projects.status),
      target_chapter_minutes = COALESCE(excluded.target_chapter_minutes, source_projects.target_chapter_minutes),
      error_message = excluded.error_message,
      updated_at = excluded.updated_at
  `).run(
    id,
    input.sourceType ?? 'youtube',
    cleanVideoId,
    input.sourceUrl,
    input.title,
    input.originalTitle ?? null,
    input.author ?? null,
    input.description ?? null,
    input.coverPath ?? null,
    input.coverUrl ?? null,
    input.durationSec,
    input.charCount,
    input.language ?? null,
    input.sourceJobId,
    input.status ?? 'extracting',
    input.errorMessage ?? null,
    input.targetChapterMinutes ?? null,
    now,
    now,
    input.status ?? null
  );

  return getProjectById(id)!;
}

export function updateProjectStatus(
  id: string,
  status: ProjectStatus,
  errorMessage?: string | null
): SourceProjectDetail | null {
  const res = getDb()
    .prepare(
      'UPDATE source_projects SET status = ?, error_message = ?, updated_at = ? WHERE id = ?'
    )
    .run(status, errorMessage ?? null, Date.now(), id);
  return Number(res.changes) > 0 ? getProjectById(id) : null;
}

interface ReplaceProjectChapterInput {
  id?: string;
  chapterIndex: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary?: string;
  outline?: string[];
  suggestedMode?: PodcastMode;
  estimatedMinutes?: number;
  status?: ChapterStatus;
  episodeId?: string;
  queueTaskId?: string;
  errorMessage?: string;
  draftScriptJson?: string;
}

export function replaceProjectChapters(
  projectId: string,
  chapters: ReplaceProjectChapterInput[],
  options?: { preserveCompleted?: boolean }
): ProjectChapter[] {
  const db = getDb();
  const now = Date.now();

  runInTransaction(db, () => {
    const completedByIndex = new Map<number, ChapterRow>();
    if (options?.preserveCompleted) {
      const prevRows = db
        .prepare("SELECT * FROM project_chapters WHERE project_id = ? AND status = 'completed'")
        .all(projectId) as unknown as ChapterRow[];
      for (const r of prevRows) completedByIndex.set(Number(r.chapter_index), r);
    }

    db.prepare('DELETE FROM project_chapters WHERE project_id = ?').run(projectId);
    const insert = db.prepare(`
      INSERT INTO project_chapters (
        id, project_id, chapter_index, title, start_sec, end_sec, time_range,
        summary, outline_json, suggested_mode, estimated_minutes, status,
        episode_id, queue_task_id, error_message, draft_script_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ch of chapters) {
      const prev = options?.preserveCompleted ? completedByIndex.get(ch.chapterIndex) : undefined;
      const chapterId =
        ch.id || prev?.id || `ch-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      insert.run(
        chapterId,
        projectId,
        ch.chapterIndex,
        ch.title,
        ch.startSec,
        ch.endSec,
        ch.timeRange,
        ch.summary ?? null,
        JSON.stringify(Array.isArray(ch.outline) ? ch.outline : []),
        ch.suggestedMode ?? null,
        typeof ch.estimatedMinutes === 'number' ? ch.estimatedMinutes : null,
        ch.status ?? (prev ? 'completed' : 'pending'),
        ch.episodeId ?? prev?.episode_id ?? null,
        ch.queueTaskId ?? null,
        ch.errorMessage ?? null,
        ch.draftScriptJson ?? prev?.draft_script_json ?? null,
        prev?.created_at ?? now,
        now
      );
    }
    db.prepare('UPDATE source_projects SET updated_at = ? WHERE id = ?').run(now, projectId);
  });

  return listChaptersForProject(projectId);
}

export function getChapterById(chapterId: string): ProjectChapter | null {
  const row = getDb()
    .prepare('SELECT * FROM project_chapters WHERE id = ?')
    .get(chapterId) as unknown as ChapterRow | undefined;
  return row ? mapChapter(row) : null;
}

export function updateChapterState(
  chapterId: string,
  patch: {
    status?: ChapterStatus;
    episodeId?: string | null;
    queueTaskId?: string | null;
    errorMessage?: string | null;
    draftScriptJson?: string | null;
  }
): ProjectChapter | null {
  const db = getDb();
  const cur = db
    .prepare('SELECT * FROM project_chapters WHERE id = ?')
    .get(chapterId) as unknown as ChapterRow | undefined;
  if (!cur) return null;

  const now = Date.now();
  runInTransaction(db, () => {
    db.prepare(`
      UPDATE project_chapters
      SET status = ?, episode_id = ?, queue_task_id = ?, error_message = ?, draft_script_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.status ?? cur.status,
      patch.episodeId === undefined ? cur.episode_id : patch.episodeId,
      patch.queueTaskId === undefined ? cur.queue_task_id : patch.queueTaskId,
      patch.errorMessage === undefined ? cur.error_message : patch.errorMessage,
      patch.draftScriptJson === undefined ? cur.draft_script_json : patch.draftScriptJson,
      now,
      chapterId
    );
    db.prepare('UPDATE source_projects SET updated_at = ? WHERE id = ?').run(now, cur.project_id);
  });

  return getChapterById(chapterId);
}

export function deleteProject(id: string): boolean {
  const res = getDb().prepare('DELETE FROM source_projects WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function getProtectedJobIds(): Set<string> {
  const rows = getDb()
    .prepare("SELECT DISTINCT source_job_id FROM source_projects WHERE source_job_id != ''")
    .all() as unknown as Array<{ source_job_id: string }>;
  return new Set(rows.map((r) => r.source_job_id));
}
