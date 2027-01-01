import { buildBindingsForSpeakers } from '../directScriptParser.ts';
import { formatLocalCompareBranchLabel } from '../dualTtsRunner.ts';
import type { WriteChapterScriptResult } from './chapterWriter.ts';
import { formatChapterDisplayTitle } from './chapterQueue.ts';
import type { ChapterOutlineEntry } from './chapterPrompts.ts';
import { synthesizeEpisode } from '../synthesize.ts';
import { resolveHostVoiceRef } from '../ttsCapabilities.ts';
import type {
  AppConfig,
  EpisodeRecord,
  ProjectChapter,
  SourceProjectDetail,
  TtsEngine,
} from '../types.ts';
import { resolveLocalVoiceContext } from '../voiceCapabilities.ts';
import { listCustomVoices } from '../voices.ts';

export function toOutlineEntry(ch: ProjectChapter): ChapterOutlineEntry {
  return {
    index: ch.chapterIndex,
    title: ch.title,
    startSec: ch.startSec,
    endSec: ch.endSec,
    timeRange: ch.timeRange,
    summary: ch.summary,
    outline: ch.outline,
    suggestedMode: ch.suggestedMode,
    estimatedMinutes: ch.estimatedMinutes,
    recommendedMinutes: ch.recommendedMinutes,
    densityReason: ch.densityReason,
  };
}

export async function synthesizeChapterAudio(params: {
  project: SourceProjectDetail;
  chapter: ProjectChapter;
  rewrite: WriteChapterScriptResult;
  config: AppConfig;
  ttsEngine: TtsEngine;
  dualTtsCompare?: boolean;
  allowDuplicateVoices?: boolean;
  jobId?: string;
  onProgress?: (
    stage: 'rewriting' | 'synthesizing',
    progressPct: number,
    message: string
  ) => Promise<void> | void;
}): Promise<{ primaryEpisode: EpisodeRecord; stageMessage?: string }> {
  const { project, chapter, rewrite, config, ttsEngine } = params;
  const customVoices = await listCustomVoices();
  const needsLocal = Boolean(params.dualTtsCompare) || ttsEngine === 'local';
  const localCtx = needsLocal ? await resolveLocalVoiceContext(config, customVoices) : null;
  const speakers = Array.from(new Set(rewrite.segments.map((s) => s.speaker)));
  const epTitle = formatChapterDisplayTitle(
    project.title,
    chapter.chapterIndex,
    rewrite.chapterTitle
  );
  const localLabel = formatLocalCompareBranchLabel(config.ttsLocalModel);
  const progressMap: Record<TtsEngine, number> = { gemini: 0, local: 0 };
  const fmtErr = (r: unknown) => (r instanceof Error ? r.message : String(r ?? '未知错误'));

  const runSynth = (engine: TtsEngine, branchLabel?: string, subSuffix?: string) =>
    synthesizeEpisode({
      title: epTitle,
      originalTitle: project.originalTitle,
      coverPath: project.coverPath,
      coverUrl: project.coverUrl,
      groupId: `${project.id}-ch${chapter.chapterIndex}`,
      ...(branchLabel ? { branchLabel } : {}),
      sourceJobId: project.sourceJobId,
      projectId: project.id,
      chapterId: chapter.id,
      seriesTitle: project.title,
      sourceUrl: project.sourceUrl,
      sourceAuthor: project.author,
      outline: rewrite.outline,
      segments: rewrite.segments,
      speakerBindings: buildBindingsForSpeakers(
        speakers,
        engine,
        engine === 'local' && localCtx ? localCtx.effectiveCustomVoices : customVoices,
        rewrite.cast,
        engine === 'local' && localCtx ? localCtx.localPresetIds : [],
        resolveHostVoiceRef(config, engine),
        customVoices
      ),
      ttsEngine: engine,
      allowDuplicateVoices: params.allowDuplicateVoices,
      pronunciationHints: rewrite.pronunciationHints,
      jobId: params.jobId && subSuffix ? `${params.jobId.slice(0, 58)}-${subSuffix}` : params.jobId,
      onProgress: (pct, msg) => {
        progressMap[engine] = Math.max(progressMap[engine], Math.min(100, Math.round(pct)));
        const avg = params.dualTtsCompare
          ? Math.round((progressMap.gemini + progressMap.local) / 2)
          : progressMap[engine];
        const label = params.dualTtsCompare
          ? `并行双引擎合成中（云端 ${progressMap.gemini}% · ${localLabel} ${progressMap.local}%）...`
          : msg;
        return params.onProgress?.(
          'synthesizing',
          Math.min(98, 68 + Math.round((avg / 100) * 30)),
          label
        );
      },
    });

  if (!params.dualTtsCompare) {
    return { primaryEpisode: (await runSynth(ttsEngine)).episode };
  }

  const [gemRes, locRes] = await Promise.allSettled([
    runSynth('gemini', '云端 Gemini', 'gem'),
    runSynth('local', localLabel, 'loc'),
  ]);
  const gemOk = gemRes.status === 'fulfilled' ? gemRes.value : null;
  const locOk = locRes.status === 'fulfilled' ? locRes.value : null;
  if (!gemOk && !locOk) {
    const gErr = gemRes.status === 'rejected' ? fmtErr(gemRes.reason) : '';
    const lErr = locRes.status === 'rejected' ? fmtErr(locRes.reason) : '';
    throw new Error(`第 ${chapter.chapterIndex} 章双引擎合成均失败 — 云端：${gErr}；本地：${lErr}`);
  }
  const primaryEpisode = (gemOk ?? locOk)!.episode;
  const stageMessage =
    gemOk && locOk
      ? `第 ${chapter.chapterIndex} 章已完成云端 + 本地双版本：${gemOk.episode.fileName} / ${locOk.episode.fileName}`
      : gemOk
        ? `第 ${chapter.chapterIndex} 章云端已完成，${localLabel}失败：${fmtErr((locRes as PromiseRejectedResult).reason)}`
        : `第 ${chapter.chapterIndex} 章${localLabel}已完成，云端失败：${fmtErr((gemRes as PromiseRejectedResult).reason)}`;
  return { primaryEpisode, stageMessage };
}
