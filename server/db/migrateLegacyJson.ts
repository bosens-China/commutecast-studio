import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RadarCacheData, RadarSource } from '../radarTypes.ts';
import type { EpisodeRecord, QueueTask, UsageRecord, VoiceProfile } from '../types.ts';

const LEGACY_IMPORT_VERSION = 1000;
const LEGACY_IMPORT_NAME = 'legacy_json_import';

function readJsonIfExists<T>(filePath: string): { exists: boolean; data: T | null } {
  if (!fs.existsSync(filePath)) return { exists: false, data: null };
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return { exists: true, data: JSON.parse(raw) as T };
  } catch {
    return { exists: true, data: null };
  }
}

function getRowCount(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return Number(row?.count ?? 0);
}

function moveFileToBackup(srcPath: string, backupDir: string, backupFileName: string): void {
  if (!fs.existsSync(srcPath)) return;
  fs.mkdirSync(backupDir, { recursive: true });
  let target = path.join(backupDir, backupFileName);
  if (fs.existsSync(target)) {
    const ext = path.extname(backupFileName);
    const stem = path.basename(backupFileName, ext);
    target = path.join(backupDir, `${stem}.${Date.now()}${ext}`);
  }
  try {
    fs.renameSync(srcPath, target);
  } catch {
    fs.copyFileSync(srcPath, target);
    fs.unlinkSync(srcPath);
  }
}

function importEpisodes(db: DatabaseSync, episodes: EpisodeRecord[]): void {
  if (getRowCount(db, 'episodes') > 0) return;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO episodes (
      id, title, original_title, cover_path, cover_url, group_id, branch_label,
      parent_episode_id, source_job_id, project_id, chapter_id, speaker_bindings_json,
      source_url, source_author, created_at, duration_sec, engine_label, tts_engine,
      speakers_json, outline_json, segments_json, file_name, file_path, audio_mime_type,
      byte_size, audio_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ep of episodes) {
    if (!ep?.id || !ep?.title) continue;
    stmt.run(
      ep.id,
      ep.title,
      ep.originalTitle ?? null,
      ep.coverPath ?? null,
      ep.coverUrl ?? null,
      ep.groupId ?? null,
      ep.branchLabel ?? null,
      ep.parentEpisodeId ?? null,
      ep.sourceJobId ?? null,
      ep.projectId ?? null,
      ep.chapterId ?? null,
      ep.speakerBindings ? JSON.stringify(ep.speakerBindings) : null,
      ep.sourceUrl ?? '',
      ep.sourceAuthor ?? '',
      typeof ep.createdAt === 'number' ? ep.createdAt : Date.now(),
      typeof ep.durationSec === 'number' ? ep.durationSec : 0,
      ep.engineLabel ?? '',
      ep.ttsEngine ?? 'mimo',
      JSON.stringify(Array.isArray(ep.speakers) ? ep.speakers : []),
      JSON.stringify(Array.isArray(ep.outline) ? ep.outline : []),
      JSON.stringify(Array.isArray(ep.segments) ? ep.segments : []),
      ep.fileName ?? '',
      ep.filePath ?? '',
      ep.audioMimeType ?? 'audio/mpeg',
      typeof ep.byteSize === 'number' ? ep.byteSize : 0,
      ep.audioUrl ?? ''
    );
  }
}

function importVoices(db: DatabaseSync, voices: VoiceProfile[]): void {
  if (getRowCount(db, 'voices') > 0) return;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO voices (
      id, name, reference_text, persona, source, file_name, mime_type,
      byte_size, duration_sec, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const v of voices) {
    if (!v?.id || !v?.name || !v?.fileName) continue;
    stmt.run(
      v.id,
      v.name,
      v.referenceText ?? '',
      v.persona ?? '',
      v.source ?? 'upload',
      v.fileName,
      v.mimeType ?? 'audio/wav',
      typeof v.byteSize === 'number' ? v.byteSize : 0,
      typeof v.durationSec === 'number' ? v.durationSec : null,
      typeof v.createdAt === 'number' ? v.createdAt : Date.now()
    );
  }
}

function importQueueTasks(db: DatabaseSync, tasks: QueueTask[]): void {
  if (getRowCount(db, 'queue_tasks') > 0) return;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO queue_tasks (
      id, kind, url, video_id, title, original_title, cover_path, cover_url,
      group_id, branch_label, parent_episode_id, project_id, raw_input_text,
      skip_rewrite, target_chapter_minutes, branch_payload_json, chapter_payload_json,
      author, video_description, priority, sort_order, preset_id, mode, custom_note,
      tts_engine, status, stage, stage_message, progress_pct, attempts, created_at,
      started_at, completed_at, error_message, episode_id, duration_sec, char_count,
      attached_audio_path, attached_audio_name
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
  `);
  for (const t of tasks) {
    if (!t?.id || !t?.title) continue;
    stmt.run(
      t.id,
      t.kind ?? null,
      t.url ?? '',
      t.videoId ?? '',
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
      t.priority ?? 'normal',
      typeof t.order === 'number' ? t.order : 0,
      t.presetId ?? 'multi-commute-refined',
      t.mode ?? null,
      t.customNote ?? '',
      t.ttsEngine ?? null,
      t.status ?? 'queued',
      t.stage ?? 'idle',
      t.stageMessage ?? '',
      typeof t.progressPct === 'number' ? t.progressPct : 0,
      typeof t.attempts === 'number' ? t.attempts : 0,
      typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
      typeof t.startedAt === 'number' ? t.startedAt : null,
      typeof t.completedAt === 'number' ? t.completedAt : null,
      t.errorMessage ?? null,
      t.episodeId ?? null,
      typeof t.durationSec === 'number' ? t.durationSec : null,
      typeof t.charCount === 'number' ? t.charCount : null,
      t.attachedAudioPath ?? null,
      t.attachedAudioName ?? null
    );
  }
}

function importRadarSources(db: DatabaseSync, sources: RadarSource[]): void {
  if (getRowCount(db, 'radar_sources') > 0) return;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO radar_sources (
      id, kind, channel_id, playlist_id, handle, name, group_id, description,
      enabled, builtin, added_at, sort_index
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  sources.forEach((s, index) => {
    if (!s?.id || !s?.name) return;
    stmt.run(
      s.id,
      s.kind ?? 'channel',
      s.channelId ?? null,
      s.playlistId ?? null,
      s.handle ?? null,
      s.name,
      s.group ?? 'custom',
      s.description ?? null,
      s.enabled ? 1 : 0,
      s.builtin ? 1 : 0,
      typeof s.addedAt === 'number' ? s.addedAt : Date.now(),
      index
    );
  });
  db.prepare(
    'INSERT OR REPLACE INTO radar_meta (key, value_json, updated_at) VALUES (?, ?, ?)'
  ).run('sources_seeded', 'true', Date.now());
}

function importRadarCache(db: DatabaseSync, cache: Partial<RadarCacheData>): void {
  if (getRowCount(db, 'radar_items') === 0 && Array.isArray(cache.items)) {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO radar_items (
        video_id, url, source_id, source_name, group_id, title, translated_title,
        description_snippet, translated_description, published_at, thumbnail_url,
        views, duration_sec, is_short, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of cache.items) {
      if (!item?.videoId || !item?.title) continue;
      stmt.run(
        item.videoId,
        item.url ?? '',
        item.sourceId ?? '',
        item.sourceName ?? '',
        item.group ?? 'custom',
        item.title,
        item.translatedTitle ?? null,
        item.descriptionSnippet ?? null,
        item.translatedDescription ?? null,
        typeof item.publishedAt === 'number' ? item.publishedAt : 0,
        item.thumbnailUrl ?? '',
        typeof item.views === 'number' ? item.views : null,
        typeof item.durationSec === 'number' ? item.durationSec : null,
        item.isShort ? 1 : 0,
        typeof item.fetchedAt === 'number' ? item.fetchedAt : Date.now()
      );
    }
  }
  const metaPayload = {
    lastRefreshedAt: typeof cache.lastRefreshedAt === 'number' ? cache.lastRefreshedAt : null,
    errors: Array.isArray(cache.errors) ? cache.errors : [],
    aiPicks: Array.isArray(cache.aiPicks) ? cache.aiPicks : [],
    aiPicksAt: typeof cache.aiPicksAt === 'number' ? cache.aiPicksAt : null,
  };
  db.prepare('INSERT OR IGNORE INTO radar_meta (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'cache_meta',
    JSON.stringify(metaPayload),
    Date.now()
  );
}

function importUsageLogs(db: DatabaseSync, records: UsageRecord[]): void {
  if (getRowCount(db, 'usage_logs') > 0) return;
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO usage_logs (
      id, timestamp, provider, key_tier, operation, model, input_tokens, output_tokens,
      cached_tokens, audio_duration_sec, search_used, failover_from_free,
      estimated_cost_usd, estimated_cost_cny, saved_cost_cny, cache_saved_cost_cny,
      status, job_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of records) {
    if (!r?.id || !r?.model) continue;
    stmt.run(
      r.id,
      typeof r.timestamp === 'number' ? r.timestamp : Date.now(),
      r.provider ?? 'gemini',
      r.keyTier ?? 'free',
      r.operation ?? 'rewrite',
      r.model,
      typeof r.inputTokens === 'number' ? r.inputTokens : 0,
      typeof r.outputTokens === 'number' ? r.outputTokens : 0,
      typeof r.cachedTokens === 'number' ? r.cachedTokens : 0,
      typeof r.audioDurationSec === 'number' ? r.audioDurationSec : null,
      r.searchUsed ? 1 : 0,
      r.failoverFromFree ? 1 : 0,
      typeof r.estimatedCostUsd === 'number' ? r.estimatedCostUsd : 0,
      typeof r.estimatedCostCny === 'number' ? r.estimatedCostCny : 0,
      typeof r.savedCostCny === 'number' ? r.savedCostCny : 0,
      0,
      r.status ?? 'ok',
      r.jobId ?? null
    );
  }
}

export function runLegacyJsonMigrationIfNeeded(db: DatabaseSync, homeDir: string): void {
  const already = db
    .prepare('SELECT version FROM schema_migrations WHERE name = ?')
    .get(LEGACY_IMPORT_NAME) as { version: number } | undefined;
  if (already) return;

  const episodesPath = path.join(homeDir, 'episodes.json');
  const queuePath = path.join(homeDir, 'queue.json');
  const radarPath = path.join(homeDir, 'radar.json');
  const radarCachePath = path.join(homeDir, 'radar-cache.json');
  const usagePath = path.join(homeDir, 'usage.json');
  const voicesPath = path.join(homeDir, 'voices', 'voices.json');

  const episodesFile = readJsonIfExists<unknown>(episodesPath);
  const queueFile = readJsonIfExists<unknown>(queuePath);
  const radarFile = readJsonIfExists<unknown>(radarPath);
  const radarCacheFile = readJsonIfExists<unknown>(radarCachePath);
  const usageFile = readJsonIfExists<unknown>(usagePath);
  const voicesFile = readJsonIfExists<unknown>(voicesPath);

  const filesToBackup: Array<{ src: string; name: string }> = [];

  let migratedNow = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const alreadyInTx = db
      .prepare('SELECT version FROM schema_migrations WHERE name = ?')
      .get(LEGACY_IMPORT_NAME) as { version: number } | undefined;
    if (alreadyInTx) {
      db.exec('COMMIT');
      return;
    }

    if (Array.isArray(episodesFile.data)) {
      importEpisodes(db, episodesFile.data as EpisodeRecord[]);
      filesToBackup.push({ src: episodesPath, name: 'episodes.json' });
    }
    if (Array.isArray(voicesFile.data)) {
      importVoices(db, voicesFile.data as VoiceProfile[]);
      filesToBackup.push({ src: voicesPath, name: 'voices.json' });
    }
    if (Array.isArray(queueFile.data)) {
      importQueueTasks(db, queueFile.data as QueueTask[]);
      filesToBackup.push({ src: queuePath, name: 'queue.json' });
    }
    if (Array.isArray(radarFile.data)) {
      importRadarSources(db, radarFile.data as RadarSource[]);
      filesToBackup.push({ src: radarPath, name: 'radar.json' });
    }
    if (radarCacheFile.data && typeof radarCacheFile.data === 'object') {
      importRadarCache(db, radarCacheFile.data as Partial<RadarCacheData>);
      filesToBackup.push({ src: radarCachePath, name: 'radar-cache.json' });
    }
    if (Array.isArray(usageFile.data)) {
      importUsageLogs(db, usageFile.data as UsageRecord[]);
      filesToBackup.push({ src: usagePath, name: 'usage.json' });
    }

    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
    ).run(LEGACY_IMPORT_VERSION, LEGACY_IMPORT_NAME, Date.now());
    db.exec('COMMIT');
    migratedNow = true;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore if SQLite already rolled back automatically
    }
    throw err;
  }

  if (migratedNow && filesToBackup.length > 0) {
    const backupDir = path.join(homeDir, 'legacy-json-backup');
    for (const file of filesToBackup) {
      moveFileToBackup(file.src, backupDir, file.name);
    }
  }
}
