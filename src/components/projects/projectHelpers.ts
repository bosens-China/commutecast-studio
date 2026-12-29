import type { ChapterStatus, PodcastMode, ProjectStatus, SourceProjectSummary } from '../../types';
import { formatTimestamp } from '../../utils/podcastPipeline';

export const CHAPTER_MODE_SHORT: Record<PodcastMode, string> = {
  auto: '智能',
  solo: '单人精讲',
  dual: '双人对谈',
  multi: '多人讨论',
};

const PROJECT_STATUS_META: Record<ProjectStatus, { label: string; badgeClass: string }> = {
  extracting: {
    label: '提取字幕中',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
  planning: {
    label: '规划目录中',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
  ready: {
    label: '可按章生成',
    badgeClass: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  failed: {
    label: '规划失败',
    badgeClass: 'border-destructive/40 bg-destructive/10 text-destructive',
  },
};

export const CHAPTER_STATUS_META: Record<ChapterStatus, { label: string; badgeClass: string }> = {
  pending: {
    label: '未生成',
    badgeClass: 'border-border bg-muted/60 text-muted-foreground',
  },
  queued: {
    label: '排队中',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
  running: {
    label: '生成中',
    badgeClass: 'border-blue-600/35 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  },
  completed: {
    label: '已生成',
    badgeClass: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  failed: {
    label: '失败',
    badgeClass: 'border-destructive/40 bg-destructive/10 text-destructive',
  },
};

export function resolveProjectStatusDisplay(project: SourceProjectSummary): {
  label: string;
  badgeClass: string;
} {
  if (project.status === 'ready') {
    if (project.chapterCount > 0 && project.completedChapterCount >= project.chapterCount) {
      return {
        label: '全部已生成',
        badgeClass:
          'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      };
    }
    if (project.queuedChapterCount > 0) {
      return {
        label: `生成队列 ${project.queuedChapterCount} 章`,
        badgeClass: 'border-blue-600/35 bg-blue-500/10 text-blue-700 dark:text-blue-300',
      };
    }
    if (project.chapterCount === 0) {
      return {
        label: '待规划目录',
        badgeClass: 'border-border bg-muted/60 text-muted-foreground',
      };
    }
  }
  return PROJECT_STATUS_META[project.status] ?? PROJECT_STATUS_META.ready;
}

export function formatDurationCompact(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '时长未知';
  const totalMin = Math.round(sec / 60);
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  }
  return `${Math.max(1, totalMin)} 分钟`;
}

export function formatCharCountCompact(chars: number): string {
  if (!Number.isFinite(chars) || chars <= 0) return '0 字';
  if (chars >= 10000) return `${(chars / 10000).toFixed(1)} 万字`;
  return `${chars.toLocaleString('zh-CN')} 字`;
}

export function formatChapterTimeRange(
  timeRange: string | undefined,
  startSec: number,
  endSec: number
): string {
  if (timeRange && timeRange.trim()) return timeRange.trim();
  return `${formatTimestamp(startSec)} - ${formatTimestamp(endSec)}`;
}

export function extractProjectFromWsPayload(
  payload: Record<string, unknown>
): SourceProjectSummary | null {
  const candidate =
    payload.project && typeof payload.project === 'object'
      ? (payload.project as Record<string, unknown>)
      : payload;
  if (typeof candidate.id !== 'string' || !candidate.id) return null;
  if (typeof candidate.title !== 'string') return null;
  return candidate as unknown as SourceProjectSummary;
}

export function buildProjectQueueSignature(
  payload: Record<string, unknown>,
  projectId: string
): string | null {
  const tasks = (
    payload as {
      tasks?: Array<{ id?: string; projectId?: string; status?: string; episodeId?: string }>;
    }
  )?.tasks;
  if (!Array.isArray(tasks)) return null;
  return tasks
    .filter((t) => t.projectId === projectId)
    .map((t) => `${t.id ?? ''}:${t.status ?? ''}:${t.episodeId ?? ''}`)
    .join('|');
}
