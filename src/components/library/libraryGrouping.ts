import type { PodcastEpisode, SourceProjectSummary } from '../../types';
import { compareChapterEpisodes, resolveChapterOrder } from '../../hooks/playQueueUtils';

interface EpisodeBranchGroup {
  groupId: string;
  latestCreatedAt: number;
  branches: PodcastEpisode[];
  primaryEpisode: PodcastEpisode;
  projectId?: string;
  chapterId?: string;
  chapterIndex?: number;
}

export interface SeriesLibraryItem {
  kind: 'series';
  projectId: string;
  title: string;
  originalTitle?: string;
  author: string;
  sourceUrl?: string;
  coverUrl?: string;
  coverEpisode: PodcastEpisode;
  latestCreatedAt: number;
  totalDurationSec: number;
  totalChapterCount?: number;
  generatedChapterCount: number;
  episodeCount: number;
  chapters: EpisodeBranchGroup[];
  allEpisodes: PodcastEpisode[];
}

interface SingleLibraryItem {
  kind: 'single';
  groupId: string;
  latestCreatedAt: number;
  branches: PodcastEpisode[];
}

export type LibraryDisplayItem = SeriesLibraryItem | SingleLibraryItem;

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function openSafeExternalUrl(url?: string | null): void {
  if (!isSafeHttpUrl(url)) return;
  window.open(url!.trim(), '_blank', 'noopener,noreferrer');
}

export function filterEpisodesByQuery(
  episodes: PodcastEpisode[],
  projectTitleMap: Map<string, string>,
  query: string
): PodcastEpisode[] {
  const q = query.trim().toLowerCase();
  if (!q) return episodes;
  return episodes.filter(
    (ep) =>
      ep.title.toLowerCase().includes(q) ||
      (ep.originalTitle?.toLowerCase().includes(q) ?? false) ||
      (ep.projectId
        ? (projectTitleMap.get(ep.projectId)?.toLowerCase().includes(q) ?? false)
        : false) ||
      ep.sourceAuthor.toLowerCase().includes(q) ||
      (ep.branchLabel?.toLowerCase().includes(q) ?? false) ||
      ep.engineLabel.toLowerCase().includes(q) ||
      ep.speakers.some((s) => s.toLowerCase().includes(q))
  );
}

export function revealEpisodeInFolder(ep: PodcastEpisode): void {
  void fetch(`/api/episodes/${encodeURIComponent(ep.id)}/reveal`, { method: 'POST' }).catch(
    () => {}
  );
}

export function formatShortEpisodeDate(ts: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

export function compactEngineLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.includes('gemini')) return 'Gemini TTS';
  if (
    lower.includes('qwen') ||
    lower.includes('mlx') ||
    lower.includes('本地') ||
    lower.includes('local')
  ) {
    return '本地 TTS';
  }
  if (lower.includes('mimo') || lower.includes('小米')) return 'MiMo TTS';
  return trimmed.replace(/\s*[（(][^）)]*[）)]?\s*$/, '').trim() || trimmed;
}

export function formatBranchLabel(branchLabel?: string, engineLabel?: string): string {
  const raw = branchLabel?.trim();
  if (!raw) return engineLabel ? compactEngineLabel(engineLabel) : '';
  const cleaned = raw.replace(/\s*[（(][^）)]*[）)]?\s*$/, '').trim();
  return cleaned || raw;
}

export function formatSeriesChapterTitle(episodeTitle: string, seriesTitle: string): string {
  let text = episodeTitle.trim();
  const prefix = seriesTitle.trim();
  if (prefix && text.toLowerCase().startsWith(prefix.toLowerCase())) {
    const rest = text
      .slice(prefix.length)
      .replace(/^[\s·\-—–:：|/]+/, '')
      .trim();
    if (rest) text = rest;
  }
  const withoutChapterPrefix = text.replace(/^第\s*\d+\s*章[\s·\-—–:：|/]*/, '').trim();
  return withoutChapterPrefix || text;
}

export function downloadEpisodeAudio(ep: PodcastEpisode): void {
  const isMp3 = ep.audioMimeType.includes('mpeg') || ep.audioMimeType.includes('mp3');
  const ext = isMp3 ? 'mp3' : 'wav';
  const safeTitle = ep.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
  const baseUrl = ep.audioUrl || `/api/episodes/${encodeURIComponent(ep.id)}/audio`;
  const downloadUrl = baseUrl.includes('?') ? `${baseUrl}&download=1` : `${baseUrl}?download=1`;
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = `${safeTitle || 'commutecast-episode'}.${ext}`;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function normalizeSeriesTitle(
  project: SourceProjectSummary | undefined,
  chapters: EpisodeBranchGroup[]
): string {
  if (project?.title?.trim()) return project.title.trim();
  const firstTitle = chapters[0]?.primaryEpisode.title ?? '未命名系列';
  return firstTitle.replace(/\s*[·\-—]\s*第\s*\d+\s*章.*$/, '').trim() || firstTitle;
}

export function buildLibraryDisplayItems(
  episodes: PodcastEpisode[],
  projects: SourceProjectSummary[]
): LibraryDisplayItem[] {
  const groupMap = new Map<string, PodcastEpisode[]>();
  for (const ep of episodes) {
    const key = ep.groupId || ep.id;
    const list = groupMap.get(key);
    if (list) list.push(ep);
    else groupMap.set(key, [ep]);
  }

  const branchGroups: EpisodeBranchGroup[] = Array.from(groupMap.entries()).map(
    ([groupId, list]) => {
      const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
      const primary = sorted[0];
      const detectedOrder = resolveChapterOrder(primary);
      return {
        groupId,
        latestCreatedAt: primary?.createdAt ?? 0,
        branches: sorted,
        primaryEpisode: primary,
        projectId: primary?.projectId,
        chapterId: primary?.chapterId,
        chapterIndex: Number.isFinite(detectedOrder) ? detectedOrder : undefined,
      };
    }
  );

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const byProject = new Map<string, EpisodeBranchGroup[]>();
  const standaloneGroups: EpisodeBranchGroup[] = [];

  for (const group of branchGroups) {
    if (group.projectId) {
      const list = byProject.get(group.projectId);
      if (list) list.push(group);
      else byProject.set(group.projectId, [group]);
    } else {
      standaloneGroups.push(group);
    }
  }

  const items: LibraryDisplayItem[] = [];

  for (const [projectId, groups] of byProject.entries()) {
    const distinctChapters = new Set(groups.map((g) => g.chapterId || g.groupId));
    if (distinctChapters.size >= 2) {
      const sortedChapters = [...groups].sort((a, b) =>
        compareChapterEpisodes(a.primaryEpisode, b.primaryEpisode)
      );
      const project = projectMap.get(projectId);
      const allEpisodes = sortedChapters.flatMap((g) => g.branches);
      const latestCreatedAt = Math.max(...allEpisodes.map((e) => e.createdAt));
      const totalDurationSec = sortedChapters.reduce(
        (sum, g) => sum + (g.primaryEpisode.durationSec || 0),
        0
      );
      items.push({
        kind: 'series',
        projectId,
        title: normalizeSeriesTitle(project, sortedChapters),
        originalTitle: project?.originalTitle,
        author: project?.author || sortedChapters[0]?.primaryEpisode.sourceAuthor || '未知来源',
        sourceUrl: project?.sourceUrl || sortedChapters[0]?.primaryEpisode.sourceUrl,
        coverUrl: project?.coverUrl,
        coverEpisode: sortedChapters[0].primaryEpisode,
        latestCreatedAt,
        totalDurationSec,
        totalChapterCount:
          project && project.chapterCount >= sortedChapters.length
            ? project.chapterCount
            : undefined,
        generatedChapterCount: sortedChapters.length,
        episodeCount: allEpisodes.length,
        chapters: sortedChapters,
        allEpisodes,
      });
    } else {
      for (const group of groups) {
        items.push({
          kind: 'single',
          groupId: group.groupId,
          latestCreatedAt: group.latestCreatedAt,
          branches: group.branches,
        });
      }
    }
  }

  for (const group of standaloneGroups) {
    items.push({
      kind: 'single',
      groupId: group.groupId,
      latestCreatedAt: group.latestCreatedAt,
      branches: group.branches,
    });
  }

  items.sort((a, b) => b.latestCreatedAt - a.latestCreatedAt);
  return items;
}
