import type {
  ChapterTargetMinutes,
  PodcastCastMember,
  PodcastChapter,
  PodcastMode,
  PronunciationHint,
  RewriteModel,
  RewriteQualityReport,
  ScriptSegment,
  TtsEngine,
} from '../../types';
import { PODCAST_MODE_LABELS, parseChapterPodcastScript } from '../../utils/podcastPipeline';

export interface InAppRewriteResult {
  title: string;
  chapters: PodcastChapter[];
  meta: {
    modeReason?: string;
    qualityReport?: RewriteQualityReport | null;
    cast?: PodcastCastMember[];
    pronunciationHints?: PronunciationHint[];
  };
  searchInfo: string | null;
}

interface RawChapterPayload {
  id?: string;
  index?: number;
  title?: string;
  timeRange?: string;
  format?: string;
  outline?: string[];
  roleHints?: Record<string, string>;
  segments?: ScriptSegment[];
}

export async function requestInAppRewrite(params: {
  transcript: string;
  presetId: string;
  mode: PodcastMode;
  targetChapterMinutes: ChapterTargetMinutes;
  model: RewriteModel;
  enableSearch: boolean;
  customNote: string;
  videoTitle: string;
  videoDescription: string;
  durationSec?: number;
  sourceDetectedSpeakers?: number;
  ttsEngine: TtsEngine;
  voiceNames: string[];
  jobId?: string;
}): Promise<InAppRewriteResult> {
  const res = await fetch('/api/script/optimize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      transcript: params.transcript,
      presetId: params.presetId,
      mode: params.mode,
      targetChapterMinutes: params.targetChapterMinutes,
      model: params.model,
      enableSearch: params.enableSearch,
      customNote: params.customNote,
      videoTitle: params.videoTitle,
      videoDescription: params.videoDescription,
      durationSec: params.durationSec,
      sourceDetectedSpeakers: params.sourceDetectedSpeakers,
      ttsEngine: params.ttsEngine,
      voiceCount: Math.max(1, params.voiceNames.length),
      voices: params.voiceNames,
      jobId: params.jobId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    title?: string;
    modeReason?: string;
    qualityReport?: RewriteQualityReport;
    cast?: PodcastCastMember[];
    pronunciationHints?: PronunciationHint[];
    chapters?: RawChapterPayload[];
    markdown?: string;
    segments?: ScriptSegment[];
    outline?: string[];
    searchGrounded?: boolean;
    modelUsed?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || '站内 AI 改写失败，请重试。');
  }

  const baseMeta = {
    modeReason: typeof data.modeReason === 'string' ? data.modeReason : undefined,
    qualityReport: data.qualityReport,
    cast: Array.isArray(data.cast) ? data.cast : undefined,
    pronunciationHints: Array.isArray(data.pronunciationHints)
      ? data.pronunciationHints
      : undefined,
  };
  const searchInfo = data.searchGrounded
    ? `已使用 ${data.modelUsed || params.model} 并开启联网核实人名与专有名词`
    : data.modelUsed
      ? `已使用 ${data.modelUsed} 完成改写`
      : null;

  if (Array.isArray(data.chapters) && data.chapters.length > 0) {
    const mappedChapters: PodcastChapter[] = data.chapters.map((ch, idx) => ({
      id: ch.id || `ch-${idx + 1}`,
      index: ch.index ?? idx + 1,
      title: ch.title || `章节 ${idx + 1}`,
      timeRange: ch.timeRange,
      format: ch.format,
      outline: Array.isArray(ch.outline) ? ch.outline : [],
      roleHints: ch.roleHints
        ? Object.entries(ch.roleHints).map(([speaker, style]) => ({ speaker, style }))
        : [],
      segments: Array.isArray(ch.segments) ? ch.segments : [],
    }));
    return {
      title: data.title || params.videoTitle || '耳畔精选播客',
      chapters: mappedChapters,
      meta: baseMeta,
      searchInfo,
    };
  }

  if (typeof data.markdown === 'string' && data.markdown.trim()) {
    const doc = parseChapterPodcastScript(data.markdown);
    if (doc.chapters.length > 0) {
      return {
        title: doc.podcastTitle || data.title || params.videoTitle || '耳畔精选播客',
        chapters: doc.chapters,
        meta: {
          modeReason: baseMeta.modeReason || doc.modeReason,
          qualityReport: baseMeta.qualityReport,
          cast: baseMeta.cast || doc.cast,
          pronunciationHints: baseMeta.pronunciationHints,
        },
        searchInfo,
      };
    }
  }

  const singleTitle = data.title || params.videoTitle || '耳畔精选播客';
  return {
    title: singleTitle,
    chapters: [
      {
        id: 'ch-1',
        index: 1,
        title: singleTitle,
        format: PODCAST_MODE_LABELS[params.mode].label,
        outline: Array.isArray(data.outline) ? data.outline : [],
        roleHints: [],
        segments: Array.isArray(data.segments) ? data.segments : [],
      },
    ],
    meta: baseMeta,
    searchInfo,
  };
}
