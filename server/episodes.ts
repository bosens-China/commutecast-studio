import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { Context } from 'hono';
import { loadConfig } from './config.ts';
import { getDb, runInTransaction } from './db/database.ts';
import { getProjectById } from './db/projectsRepo.ts';
import type {
  EpisodeRecord,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from './types.ts';
import { wsHub } from './ws.ts';

const execFileAsync = promisify(execFile);
const VALID_EPISODE_ID = /^[a-zA-Z0-9_-]{4,64}$/;

interface EpisodeRow {
  id: string;
  title: string;
  original_title: string | null;
  cover_path: string | null;
  cover_url: string | null;
  group_id: string | null;
  branch_label: string | null;
  parent_episode_id: string | null;
  source_job_id: string | null;
  project_id: string | null;
  chapter_id: string | null;
  chapter_index: number | null;
  speaker_bindings_json: string | null;
  source_url: string;
  source_author: string;
  created_at: number;
  duration_sec: number;
  engine_label: string;
  tts_engine: TtsEngine;
  speakers_json: string;
  outline_json: string;
  segments_json: string;
  file_name: string;
  file_path: string;
  audio_mime_type: string;
  byte_size: number;
  audio_url: string;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapEpisodeRow(row: EpisodeRow): EpisodeRecord {
  const speakerBindings = safeParseJson<SpeakerBinding[] | undefined>(
    row.speaker_bindings_json,
    undefined
  );
  return {
    id: row.id,
    title: row.title,
    ...(row.original_title ? { originalTitle: row.original_title } : {}),
    ...(row.cover_path ? { coverPath: row.cover_path } : {}),
    ...(row.cover_url ? { coverUrl: row.cover_url } : {}),
    ...(row.group_id ? { groupId: row.group_id } : {}),
    ...(row.branch_label ? { branchLabel: row.branch_label } : {}),
    ...(row.parent_episode_id ? { parentEpisodeId: row.parent_episode_id } : {}),
    ...(row.source_job_id ? { sourceJobId: row.source_job_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    ...(row.chapter_id ? { chapterId: row.chapter_id } : {}),
    ...(row.chapter_index !== null && row.chapter_index !== undefined
      ? { chapterIndex: Number(row.chapter_index) }
      : {}),
    ...(speakerBindings ? { speakerBindings } : {}),
    sourceUrl: row.source_url,
    sourceAuthor: row.source_author,
    createdAt: Number(row.created_at),
    durationSec: Number(row.duration_sec),
    engineLabel: row.engine_label,
    ttsEngine: row.tts_engine,
    speakers: safeParseJson<string[]>(row.speakers_json, []),
    outline: safeParseJson<string[]>(row.outline_json, []),
    segments: safeParseJson<ScriptSegment[]>(row.segments_json, []),
    fileName: row.file_name,
    filePath: row.file_path,
    audioMimeType: row.audio_mime_type,
    byteSize: Number(row.byte_size),
    audioUrl: row.audio_url,
  };
}

const EPISODE_SELECT_SQL =
  'SELECT e.*, pc.chapter_index AS chapter_index FROM episodes e LEFT JOIN project_chapters pc ON pc.id = e.chapter_id';

export async function listEpisodes(): Promise<EpisodeRecord[]> {
  const rows = getDb()
    .prepare(`${EPISODE_SELECT_SQL} ORDER BY e.created_at DESC`)
    .all() as unknown as EpisodeRow[];
  return rows.map(mapEpisodeRow);
}

export async function getEpisodeById(id: string): Promise<EpisodeRecord | null> {
  if (!VALID_EPISODE_ID.test(id)) return null;
  const row = getDb().prepare(`${EPISODE_SELECT_SQL} WHERE e.id = ?`).get(id) as unknown as
    | EpisodeRow
    | undefined;
  return row ? mapEpisodeRow(row) : null;
}

export async function appendEpisodeRecord(episode: EpisodeRecord): Promise<EpisodeRecord> {
  const db = getDb();
  db.prepare(`
    INSERT OR REPLACE INTO episodes (
      id, title, original_title, cover_path, cover_url, group_id, branch_label,
      parent_episode_id, source_job_id, project_id, chapter_id, speaker_bindings_json,
      source_url, source_author, created_at, duration_sec, engine_label, tts_engine,
      speakers_json, outline_json, segments_json, file_name, file_path, audio_mime_type,
      byte_size, audio_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    episode.id,
    episode.title,
    episode.originalTitle ?? null,
    episode.coverPath ?? null,
    episode.coverUrl ?? null,
    episode.groupId ?? null,
    episode.branchLabel ?? null,
    episode.parentEpisodeId ?? null,
    episode.sourceJobId ?? null,
    episode.projectId ?? null,
    episode.chapterId ?? null,
    episode.speakerBindings ? JSON.stringify(episode.speakerBindings) : null,
    episode.sourceUrl,
    episode.sourceAuthor,
    episode.createdAt,
    episode.durationSec,
    episode.engineLabel,
    episode.ttsEngine,
    JSON.stringify(episode.speakers),
    JSON.stringify(episode.outline),
    JSON.stringify(episode.segments),
    episode.fileName,
    episode.filePath,
    episode.audioMimeType,
    episode.byteSize,
    episode.audioUrl
  );
  return episode;
}

export async function updateEpisodeRecord(
  id: string,
  patch: { title?: string; branchLabel?: string }
): Promise<EpisodeRecord | null> {
  if (!VALID_EPISODE_ID.test(id)) return null;
  const current = await getEpisodeById(id);
  if (!current) return null;

  const trimmedTitle = typeof patch.title === 'string' ? patch.title.trim() : '';
  const nextTitle = trimmedTitle || current.title;
  const nextBranchLabel =
    patch.branchLabel !== undefined
      ? patch.branchLabel.trim() || null
      : (current.branchLabel ?? null);

  getDb()
    .prepare('UPDATE episodes SET title = ?, branch_label = ? WHERE id = ?')
    .run(nextTitle, nextBranchLabel, id);
  return getEpisodeById(id);
}

export async function deleteEpisodeRecord(id: string): Promise<boolean> {
  if (!VALID_EPISODE_ID.test(id)) return false;
  const target = await getEpisodeById(id);
  if (!target) return false;

  if (target.filePath) {
    await fs.rm(target.filePath, { force: true }).catch(() => undefined);
  }

  const db = getDb();
  const now = Date.now();
  const { deleted, affectedProjectIds } = runInTransaction(db, () => {
    const rows = db
      .prepare('SELECT DISTINCT project_id FROM project_chapters WHERE episode_id = ?')
      .all(id) as unknown as Array<{ project_id: string }>;
    const projectIds = rows.map((r) => r.project_id);
    db.prepare(
      "UPDATE project_chapters SET status = 'pending', episode_id = NULL, queue_task_id = NULL, updated_at = ? WHERE episode_id = ?"
    ).run(now, id);
    const touchProject = db.prepare('UPDATE source_projects SET updated_at = ? WHERE id = ?');
    for (const pid of projectIds) touchProject.run(now, pid);
    const res = db.prepare('DELETE FROM episodes WHERE id = ?').run(id);
    return { deleted: Number(res.changes) > 0, affectedProjectIds: projectIds };
  });

  for (const pid of affectedProjectIds) {
    const updated = getProjectById(pid);
    if (updated) wsHub.emitProjectUpdated(updated);
  }
  return deleted;
}

export async function revealEpisodeInFileManager(id: string): Promise<{ filePath: string }> {
  const episode = await getEpisodeById(id);
  if (!episode) {
    throw new Error('未找到对应的播客单集。');
  }
  const resolved = path.resolve(episode.filePath);
  await fs.access(resolved);

  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-R', resolved], { timeout: 5000 });
  } else if (process.platform === 'win32') {
    await execFileAsync('explorer.exe', [`/select,${resolved}`], { timeout: 5000 });
  } else {
    await execFileAsync('xdg-open', [path.dirname(resolved)], { timeout: 5000 });
  }

  return { filePath: resolved };
}

export interface ClipTimingEntry {
  segmentIndices: number[];
  durationSec: number;
  pauseAfterMs: number;
}

/**
 * Calculates exact per-segment startSec/endSec from probed clip durations and inter-clip pauses.
 * For batched clips (Gemini TTS), distributes the clip duration proportionally by segment text length.
 */
export function applySegmentTimestamps(
  segments: ScriptSegment[],
  clips: ClipTimingEntry[],
  maxDurationSec?: number
): ScriptSegment[] {
  const timed = segments.map((s) => ({ ...s }));
  const round2 = (n: number) => Number(Math.max(0, n).toFixed(2));
  const clamp = (n: number) =>
    typeof maxDurationSec === 'number' && maxDurationSec > 0 ? Math.min(n, maxDurationSec) : n;

  let cursor = 0;
  for (let cIdx = 0; cIdx < clips.length; cIdx++) {
    const clip = clips[cIdx];
    const dur = Number.isFinite(clip.durationSec) && clip.durationSec > 0 ? clip.durationSec : 0;
    const indices = clip.segmentIndices.filter((i) => i >= 0 && i < timed.length);

    if (indices.length === 1) {
      const seg = timed[indices[0]];
      seg.startSec = round2(clamp(cursor));
      seg.endSec = round2(clamp(cursor + dur));
    } else if (indices.length > 1) {
      const weights = indices.map((i) => Math.max(1, timed[i].text.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let subCursor = cursor;
      for (let k = 0; k < indices.length; k++) {
        const seg = timed[indices[k]];
        const share = dur * (weights[k] / totalWeight);
        seg.startSec = round2(clamp(subCursor));
        seg.endSec = round2(clamp(subCursor + share));
        subCursor += share;
      }
    }

    const isLastClip = cIdx === clips.length - 1;
    const pauseSec = !isLastClip && clip.pauseAfterMs > 0 ? clip.pauseAfterMs / 1000 : 0;
    cursor += dur + pauseSec;
  }
  return timed;
}

/**
 * Generates a concise default branch label such as "MiMo · 白桦/冰糖" or "Gemini · Kore".
 */
export function buildDefaultBranchLabel(
  engine: TtsEngine,
  bindings: SpeakerBinding[],
  customVoices: VoiceProfile[] = []
): string {
  const engineName = engine === 'mimo' ? 'MiMo' : engine === 'gemini' ? 'Gemini' : '本地';
  const voiceMap = new Map(customVoices.map((v) => [v.id, v.name]));
  const names: string[] = [];

  for (const b of bindings) {
    let label = '';
    if (b.source === 'voice-library') {
      label = voiceMap.get(b.voiceId) || b.voiceId;
    } else if (b.voiceId === 'mimo_default' || b.voiceId === 'default' || !b.voiceId) {
      label = '默认';
    } else {
      label = b.voiceId;
    }
    if (label && !names.includes(label)) {
      names.push(label);
    }
  }

  if (names.length === 0) return `${engineName} · 默认`;
  if (names.length <= 2) return `${engineName} · ${names.join('/')}`;
  return `${engineName} · ${names.slice(0, 2).join('/')}+${names.length - 2}`;
}

export async function getEpisodesListing(): Promise<{
  episodes: EpisodeRecord[];
  outputDir: string;
}> {
  const [episodes, config] = await Promise.all([listEpisodes(), loadConfig()]);
  return { episodes, outputDir: config.outputDir };
}

/**
 * Streams a local audio file with full HTTP Range / 206 Partial Content support for browser scrubbing.
 */
export async function streamAudioFileWithRange(
  c: Context,
  filePath: string,
  mimeType: string,
  downloadFileName?: string
): Promise<Response> {
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return c.json({ error: '音频文件不存在或已被移出输出目录。' }, 404);
  }

  const fileSize = stat.size;
  const rangeHeader = c.req.header('range');
  const baseHeaders: Record<string, string> = {
    'Content-Type': mimeType || 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  if (downloadFileName) {
    const safeName = downloadFileName.replace(/["\\\r\n]/g, '_');
    const ext = path.extname(safeName) || '.mp3';
    const asciiBase =
      path
        .basename(safeName, ext)
        .replace(/[^\x20-\x7E]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'commutecast-episode';
    baseHeaders['Content-Disposition'] =
      `attachment; filename="${asciiBase}${ext}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    const invalid416 = () =>
      new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${fileSize}` } });
    if (!match) return invalid416();

    const [, startStr, endStr] = match;
    let start = startStr ? Number.parseInt(startStr, 10) : 0;
    let end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;
    if (!startStr && endStr) {
      start = Math.max(0, fileSize - Number.parseInt(endStr, 10));
      end = fileSize - 1;
    }
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= fileSize ||
      end < start
    ) {
      return invalid416();
    }

    end = Math.min(end, fileSize - 1);
    const webStream = Readable.toWeb(
      createReadStream(filePath, { start, end })
    ) as ReadableStream<Uint8Array>;
    return new Response(webStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': String(end - start + 1),
      },
    });
  }

  const webStream = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
  return new Response(webStream, {
    status: 200,
    headers: { ...baseHeaders, 'Content-Length': String(fileSize) },
  });
}
