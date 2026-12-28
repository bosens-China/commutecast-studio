import type { ChapterTargetMinutes, PodcastMode } from './workflow';

export type ProjectStatus = 'extracting' | 'planning' | 'ready' | 'failed';
export type ChapterStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed';

export interface ProjectChapter {
  id: string;
  projectId: string;
  chapterIndex: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary?: string;
  outline: string[];
  suggestedMode?: PodcastMode;
  estimatedMinutes?: number;
  recommendedMinutes?: number;
  densityReason?: string;
  status: ChapterStatus;
  episodeId?: string;
  queueTaskId?: string;
  errorMessage?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface SourceProjectSummary {
  id: string;
  sourceType?: 'youtube' | 'audio' | 'text';
  sourceUrl: string;
  videoId?: string;
  sourceJobId?: string;
  title: string;
  originalTitle?: string;
  author?: string;
  description?: string;
  coverPath?: string;
  coverUrl?: string;
  durationSec: number;
  charCount: number;
  language?: string;
  status: ProjectStatus;
  targetChapterMinutes?: ChapterTargetMinutes;
  errorMessage?: string;
  chapterCount: number;
  completedChapterCount: number;
  queuedChapterCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SourceProjectDetail extends SourceProjectSummary {
  chapters: ProjectChapter[];
}
