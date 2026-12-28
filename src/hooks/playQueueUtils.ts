import type { PodcastEpisode } from '../types';

export type PlayMode = 'sequence' | 'loop-all' | 'loop-one';

export const PLAY_MODES: readonly PlayMode[] = ['sequence', 'loop-all', 'loop-one'];

export const PLAY_MODE_LABELS: Record<PlayMode, { label: string; shortLabel: string }> = {
  sequence: { label: '顺序播放（播完即停）', shortLabel: '顺序' },
  'loop-all': { label: '列表循环', shortLabel: '循环' },
  'loop-one': { label: '单集循环', shortLabel: '单集' },
};

export function resolveChapterOrder(ep: PodcastEpisode): number {
  if (typeof ep.chapterIndex === 'number' && Number.isFinite(ep.chapterIndex)) {
    return ep.chapterIndex;
  }
  const match = ep.title.match(/第\s*(\d+)\s*章/);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.POSITIVE_INFINITY;
}

export function compareChapterEpisodes(a: PodcastEpisode, b: PodcastEpisode): number {
  const ordA = resolveChapterOrder(a);
  const ordB = resolveChapterOrder(b);
  if (ordA !== ordB) return ordA - ordB;
  return a.createdAt - b.createdAt;
}

export function collectSeriesPlayQueue(
  target: PodcastEpisode,
  allEpisodes: PodcastEpisode[]
): PodcastEpisode[] {
  if (!target.projectId) return [target];

  const sameProject = allEpisodes.filter((ep) => ep.projectId === target.projectId);
  if (sameProject.length < 2) return [target];

  const byChapter = new Map<string, PodcastEpisode[]>();
  for (const ep of sameProject) {
    const key = ep.chapterId || ep.groupId || ep.id;
    const list = byChapter.get(key);
    if (list) list.push(ep);
    else byChapter.set(key, [ep]);
  }

  const targetKey = target.chapterId || target.groupId || target.id;
  if (!byChapter.has(targetKey)) {
    byChapter.set(targetKey, [target]);
  }

  if (byChapter.size < 2) return [target];

  const picked: PodcastEpisode[] = [];
  for (const [key, list] of byChapter.entries()) {
    if (key === targetKey) {
      picked.push(target);
    } else {
      const latest = [...list].sort((a, b) => b.createdAt - a.createdAt)[0];
      if (latest) picked.push(latest);
    }
  }

  picked.sort(compareChapterEpisodes);
  return picked;
}

export function reorderQueueItems<T>(items: T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= items.length ||
    toIdx >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIdx, 1);
  if (moved === undefined) return items;
  next.splice(toIdx, 0, moved);
  return next;
}

export function dedupeEpisodesById(list: PodcastEpisode[]): PodcastEpisode[] {
  const seen = new Set<string>();
  const out: PodcastEpisode[] = [];
  for (const ep of list) {
    if (!ep?.id || seen.has(ep.id)) continue;
    seen.add(ep.id);
    out.push(ep);
  }
  return out;
}
