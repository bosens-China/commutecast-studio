import { listEpisodes } from './episodes.ts';
import { batchQueue } from './queue.ts';
import { RADAR_GROUPS } from './radarPresets.ts';
import { fetchRadarSourceFeed, probeVideoDurationSec } from './radarRss.ts';
import {
  loadRadarCache,
  loadRadarSources,
  saveRadarCache,
  withRadarLock,
} from './radarStore.ts';
import {
  batchTranslateRadarItems,
  isGeminiConfigured,
  needsRadarTranslation,
  pickWeeklyHighlightsWithAi,
} from './radarTranslate.ts';
import type {
  RadarAiPick,
  RadarFeedError,
  RadarGroupId,
  RadarMonthOption,
  RadarPayload,
  RadarVideoItem,
  RadarVideoView,
} from './radarTypes.ts';
import { extractYouTubeVideoId } from './windowing.ts';

export {
  addRadarSource,
  loadRadarCache,
  loadRadarSources,
  removeRadarSource,
  resetDefaultRadarSources,
  saveRadarCache,
  saveRadarSources,
  updateRadarSource,
} from './radarStore.ts';

const STALE_AFTER_MS = 2 * 60 * 60 * 1000; // 2 hours
const FEED_CONCURRENCY = 6;
const DURATION_PROBE_CONCURRENCY = 6;
const DURATION_PROBE_LIMIT = 40;
const MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function toRadarMonthKey(ts: number): string {
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function formatRadarMonthLabel(key: string): string {
  const [y, m] = key.split('-');
  return `${y}年${Number(m)}月`;
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

export interface RadarFilterOptions {
  days?: number;
  month?: string;
  group?: RadarGroupId | 'all';
  minMinutes?: number;
  includeShorts?: boolean;
}

export function filterRadarItems(
  items: RadarVideoItem[],
  enabledSourceIds: Set<string>,
  options: RadarFilterOptions = {},
  now = Date.now()
): RadarVideoItem[] {
  const monthKey = options.month && MONTH_KEY_REGEX.test(options.month) ? options.month : undefined;
  const days = options.days ?? 30;
  const cutoff = !monthKey && days > 0 ? now - days * 24 * 60 * 60 * 1000 : 0;
  const minSec = (options.minMinutes ?? 10) * 60;
  const includeShorts = options.includeShorts ?? false;
  const group = options.group ?? 'all';

  return items
    .filter((item) => {
      if (!enabledSourceIds.has(item.sourceId)) return false;
      if (group !== 'all' && item.group !== group) return false;
      if (monthKey) {
        if (toRadarMonthKey(item.publishedAt) !== monthKey) return false;
      } else if (cutoff > 0 && item.publishedAt < cutoff) {
        return false;
      }
      if (!includeShorts && item.isShort) return false;
      if (minSec > 0 && typeof item.durationSec === 'number' && item.durationSec < minSec) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.publishedAt - a.publishedAt);
}

export function computeAvailableRadarMonths(
  items: RadarVideoItem[],
  enabledSourceIds: Set<string>,
  options?: { minMinutes?: number; includeShorts?: boolean }
): RadarMonthOption[] {
  const minSec = (options?.minMinutes ?? 10) * 60;
  const includeShorts = options?.includeShorts ?? false;
  const counts = new Map<string, number>();

  for (const item of items) {
    if (!enabledSourceIds.has(item.sourceId)) continue;
    if (!includeShorts && item.isShort) continue;
    if (minSec > 0 && typeof item.durationSec === 'number' && item.durationSec < minSec) continue;
    const key = toRadarMonthKey(item.publishedAt);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, count]) => ({
      key,
      label: formatRadarMonthLabel(key),
      count,
    }));
}

export async function getRadarPayload(options: RadarFilterOptions = {}): Promise<RadarPayload> {
  const [sources, cache, episodes, hasGeminiKey] = await Promise.all([
    loadRadarSources(),
    loadRadarCache(),
    listEpisodes(),
    isGeminiConfigured(),
  ]);

  const queueState = await batchQueue.getState();
  const libraryVideoIds = new Set<string>();
  for (const ep of episodes) {
    const vid = ep.sourceUrl ? extractYouTubeVideoId(ep.sourceUrl) : null;
    if (vid) libraryVideoIds.add(vid);
  }
  const activeQueueVideoIds = new Set<string>();
  for (const task of queueState.tasks) {
    if ((task.status === 'queued' || task.status === 'running') && task.videoId) {
      activeQueueVideoIds.add(task.videoId);
    }
  }

  const enabledSourceIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const filtered = filterRadarItems(cache.items, enabledSourceIds, options);
  const availableMonths = computeAvailableRadarMonths(cache.items, enabledSourceIds, {
    minMinutes: options.minMinutes,
    includeShorts: options.includeShorts,
  });

  const views: RadarVideoView[] = filtered.map((item) => ({
    ...item,
    inLibrary: libraryVideoIds.has(item.videoId),
    inQueue: activeQueueVideoIds.has(item.videoId),
  }));

  const untranslatedCount = views.filter(needsRadarTranslation).length;
  const stale =
    cache.lastRefreshedAt === null || Date.now() - cache.lastRefreshedAt > STALE_AFTER_MS;

  return {
    groups: RADAR_GROUPS,
    sources,
    items: views,
    availableMonths,
    allCachedCount: cache.items.length,
    untranslatedCount,
    lastRefreshedAt: cache.lastRefreshedAt,
    stale,
    errors: cache.errors,
    hasGeminiKey,
    aiPicks: cache.aiPicks ?? [],
    aiPicksAt: cache.aiPicksAt ?? null,
  };
}

export async function refreshRadar(options?: {
  translate?: boolean;
  probeDurations?: boolean;
}): Promise<{
  fetchedSources: number;
  fetchedItems: number;
  translatedCount: number;
  errors: RadarFeedError[];
  lastRefreshedAt: number;
}> {
  const sources = await loadRadarSources();
  const enabled = sources.filter((s) => s.enabled);
  const existingCache = await loadRadarCache();
  const existingMap = new Map(existingCache.items.map((item) => [item.videoId, item]));
  const now = Date.now();
  const errors: RadarFeedError[] = [];

  const perSourceItems = await runPool(enabled, FEED_CONCURRENCY, async (source) => {
    try {
      return await fetchRadarSourceFeed(source);
    } catch (err) {
      errors.push({
        sourceId: source.id,
        sourceName: source.name,
        message: err instanceof Error ? err.message : '拉取失败',
      });
      return [] as RadarVideoItem[];
    }
  });

  // Preserve full archive across months so past issues remain browsable permanently
  const mergedMap = new Map<string, RadarVideoItem>();
  for (const prev of existingCache.items) {
    mergedMap.set(prev.videoId, prev);
  }

  let fetchedItems = 0;
  for (const list of perSourceItems) {
    for (const item of list) {
      fetchedItems += 1;
      const prev = existingMap.get(item.videoId);
      mergedMap.set(item.videoId, {
        ...item,
        translatedTitle: prev?.translatedTitle,
        translatedDescription: prev?.translatedDescription,
        durationSec: prev?.durationSec ?? item.durationSec,
        isShort: prev?.isShort ?? item.isShort,
      });
    }
  }

  const mergedList = Array.from(mergedMap.values()).sort((a, b) => b.publishedAt - a.publishedAt);

  if (options?.probeDurations !== false) {
    const recentCutoff = now - 30 * 24 * 60 * 60 * 1000;
    const toProbe = mergedList
      .filter(
        (item) =>
          !item.isShort &&
          item.publishedAt >= recentCutoff &&
          typeof item.durationSec !== 'number'
      )
      .slice(0, DURATION_PROBE_LIMIT);

    if (toProbe.length > 0) {
      await runPool(toProbe, DURATION_PROBE_CONCURRENCY, async (item) => {
        const dur = await probeVideoDurationSec(item.videoId);
        if (typeof dur === 'number') {
          item.durationSec = dur;
          if (dur <= 65) item.isShort = true;
        }
      });
    }
  }

  let translatedCount = 0;
  if (options?.translate !== false) {
    const recentCutoff = now - 30 * 24 * 60 * 60 * 1000;
    const recentCandidates = mergedList.filter((item) => item.publishedAt >= recentCutoff);
    const transRes = await batchTranslateRadarItems(recentCandidates);
    translatedCount = transRes.translatedCount;
    for (const item of mergedList) {
      const hit = transRes.translations[item.videoId];
      if (hit?.title && !item.translatedTitle) item.translatedTitle = hit.title;
      if (hit?.description && !item.translatedDescription) {
        item.translatedDescription = hit.description;
      }
    }
  }

  await withRadarLock(async () => {
    const latest = await loadRadarCache();
    const finalMap = new Map<string, RadarVideoItem>();
    for (const prev of latest.items) {
      finalMap.set(prev.videoId, prev);
    }
    for (const item of mergedList) {
      const concurrent = finalMap.get(item.videoId);
      finalMap.set(item.videoId, {
        ...item,
        translatedTitle: item.translatedTitle ?? concurrent?.translatedTitle,
        translatedDescription: item.translatedDescription ?? concurrent?.translatedDescription,
        durationSec: item.durationSec ?? concurrent?.durationSec,
      });
    }
    const finalList = Array.from(finalMap.values()).sort((a, b) => b.publishedAt - a.publishedAt);
    await saveRadarCache({
      lastRefreshedAt: now,
      items: finalList,
      errors,
      aiPicks: latest.aiPicks ?? [],
      aiPicksAt: latest.aiPicksAt ?? null,
    });
  });

  return {
    fetchedSources: enabled.length,
    fetchedItems,
    translatedCount,
    errors,
    lastRefreshedAt: now,
  };
}

export async function translateCachedRadarItems(options?: {
  days?: number;
  month?: string;
}): Promise<{ translatedCount: number; skippedNoKey: boolean }> {
  const [sources, cache] = await Promise.all([loadRadarSources(), loadRadarCache()]);
  const enabledIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const targets = filterRadarItems(cache.items, enabledIds, {
    days: options?.days ?? 30,
    month: options?.month,
    minMinutes: 0,
  });
  const res = await batchTranslateRadarItems(targets, { maxItems: 120 });

  if (res.translatedCount > 0) {
    await withRadarLock(async () => {
      const latest = await loadRadarCache();
      for (const item of latest.items) {
        const hit = res.translations[item.videoId];
        if (hit?.title && !item.translatedTitle) item.translatedTitle = hit.title;
        if (hit?.description && !item.translatedDescription) {
          item.translatedDescription = hit.description;
        }
      }
      await saveRadarCache(latest);
    });
  }

  return { translatedCount: res.translatedCount, skippedNoKey: res.skippedNoKey };
}

export async function generateRadarAiPicks(options?: {
  days?: number;
  month?: string;
  minMinutes?: number;
}): Promise<RadarAiPick[]> {
  const [sources, cache] = await Promise.all([loadRadarSources(), loadRadarCache()]);
  const enabledIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const pool = filterRadarItems(cache.items, enabledIds, {
    days: options?.days ?? 30,
    month: options?.month,
    minMinutes: options?.minMinutes ?? 10,
  });
  const picks = await pickWeeklyHighlightsWithAi(pool);
  await withRadarLock(async () => {
    const latest = await loadRadarCache();
    latest.aiPicks = picks;
    latest.aiPicksAt = Date.now();
    await saveRadarCache(latest);
  });
  return picks;
}
