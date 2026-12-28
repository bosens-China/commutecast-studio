export type RadarGroupId =
  | 'frontend-build'
  | 'systems-langs'
  | 'ai-frontier'
  | 'econ-world'
  | 'custom';

export type RadarSourceKind = 'channel' | 'playlist';

export interface RadarGroupMeta {
  id: RadarGroupId;
  label: string;
  description: string;
}

export interface RadarSource {
  id: string;
  kind: RadarSourceKind;
  channelId?: string;
  playlistId?: string;
  handle?: string;
  name: string;
  group: RadarGroupId;
  description?: string;
  enabled: boolean;
  builtin: boolean;
  addedAt: number;
}

export interface RadarVideoItem {
  videoId: string;
  url: string;
  sourceId: string;
  sourceName: string;
  group: RadarGroupId;
  title: string;
  translatedTitle?: string;
  descriptionSnippet?: string;
  translatedDescription?: string;
  publishedAt: number;
  thumbnailUrl: string;
  views?: number;
  durationSec?: number;
  isShort: boolean;
  fetchedAt: number;
}

export interface RadarFeedError {
  sourceId: string;
  sourceName: string;
  message: string;
}

export interface RadarAiPick {
  videoId: string;
  title: string;
  reason: string;
}

export interface RadarCacheData {
  lastRefreshedAt: number | null;
  items: RadarVideoItem[];
  errors: RadarFeedError[];
  aiPicks?: RadarAiPick[];
  aiPicksAt?: number | null;
}

export interface RadarVideoView extends RadarVideoItem {
  inLibrary: boolean;
  inQueue: boolean;
}

export interface RadarMonthOption {
  key: string;
  label: string;
  count: number;
}

export interface RadarPayload {
  groups: RadarGroupMeta[];
  sources: RadarSource[];
  items: RadarVideoView[];
  availableMonths: RadarMonthOption[];
  allCachedCount: number;
  untranslatedCount: number;
  lastRefreshedAt: number | null;
  stale: boolean;
  errors: RadarFeedError[];
  hasGeminiKey: boolean;
  aiPicks: RadarAiPick[];
  aiPicksAt: number | null;
}
