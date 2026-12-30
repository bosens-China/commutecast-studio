import { loadConfig, loadJobData } from '../config.ts';
import {
  getChapterById,
  getProjectById,
  getProjectByVideoId,
  replaceProjectChapters,
  updateChapterState,
  updateProjectStatus,
  upsertSourceProject,
} from '../db/projectsRepo.ts';
import { buildBindingsForSpeakers } from '../directScriptParser.ts';
import { synthesizeEpisode } from '../synthesize.ts';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  EpisodeRecord,
  GeminiRewriteModel,
  PodcastMode,
  ProjectChapter,
  SourceProjectDetail,
  TtsEngine,
} from '../types.ts';
import { resolveLocalVoiceContext } from '../voiceCapabilities.ts';
import { listCustomVoices } from '../voices.ts';
import { extractYouTubeVideoId } from '../windowing.ts';
import { wsHub } from '../ws.ts';
import { extractYouTubeTranscript } from '../youtube.ts';
import { formatChapterDisplayTitle } from './chapterQueue.ts';
import { planVideoChapters } from './chapterPlanner.ts';
import { type ChapterOutlineEntry, writeChapterScript } from './chapterWriter.ts';

export async function planProjectById(
  projectId: string,
  options?: {
    targetChapterMinutes?: ChapterTargetMinutes;
    model?: GeminiRewriteModel;
    force?: boolean;
    jobId?: string;
  }
): Promise<SourceProjectDetail> {
  const existing = getProjectById(projectId);
  if (!existing) {
    throw new Error('未找到对应的长视频项目。');
  }
  if (!options?.force && existing.chapters.length > 0 && existing.status === 'ready') {
    return existing;
  }

  const jobData = await loadJobData(existing.sourceJobId);
  if (!jobData || !jobData.lines || jobData.lines.length === 0) {
    throw new Error('该项目关联的原始时间戳字幕已缺失，请重新提取视频链接。');
  }

  const config = await loadConfig();
  const targetMinutes: ChapterTargetMinutes =
    options?.targetChapterMinutes ??
    existing.targetChapterMinutes ??
    config.defaultChapterTargetMinutes;

  const planningState = updateProjectStatus(existing.id, 'planning', null);
  if (planningState) wsHub.emitProjectUpdated(planningState);

  try {
    const planRes = await planVideoChapters({
      lines: jobData.lines,
      videoTitle: existing.title,
      videoDescription: existing.description,
      durationSec: existing.durationSec,
      targetChapterMinutes: targetMinutes,
      model: options?.model,
      jobId: options?.jobId,
    });

    replaceProjectChapters(
      existing.id,
      planRes.chapters.map((ch) => ({
        chapterIndex: ch.index,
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
      })),
      { preserveCompleted: false }
    );

    const ready = upsertSourceProject({
      id: existing.id,
      sourceType: existing.sourceType,
      videoId: existing.videoId,
      sourceUrl: existing.sourceUrl,
      sourceJobId: existing.sourceJobId,
      title: existing.title,
      originalTitle: existing.originalTitle,
      author: existing.author,
      description: existing.description,
      coverPath: existing.coverPath,
      coverUrl: existing.coverUrl,
      durationSec: existing.durationSec,
      charCount: existing.charCount,
      language: existing.language,
      status: 'ready',
      targetChapterMinutes: targetMinutes,
      errorMessage: undefined,
    });
    wsHub.emitProjectUpdated(ready);
    return ready;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '章节目录规划失败';
    const failed = updateProjectStatus(existing.id, 'failed', msg);
    if (failed) wsHub.emitProjectUpdated(failed);
    throw err;
  }
}

export async function ensureYouTubeProject(options: {
  url: string;
  autoPlan?: boolean;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: GeminiRewriteModel;
  cookiesBrowser?: CookiesBrowser;
  forceReplan?: boolean;
  jobId?: string;
}): Promise<{ project: SourceProjectDetail; reused: boolean }> {
  const videoId = extractYouTubeVideoId(options.url);
  if (!videoId) {
    throw new Error('链接格式不正确，仅支持官方 youtube.com 或 youtu.be 视频地址。');
  }

  const autoPlan = options.autoPlan !== false;
  const existing = getProjectByVideoId(videoId);
  if (existing) {
    const jobExists = await loadJobData(existing.sourceJobId);
    if (jobExists && jobExists.lines.length > 0) {
      if (autoPlan && (options.forceReplan || existing.chapters.length === 0)) {
        const planned = await planProjectById(existing.id, {
          targetChapterMinutes: options.targetChapterMinutes,
          model: options.model,
          force: options.forceReplan,
          jobId: options.jobId,
        });
        return { project: planned, reused: true };
      }
      return { project: existing, reused: true };
    }
  }

  const config = await loadConfig();
  const ytRes = await extractYouTubeTranscript({
    url: options.url,
    windowMinutes: config.defaultWindowMinutes,
    cookiesBrowser: options.cookiesBrowser ?? config.defaultCookiesBrowser,
  });
  if (!ytRes.hasCaptions || !ytRes.jobId || !ytRes.lines || ytRes.lines.length === 0) {
    throw new Error(ytRes.reason || '该视频无公开字幕，请附加音频后重试。');
  }

  const targetMinutes: ChapterTargetMinutes =
    options.targetChapterMinutes ?? config.defaultChapterTargetMinutes;
  const created = upsertSourceProject({
    id: existing?.id,
    sourceType: 'youtube',
    videoId: ytRes.meta.videoId,
    sourceUrl: ytRes.meta.url,
    sourceJobId: ytRes.jobId,
    title: ytRes.meta.title,
    originalTitle: ytRes.meta.originalTitle,
    author: ytRes.meta.author,
    description: ytRes.meta.description,
    coverPath: ytRes.meta.coverPath,
    coverUrl: ytRes.meta.coverUrl || ytRes.meta.thumbnailUrl,
    durationSec: ytRes.meta.durationSec ?? 0,
    charCount: ytRes.charCount ?? 0,
    language: ytRes.language,
    status: autoPlan ? 'planning' : 'ready',
    targetChapterMinutes: targetMinutes,
  });
  wsHub.emitProjectUpdated(created);

  if (!autoPlan) {
    return { project: created, reused: Boolean(existing) };
  }

  const planned = await planProjectById(created.id, {
    targetChapterMinutes: targetMinutes,
    model: options.model,
    force: true,
    jobId: options.jobId,
  });
  return { project: planned, reused: Boolean(existing) };
}

function toOutlineEntry(ch: ProjectChapter): ChapterOutlineEntry {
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

export async function generateSingleChapterSync(params: {
  projectId: string;
  chapterId: string;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: GeminiRewriteModel;
  customNote?: string;
  ttsEngine?: TtsEngine;
  allowDuplicateVoices?: boolean;
  enableSearch?: boolean;
  jobId?: string;
  onProgress?: (
    stage: 'rewriting' | 'synthesizing',
    progressPct: number,
    message: string
  ) => Promise<void> | void;
  isCancelled?: () => boolean;
}): Promise<{ episode: EpisodeRecord; chapter: ProjectChapter; project: SourceProjectDetail }> {
  const project = getProjectById(params.projectId);
  if (!project) throw new Error('未找到对应的长视频项目。');
  const chapter = getChapterById(params.chapterId);
  if (!chapter || chapter.projectId !== project.id) {
    throw new Error('未找到项目内对应的章节。');
  }

  updateChapterState(chapter.id, { status: 'running', errorMessage: null });
  const runningProject = getProjectById(project.id);
  if (runningProject) wsHub.emitProjectUpdated(runningProject);

  try {
    const jobData = await loadJobData(project.sourceJobId);
    if (!jobData || !jobData.lines || jobData.lines.length === 0) {
      throw new Error('该长视频项目的原始字幕文件不存在，无法切片生成章节。');
    }

    const config = await loadConfig();
    const ttsEngine: TtsEngine = params.ttsEngine ?? config.ttsEngine;
    const targetMinutes: ChapterTargetMinutes =
      params.targetChapterMinutes ??
      project.targetChapterMinutes ??
      config.defaultChapterTargetMinutes;
    const hasPaidGeminiKey = Boolean(
      config.geminiPaidApiKey?.trim() || process.env.GEMINI_PAID_API_KEY?.trim()
    );
    const enableSearch =
      params.enableSearch !== undefined
        ? Boolean(params.enableSearch)
        : Boolean(
            config.enableSearchGrounding &&
            hasPaidGeminiKey &&
            config.geminiKeyPolicy !== 'free-only'
          );

    await params.onProgress?.(
      'rewriting',
      25,
      `正在按章节切片精写第 ${chapter.chapterIndex} 章「${chapter.title}」...`
    );

    const rewrite = await writeChapterScript({
      lines: jobData.lines,
      videoTitle: project.title,
      videoDescription: project.description,
      allChapters: project.chapters.map(toOutlineEntry),
      targetChapter: toOutlineEntry(chapter),
      mode: params.mode ?? chapter.suggestedMode ?? 'auto',
      targetChapterMinutes: targetMinutes,
      model: params.model,
      enableSearch,
      customNote: params.customNote,
      ttsEngine,
      jobId: params.jobId,
      onProgress: async (progressPct, message) => {
        await params.onProgress?.('rewriting', progressPct, message);
      },
    });

    if (params.isCancelled?.()) {
      throw new Error('任务已手动取消');
    }

    await params.onProgress?.(
      'synthesizing',
      68,
      `正在合成第 ${chapter.chapterIndex} 章「${rewrite.chapterTitle}」音频并落盘 MP3...`
    );

    const customVoices = await listCustomVoices();
    const localCtx =
      ttsEngine === 'local' ? await resolveLocalVoiceContext(config, customVoices) : null;
    const speakers = Array.from(new Set(rewrite.segments.map((s) => s.speaker)));
    const epTitle = formatChapterDisplayTitle(
      project.title,
      chapter.chapterIndex,
      rewrite.chapterTitle
    );

    const synth = await synthesizeEpisode({
      title: epTitle,
      originalTitle: project.originalTitle,
      coverPath: project.coverPath,
      coverUrl: project.coverUrl,
      groupId: `${project.id}-ch${chapter.chapterIndex}`,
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
        ttsEngine,
        localCtx ? localCtx.effectiveCustomVoices : customVoices,
        rewrite.cast,
        localCtx ? localCtx.localPresetIds : [],
        config.defaultHostVoiceId
      ),
      ttsEngine,
      allowDuplicateVoices: params.allowDuplicateVoices,
      pronunciationHints: rewrite.pronunciationHints,
      jobId: params.jobId,
      onProgress: async (synthPct, message) => {
        const mapped = Math.min(98, 68 + Math.round((synthPct / 100) * 30));
        await params.onProgress?.('synthesizing', mapped, message);
      },
    });

    const updatedChapter = updateChapterState(chapter.id, {
      status: 'completed',
      episodeId: synth.episode.id,
      queueTaskId: null,
      errorMessage: null,
      draftScriptJson: JSON.stringify({
        title: rewrite.title,
        mode: rewrite.mode,
        cast: rewrite.cast,
        chapter: rewrite.chapter,
        ...(rewrite.pronunciationHints ? { pronunciationHints: rewrite.pronunciationHints } : {}),
      }),
    });
    const updatedProject = getProjectById(project.id)!;
    wsHub.emitProjectUpdated(updatedProject);

    return {
      episode: synth.episode,
      chapter: updatedChapter ?? chapter,
      project: updatedProject,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '章节生成失败';
    updateChapterState(chapter.id, {
      status: 'failed',
      queueTaskId: null,
      errorMessage: msg,
    });
    const failedProject = getProjectById(project.id);
    if (failedProject) wsHub.emitProjectUpdated(failedProject);
    throw err;
  }
}
