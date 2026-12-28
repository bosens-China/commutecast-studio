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
