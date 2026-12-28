import { getDb, runInTransaction } from './db/database.ts';
import { buildDefaultRadarSources } from './radarPresets.ts';
import { resolveYouTubeRadarInput } from './radarRss.ts';
import type {
  RadarAiPick,
  RadarCacheData,
  RadarFeedError,
  RadarGroupId,
  RadarSource,
  RadarVideoItem,
} from './radarTypes.ts';

let radarWriteChain: Promise<void> = Promise.resolve();

export function withRadarLock<T>(task: () => Promise<T>): Promise<T> {
  const run = radarWriteChain.then(task, task);
  radarWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

interface RadarSourceRow {
  id: string;
  kind: 'channel' | 'playlist';
  channel_id: string | null;
  playlist_id: string | null;
  handle: string | null;
  name: string;
  group_id: RadarGroupId;
  description: string | null;
  enabled: number;
  builtin: number;
  added_at: number;
}

interface RadarItemRow {
  video_id: string;
  url: string;
  source_id: string;
  source_name: string;
  group_id: RadarGroupId;
  title: string;
  translated_title: string | null;
  description_snippet: string | null;
  translated_description: string | null;
  published_at: number;
  thumbnail_url: string;
  views: number | null;
  duration_sec: number | null;
  is_short: number;
  fetched_at: number;
}

function mapRadarSourceRow(row: RadarSourceRow): RadarSource {
  return {
    id: row.id,
    kind: row.kind,
    ...(row.channel_id ? { channelId: row.channel_id } : {}),
    ...(row.playlist_id ? { playlistId: row.playlist_id } : {}),
    ...(row.handle ? { handle: row.handle } : {}),
    name: row.name,
    group: row.group_id,
    ...(row.description ? { description: row.description } : {}),
    enabled: Boolean(row.enabled),
    builtin: Boolean(row.builtin),
    addedAt: Number(row.added_at),
  };
}

function mapRadarItemRow(row: RadarItemRow): RadarVideoItem {
  return {
    videoId: row.video_id,
    url: row.url,
    sourceId: row.source_id,
    sourceName: row.source_name,
    group: row.group_id,
    title: row.title,
    ...(row.translated_title ? { translatedTitle: row.translated_title } : {}),
    ...(row.description_snippet ? { descriptionSnippet: row.description_snippet } : {}),
    ...(row.translated_description ? { translatedDescription: row.translated_description } : {}),
    publishedAt: Number(row.published_at),
    thumbnailUrl: row.thumbnail_url,
    ...(row.views !== null ? { views: Number(row.views) } : {}),
    ...(row.duration_sec !== null ? { durationSec: Number(row.duration_sec) } : {}),
    isShort: Boolean(row.is_short),
    fetchedAt: Number(row.fetched_at),
  };
}

function isRadarSourcesSeeded(): boolean {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM radar_meta WHERE key = 'sources_seeded'").get() as
    | { value_json: string }
    | undefined;
  return row?.value_json === 'true';
}

function writeRadarSourcesSync(sources: RadarSource[]): void {
  const db = getDb();
  runInTransaction(db, () => {
    db.prepare('DELETE FROM radar_sources').run();
    const insert = db.prepare(`
      INSERT INTO radar_sources (
        id, kind, channel_id, playlist_id, handle, name, group_id, description,
        enabled, builtin, added_at, sort_index
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    sources.forEach((s, index) => {
      insert.run(
        s.id,
        s.kind,
        s.channelId ?? null,
        s.playlistId ?? null,
        s.handle ?? null,
        s.name,
        s.group,
        s.description ?? null,
        s.enabled ? 1 : 0,
        s.builtin ? 1 : 0,
        s.addedAt,
        index
      );
    });
    db.prepare(
      'INSERT OR REPLACE INTO radar_meta (key, value_json, updated_at) VALUES (?, ?, ?)'
    ).run('sources_seeded', 'true', Date.now());
  });
}

function readRadarSourcesSync(): RadarSource[] {
  const db = getDb();
  if (!isRadarSourcesSeeded()) {
    const defaults = buildDefaultRadarSources();
    writeRadarSourcesSync(defaults);
    return defaults;
  }
  const rows = db
    .prepare('SELECT * FROM radar_sources ORDER BY sort_index ASC, added_at DESC')
    .all() as unknown as RadarSourceRow[];
  return rows.map(mapRadarSourceRow);
}

export async function loadRadarSources(): Promise<RadarSource[]> {
  if (isRadarSourcesSeeded()) {
    return readRadarSourcesSync();
  }
  return withRadarLock(async () => readRadarSourcesSync());
}

export async function saveRadarSources(sources: RadarSource[]): Promise<void> {
  writeRadarSourcesSync(sources);
}

export async function loadRadarCache(): Promise<RadarCacheData> {
  const db = getDb();
  const itemRows = db
    .prepare('SELECT * FROM radar_items ORDER BY published_at DESC')
    .all() as unknown as RadarItemRow[];
  const metaRow = db.prepare("SELECT value_json FROM radar_meta WHERE key = 'cache_meta'").get() as
    | { value_json: string }
    | undefined;

  let meta: {
    lastRefreshedAt?: number | null;
    errors?: RadarFeedError[];
    aiPicks?: RadarAiPick[];
    aiPicksAt?: number | null;
  } = {};
  if (metaRow?.value_json) {
    try {
      meta = JSON.parse(metaRow.value_json) as typeof meta;
    } catch {
      meta = {};
    }
  }

  return {
    lastRefreshedAt: typeof meta.lastRefreshedAt === 'number' ? meta.lastRefreshedAt : null,
    items: itemRows.map(mapRadarItemRow),
    errors: Array.isArray(meta.errors) ? meta.errors : [],
    aiPicks: Array.isArray(meta.aiPicks) ? meta.aiPicks : [],
    aiPicksAt: typeof meta.aiPicksAt === 'number' ? meta.aiPicksAt : null,
  };
}

export async function saveRadarCache(cache: RadarCacheData): Promise<void> {
  const db = getDb();
  runInTransaction(db, () => {
    db.prepare('DELETE FROM radar_items').run();
    const insert = db.prepare(`
      INSERT OR REPLACE INTO radar_items (
        video_id, url, source_id, source_name, group_id, title, translated_title,
        description_snippet, translated_description, published_at, thumbnail_url,
        views, duration_sec, is_short, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of cache.items) {
      insert.run(
        item.videoId,
        item.url,
        item.sourceId,
        item.sourceName,
        item.group,
        item.title,
        item.translatedTitle ?? null,
        item.descriptionSnippet ?? null,
        item.translatedDescription ?? null,
        item.publishedAt,
        item.thumbnailUrl,
        item.views ?? null,
        item.durationSec ?? null,
        item.isShort ? 1 : 0,
        item.fetchedAt
      );
    }
    const metaPayload = {
      lastRefreshedAt: cache.lastRefreshedAt,
      errors: cache.errors,
      aiPicks: cache.aiPicks ?? [],
      aiPicksAt: cache.aiPicksAt ?? null,
    };
    db.prepare(
      'INSERT OR REPLACE INTO radar_meta (key, value_json, updated_at) VALUES (?, ?, ?)'
    ).run('cache_meta', JSON.stringify(metaPayload), Date.now());
  });
}

export async function addRadarSource(
  rawInput: string,
  options?: { group?: RadarGroupId; name?: string }
): Promise<{ source: RadarSource; added: boolean }> {
  const resolved = await resolveYouTubeRadarInput(rawInput);
  const id =
    resolved.kind === 'playlist' ? `pl_${resolved.playlistId}` : `ch_${resolved.channelId}`;

  return withRadarLock(async () => {
    const sources = readRadarSourcesSync();
    const existing = sources.find((s) => s.id === id);
    if (existing) {
      if (!existing.enabled) {
        existing.enabled = true;
        writeRadarSourcesSync(sources);
      }
      return { source: existing, added: false };
    }

    const created: RadarSource = {
      id,
      kind: resolved.kind,
      channelId: resolved.channelId,
      playlistId: resolved.playlistId,
      handle: resolved.handle,
      name: options?.name?.trim() || resolved.name,
      group: options?.group ?? 'custom',
      enabled: true,
      builtin: false,
      addedAt: Date.now(),
    };
    writeRadarSourcesSync([created, ...sources]);
    return { source: created, added: true };
  });
}

export async function updateRadarSource(
  id: string,
  patch: { enabled?: boolean; group?: RadarGroupId; name?: string }
): Promise<RadarSource | null> {
  return withRadarLock(async () => {
    const sources = readRadarSourcesSync();
    const target = sources.find((s) => s.id === id);
    if (!target) return null;
    if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled;
    if (patch.group) target.group = patch.group;
    if (typeof patch.name === 'string' && patch.name.trim()) target.name = patch.name.trim();
    writeRadarSourcesSync(sources);
    return target;
  });
}

export async function removeRadarSource(id: string): Promise<boolean> {
  return withRadarLock(async () => {
    const sources = readRadarSourcesSync();
    const next = sources.filter((s) => s.id !== id);
    if (next.length === sources.length) return false;
    writeRadarSourcesSync(next);
    return true;
  });
}

export async function resetDefaultRadarSources(): Promise<RadarSource[]> {
  return withRadarLock(async () => {
    const current = readRadarSourcesSync();
    const defaults = buildDefaultRadarSources();
    const defaultIds = new Set(defaults.map((d) => d.id));
    const customOnly = current.filter((s) => !s.builtin && !defaultIds.has(s.id));
    const merged = [...customOnly, ...defaults];
    writeRadarSourcesSync(merged);
    return merged;
  });
}
