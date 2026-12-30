import type { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION_V1 = 1;
const SCHEMA_VERSION_V2 = 2;
const SCHEMA_VERSION_V3 = 3;
const SCHEMA_VERSION_V4 = 4;

const SCHEMA_V1_DDL = `
CREATE TABLE IF NOT EXISTS source_projects (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL DEFAULT 'youtube',
  video_id TEXT UNIQUE,
  source_url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  original_title TEXT,
  author TEXT,
  description TEXT,
  cover_path TEXT,
  cover_url TEXT,
  duration_sec REAL NOT NULL DEFAULT 0,
  char_count INTEGER NOT NULL DEFAULT 0,
  language TEXT,
  source_job_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'extracting',
  error_message TEXT,
  target_chapter_minutes INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_projects_updated_at ON source_projects(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_projects_source_job_id ON source_projects(source_job_id);

CREATE TABLE IF NOT EXISTS project_chapters (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES source_projects(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  start_sec REAL NOT NULL,
  end_sec REAL NOT NULL,
  time_range TEXT NOT NULL,
  summary TEXT,
  outline_json TEXT NOT NULL DEFAULT '[]',
  suggested_mode TEXT,
  estimated_minutes REAL,
  recommended_minutes REAL,
  density_reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  episode_id TEXT,
  queue_task_id TEXT,
  error_message TEXT,
  draft_script_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(project_id, chapter_index)
);
CREATE INDEX IF NOT EXISTS idx_project_chapters_project_idx
  ON project_chapters(project_id, chapter_index ASC);

CREATE TABLE IF NOT EXISTS episodes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  original_title TEXT,
  cover_path TEXT,
  cover_url TEXT,
  group_id TEXT,
  branch_label TEXT,
  parent_episode_id TEXT,
  source_job_id TEXT,
  project_id TEXT,
  chapter_id TEXT,
  speaker_bindings_json TEXT,
  source_url TEXT NOT NULL DEFAULT '',
  source_author TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  duration_sec REAL NOT NULL DEFAULT 0,
  engine_label TEXT NOT NULL DEFAULT '',
  tts_engine TEXT NOT NULL DEFAULT 'gemini',
  speakers_json TEXT NOT NULL DEFAULT '[]',
  outline_json TEXT NOT NULL DEFAULT '[]',
  segments_json TEXT NOT NULL DEFAULT '[]',
  file_name TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL DEFAULT '',
  audio_mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  byte_size INTEGER NOT NULL DEFAULT 0,
  audio_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_episodes_created_at ON episodes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_episodes_project_id ON episodes(project_id);

CREATE TABLE IF NOT EXISTS voices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  reference_text TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'upload',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'audio/wav',
  byte_size INTEGER NOT NULL DEFAULT 0,
  duration_sec REAL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_voices_created_at ON voices(created_at DESC);

CREATE TABLE IF NOT EXISTS queue_tasks (
  id TEXT PRIMARY KEY,
  kind TEXT,
  url TEXT NOT NULL DEFAULT '',
  video_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  original_title TEXT,
  cover_path TEXT,
  cover_url TEXT,
  group_id TEXT,
  branch_label TEXT,
  parent_episode_id TEXT,
  project_id TEXT,
  raw_input_text TEXT,
  skip_rewrite INTEGER NOT NULL DEFAULT 0,
  target_chapter_minutes INTEGER,
  branch_payload_json TEXT,
  chapter_payload_json TEXT,
  author TEXT,
  video_description TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  sort_order INTEGER NOT NULL DEFAULT 0,
  preset_id TEXT NOT NULL DEFAULT 'multi-commute-refined',
  mode TEXT,
  custom_note TEXT NOT NULL DEFAULT '',
  tts_engine TEXT,
  dual_tts_compare INTEGER NOT NULL DEFAULT 0,
  clone_source_speaker INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'idle',
  stage_message TEXT NOT NULL DEFAULT '',
  progress_pct REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  completed_at INTEGER,
  error_message TEXT,
  episode_id TEXT,
  duration_sec REAL,
  char_count INTEGER,
  attached_audio_path TEXT,
  attached_audio_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_queue_tasks_order ON queue_tasks(sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_queue_tasks_status ON queue_tasks(status);

CREATE TABLE IF NOT EXISTS radar_sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  channel_id TEXT,
  playlist_id TEXT,
  handle TEXT,
  name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  description TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  builtin INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  sort_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_radar_sources_sort ON radar_sources(sort_index ASC);

CREATE TABLE IF NOT EXISTS radar_items (
  video_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  title TEXT NOT NULL,
  translated_title TEXT,
  description_snippet TEXT,
  translated_description TEXT,
  published_at INTEGER NOT NULL,
  thumbnail_url TEXT NOT NULL,
  views INTEGER,
  duration_sec REAL,
  is_short INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_radar_items_published_at ON radar_items(published_at DESC);

CREATE TABLE IF NOT EXISTS radar_meta (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_logs (
  id TEXT PRIMARY KEY,
  timestamp INTEGER NOT NULL,
  provider TEXT NOT NULL,
  key_tier TEXT NOT NULL,
  operation TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  audio_duration_sec REAL,
  search_used INTEGER NOT NULL DEFAULT 0,
  failover_from_free INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  estimated_cost_cny REAL NOT NULL DEFAULT 0,
  saved_cost_cny REAL NOT NULL DEFAULT 0,
  cache_saved_cost_cny REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  job_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_usage_logs_timestamp ON usage_logs(timestamp DESC);
`;

export function applySchemaMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedV1 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(SCHEMA_VERSION_V1) as { version: number } | undefined;

  if (!appliedV1) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(SCHEMA_V1_DDL);
      db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(SCHEMA_VERSION_V1, 'v4_unified_sqlite', Date.now());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const appliedV2 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(SCHEMA_VERSION_V2) as { version: number } | undefined;

  if (!appliedV2) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const cols = db.prepare('PRAGMA table_info(project_chapters)').all() as Array<{
        name: string;
      }>;
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('recommended_minutes')) {
        db.exec('ALTER TABLE project_chapters ADD COLUMN recommended_minutes REAL');
      }
      if (!colNames.has('density_reason')) {
        db.exec('ALTER TABLE project_chapters ADD COLUMN density_reason TEXT');
      }
      db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(SCHEMA_VERSION_V2, 'v5_chapter_recommended_minutes', Date.now());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const appliedV3 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(SCHEMA_VERSION_V3) as { version: number } | undefined;

  if (!appliedV3) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const cols = db.prepare('PRAGMA table_info(queue_tasks)').all() as Array<{
        name: string;
      }>;
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('dual_tts_compare')) {
        db.exec('ALTER TABLE queue_tasks ADD COLUMN dual_tts_compare INTEGER NOT NULL DEFAULT 0');
      }
      db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(SCHEMA_VERSION_V3, 'v6_queue_dual_tts_compare', Date.now());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const appliedV4 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(SCHEMA_VERSION_V4) as { version: number } | undefined;

  if (!appliedV4) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const cols = db.prepare('PRAGMA table_info(queue_tasks)').all() as Array<{
        name: string;
      }>;
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has('clone_source_speaker')) {
        db.exec(
          'ALTER TABLE queue_tasks ADD COLUMN clone_source_speaker INTEGER NOT NULL DEFAULT 0'
        );
      }
      db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(SCHEMA_VERSION_V4, 'v7_queue_clone_source_speaker', Date.now());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
