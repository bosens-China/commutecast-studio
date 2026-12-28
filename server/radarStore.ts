import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureAppDirs, getCommuteCastHome } from './config.ts';
import { buildDefaultRadarSources } from './radarPresets.ts';
import { resolveYouTubeRadarInput } from './radarRss.ts';
import type { RadarCacheData, RadarGroupId, RadarSource } from './radarTypes.ts';

let radarWriteChain: Promise<void> = Promise.resolve();

export function withRadarLock<T>(task: () => Promise<T>): Promise<T> {
  const run = radarWriteChain.then(task, task);
  radarWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function getRadarSourcesPath(): string {
  return path.join(getCommuteCastHome(), 'radar.json');
}

function getRadarCachePath(): string {
  return path.join(getCommuteCastHome(), 'radar-cache.json');
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await ensureAppDirs();
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

async function readRadarSourcesUnlocked(): Promise<RadarSource[]> {
  try {
    const raw = await fs.readFile(getRadarSourcesPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as RadarSource[];
    }
  } catch {
    // Seed defaults only when file is absent or corrupt
  }
  const defaults = buildDefaultRadarSources();
  await writeJsonAtomic(getRadarSourcesPath(), defaults).catch(() => undefined);
  return defaults;
}

export async function loadRadarSources(): Promise<RadarSource[]> {
  try {
    const raw = await fs.readFile(getRadarSourcesPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as RadarSource[];
    }
  } catch {
    // Acquire write lock for cold-start seeding so concurrent requests don't race
  }
  return withRadarLock(() => readRadarSourcesUnlocked());
}

export async function saveRadarSources(sources: RadarSource[]): Promise<void> {
  await writeJsonAtomic(getRadarSourcesPath(), sources);
}

export async function loadRadarCache(): Promise<RadarCacheData> {
  try {
    const raw = await fs.readFile(getRadarCachePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<RadarCacheData>;
    return {
      lastRefreshedAt: typeof parsed.lastRefreshedAt === 'number' ? parsed.lastRefreshedAt : null,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      errors: Array.isArray(parsed.errors) ? parsed.errors : [],
      aiPicks: Array.isArray(parsed.aiPicks) ? parsed.aiPicks : [],
      aiPicksAt: typeof parsed.aiPicksAt === 'number' ? parsed.aiPicksAt : null,
    };
  } catch {
    return { lastRefreshedAt: null, items: [], errors: [], aiPicks: [], aiPicksAt: null };
  }
}

export async function saveRadarCache(cache: RadarCacheData): Promise<void> {
  await writeJsonAtomic(getRadarCachePath(), cache);
}

export async function addRadarSource(
  rawInput: string,
  options?: { group?: RadarGroupId; name?: string }
): Promise<{ source: RadarSource; added: boolean }> {
  const resolved = await resolveYouTubeRadarInput(rawInput);
  const id =
    resolved.kind === 'playlist'
      ? `pl_${resolved.playlistId}`
      : `ch_${resolved.channelId}`;

  return withRadarLock(async () => {
    const sources = await readRadarSourcesUnlocked();
    const existing = sources.find((s) => s.id === id);
    if (existing) {
      if (!existing.enabled) {
        existing.enabled = true;
        await saveRadarSources(sources);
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
    await saveRadarSources([created, ...sources]);
    return { source: created, added: true };
  });
}

export async function updateRadarSource(
  id: string,
  patch: { enabled?: boolean; group?: RadarGroupId; name?: string }
): Promise<RadarSource | null> {
  return withRadarLock(async () => {
    const sources = await readRadarSourcesUnlocked();
    const target = sources.find((s) => s.id === id);
    if (!target) return null;
    if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled;
    if (patch.group) target.group = patch.group;
    if (typeof patch.name === 'string' && patch.name.trim()) target.name = patch.name.trim();
    await saveRadarSources(sources);
    return target;
  });
}

export async function removeRadarSource(id: string): Promise<boolean> {
  return withRadarLock(async () => {
    const sources = await readRadarSourcesUnlocked();
    const next = sources.filter((s) => s.id !== id);
    if (next.length === sources.length) return false;
    await saveRadarSources(next);
    return true;
  });
}

export async function resetDefaultRadarSources(): Promise<RadarSource[]> {
  return withRadarLock(async () => {
    const current = await readRadarSourcesUnlocked();
    const defaults = buildDefaultRadarSources();
    const defaultIds = new Set(defaults.map((d) => d.id));
    const customOnly = current.filter((s) => !s.builtin && !defaultIds.has(s.id));
    const merged = [...customOnly, ...defaults];
    await saveRadarSources(merged);
    return merged;
  });
}
