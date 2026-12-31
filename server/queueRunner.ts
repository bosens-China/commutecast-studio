import { processAudioExtract } from './audio.ts';
import { loadConfig, loadJobData } from './config.ts';
import { getProjectByVideoId, upsertSourceProject } from './db/projectsRepo.ts';
import {
  type CastHint,
  type ParsedChapterDraft,
  parseDirectPodcastScript,
} from './directScriptParser.ts';
import { synthesizeTaskChapters } from './dualTtsRunner.ts';
import { syncChapterOnTaskCancel } from './longVideo/chapterQueue.ts';
import { generateSingleChapterSync, planProjectById } from './longVideo/projectService.ts';
import { rewriteQueuedTaskScript } from './queueRewriteHelper.ts';
import type { PronunciationHint } from './scriptValidator.ts';
import { synthesizeEpisode } from './synthesize.ts';
import type { QueueTask, TranscriptLine, TtsEngine } from './types.ts';
import { listCustomVoices } from './voices.ts';
import { wsHub } from './ws.ts';
import { extractYouTubeTranscript } from './youtube.ts';

export { parseDirectPodcastScript } from './directScriptParser.ts';

const LONG_VIDEO_THRESHOLD_SEC = 3600;

export async function runQueuedPodcastTask(params: {
  task: QueueTask;
  patchTask: (id: string, patch: Partial<QueueTask>) => Promise<void>;
  isCancelled: () => boolean;
}): Promise<void> {
  const { task, patchTask, isCancelled } = params;
  const kind = task.kind ?? 'youtube';

  try {
    const config = await loadConfig();
    const ttsEngine: TtsEngine = task.ttsEngine ?? config.ttsEngine;

    if (kind === 'chapter') {
      const cp = task.chapterPayload;
      if (!cp?.projectId || !cp?.chapterId) {
        throw new Error('章节任务缺少关联的项目或章节信息。');
      }
      await patchTask(task.id, {
        status: 'running',
        stage: 'rewriting',
        stageMessage: `正在准备第 ${cp.chapterIndex} 章「${cp.chapterTitle}」切片字幕...`,
        progressPct: 12,
        attempts: task.attempts + 1,
        startedAt: Date.now(),
        errorMessage: undefined,
      });
      if (isCancelled()) {
        syncChapterOnTaskCancel(task);
        return;
      }
      const result = await generateSingleChapterSync({
        projectId: cp.projectId,
        chapterId: cp.chapterId,
        mode: task.mode,
        targetChapterMinutes: task.targetChapterMinutes ?? config.defaultChapterTargetMinutes,
        model: cp.model,
        customNote: task.customNote,
        ttsEngine,
        dualTtsCompare: task.dualTtsCompare,
        enableSearch: cp.enableSearch,
        allowDuplicateVoices: Boolean(cp.allowDuplicateVoices),
        jobId: task.id,
        onProgress: async (stage, progressPct, stageMessage) => {
          await patchTask(task.id, { stage, progressPct, stageMessage });
        },
        isCancelled,
      });
      if (isCancelled()) {
        syncChapterOnTaskCancel(task);
        return;
      }
      await patchTask(task.id, {
        status: 'completed',
        stage: 'done',
        stageMessage:
          result.stageMessage || `第 ${cp.chapterIndex} 章已完成：${result.episode.fileName}`,
        progressPct: 100,
        completedAt: Date.now(),
        projectId: cp.projectId,
        episodeId: result.episode.id,
        durationSec: result.episode.durationSec,
      });
      return;
    }

    if (kind === 'branch') {
      if (!task.branchPayload || task.branchPayload.segments.length === 0)
        throw new Error('分支任务缺少可合成的台词脚本。');
      await patchTask(task.id, {
        status: 'running',
        stage: 'synthesizing',
        stageMessage: `正在合成新分支版本「${task.branchLabel || task.title}」...`,
        progressPct: 35,
        attempts: task.attempts + 1,
        startedAt: Date.now(),
        errorMessage: undefined,
      });
      if (isCancelled()) return;
      const synth = await synthesizeEpisode({
        title: task.title,
        originalTitle: task.originalTitle,
        coverPath: task.coverPath,
        coverUrl: task.coverUrl,
        groupId: task.groupId,
        branchLabel: task.branchLabel,
        parentEpisodeId: task.parentEpisodeId,
        sourceUrl: task.branchPayload.sourceUrl || task.url,
        sourceAuthor: task.branchPayload.sourceAuthor || task.author,
        outline: task.branchPayload.outline,
        segments: task.branchPayload.segments,
        speakerBindings: task.branchPayload.speakerBindings,
        ttsEngine,
        allowDuplicateVoices: Boolean(task.branchPayload.allowDuplicateVoices),
        pronunciationHints: task.branchPayload.pronunciationHints,
        jobId: task.id,
        onProgress: (progressPct, stageMessage) =>
          patchTask(task.id, { progressPct: Math.min(98, progressPct), stageMessage }),
      });
      if (isCancelled()) return;
      await patchTask(task.id, {
        status: 'completed',
        stage: 'done',
        stageMessage: `新分支已完成：${synth.episode.fileName}`,
        progressPct: 100,
        completedAt: Date.now(),
        episodeId: synth.episode.id,
        durationSec: synth.episode.durationSec,
      });
      return;
    }

    await patchTask(task.id, {
      status: 'running',
      stage: kind === 'text' ? 'rewriting' : 'extracting',
      stageMessage:
        kind === 'audio'
          ? `正在流式转写本地音视频：${task.attachedAudioName || task.title}...`
          : kind === 'text'
            ? task.skipRewrite
              ? '正在解析播客脚本...'
              : '正在按 Skill v2 协议改写粘贴文本...'
            : '正在提取 YouTube 字幕、封面与中文标题...',
      progressPct: 12,
      attempts: task.attempts + 1,
      startedAt: Date.now(),
      errorMessage: undefined,
    });

    let transcript = '';
    let title = task.title;
    let originalTitle = task.originalTitle;
    let coverPath = task.coverPath;
    let coverUrl = task.coverUrl;
    let author =
      task.author ||
      (kind === 'text' ? '粘贴文本' : kind === 'audio' ? '本地音视频' : 'YouTube 频道');
    let description = task.videoDescription;
    let sourceJobId: string | undefined;
    let sourceDurationSec: number | undefined;
    let sourceLines: TranscriptLine[] | undefined;

    if (kind === 'audio' || (kind === 'youtube' && task.attachedAudioPath)) {
      if (!task.attachedAudioPath) throw new Error('音频任务缺少本地音频文件路径。');
      await patchTask(task.id, {
        stage: 'transcribing',
        stageMessage: `正在流式转写音频：${task.attachedAudioName || task.title}...`,
        progressPct: 28,
      });
      const audioRes = await processAudioExtract({
        filePath: task.attachedAudioPath,
        title: task.title,
        asrMode: config.asrMode,
      });
      transcript = audioRes.rawText;
      sourceJobId = audioRes.jobId;
      sourceDurationSec = audioRes.durationSec;
      sourceLines = audioRes.lines;
    } else if (kind === 'youtube') {
      const ytRes = await extractYouTubeTranscript({
        url: task.url,
        windowMinutes: config.defaultWindowMinutes,
        cookiesBrowser: config.defaultCookiesBrowser,
      });
      title = ytRes.meta.title;
      originalTitle = ytRes.meta.originalTitle;
      coverPath = ytRes.meta.coverPath;
      coverUrl = ytRes.meta.coverUrl || ytRes.meta.thumbnailUrl;
      author = ytRes.meta.author;
      description = ytRes.meta.description;
      sourceJobId = ytRes.jobId;
      sourceDurationSec = ytRes.meta.durationSec;
      sourceLines = ytRes.lines;
      if (!ytRes.hasCaptions || !ytRes.rawText)
        throw new Error(ytRes.reason || '该视频无公开字幕，请附加音频后重试。');
      transcript = ytRes.rawText;

      // Videos > 60 minutes: auto-create/reuse source_project & plan chapters instead of blindly synthesizing all hours
      if ((ytRes.meta.durationSec ?? 0) > LONG_VIDEO_THRESHOLD_SEC && ytRes.jobId) {
        if (isCancelled()) return;
        const targetMinutes = task.targetChapterMinutes ?? config.defaultChapterTargetMinutes;
        const existingProj = getProjectByVideoId(ytRes.meta.videoId);
        const existingJob = existingProj ? await loadJobData(existingProj.sourceJobId) : null;
        const hasValidJob = Boolean(existingJob && existingJob.lines.length > 0);
        const canReuseReady = Boolean(
          existingProj &&
          hasValidJob &&
          existingProj.status === 'ready' &&
          existingProj.chapters.length > 0
        );
        const project = canReuseReady
          ? existingProj!
          : upsertSourceProject({
              id: existingProj?.id,
              sourceType: 'youtube',
              videoId: ytRes.meta.videoId,
              sourceUrl: ytRes.meta.url,
              sourceJobId: ytRes.jobId,
              title,
              originalTitle,
              author,
              description,
              coverPath,
              coverUrl,
              durationSec: ytRes.meta.durationSec ?? 0,
              charCount: ytRes.charCount ?? transcript.length,
              language: ytRes.language,
              status: 'planning',
              targetChapterMinutes: targetMinutes,
            });
        wsHub.emitProjectUpdated(project);

        await patchTask(task.id, {
          title,
          originalTitle,
          coverPath,
          coverUrl,
          author,
          videoDescription: description,
          charCount: transcript.length,
          projectId: project.id,
          stage: 'rewriting',
          stageMessage: `检测到超长视频（约 ${Math.round((ytRes.meta.durationSec ?? 0) / 60)} 分钟），正在规划全片章节目录...`,
          progressPct: 45,
        });

        const planned = canReuseReady
          ? project
          : await planProjectById(project.id, {
              targetChapterMinutes: targetMinutes,
              jobId: task.id,
            });
        if (isCancelled()) return;

        await patchTask(task.id, {
          status: 'completed',
          stage: 'done',
          stageMessage: task.dualTtsCompare
            ? `已为超长视频规划 ${planned.chapters.length} 个章节，请前往章节本勾选生成（双引擎对比可在播客库对单章用“编辑分支”合成对比版）`
            : `已为超长视频规划 ${planned.chapters.length} 个章节，请前往章节本勾选要生成的章节`,
          progressPct: 100,
          completedAt: Date.now(),
          projectId: planned.id,
          durationSec: ytRes.meta.durationSec,
        });
        return;
      }
    } else {
      transcript = (task.rawInputText || '').trim();
      if (!transcript) throw new Error('粘贴文本内容为空。');
    }

    if (isCancelled()) return;
    const customVoices = await listCustomVoices();
    let podcastTitle = title;
    let castHints: CastHint[] = [];
    let chapters: ParsedChapterDraft[] = [];
    let pronunciationHints: PronunciationHint[] | undefined;

    if (kind === 'text' && task.skipRewrite) {
      const parsed = parseDirectPodcastScript(transcript, title);
      if (parsed.chapters.length === 0)
        throw new Error('未能从粘贴内容中解析出有效播客台词，请检查格式。');
      podcastTitle = parsed.title;
      castHints = parsed.cast;
      chapters = parsed.chapters;
    } else {
      const rewritten = await rewriteQueuedTaskScript({
        task,
        kind,
        config,
        ttsEngine,
        transcript,
        title,
        originalTitle,
        coverPath,
        coverUrl,
        author,
        description,
        sourceDurationSec,
        sourceLines,
        customVoices,
        patchTask,
      });
      podcastTitle = rewritten.podcastTitle;
      castHints = rewritten.castHints;
      chapters = rewritten.chapters;
      pronunciationHints = rewritten.pronunciationHints;
    }

    if (isCancelled()) return;
    const synthResult = await synthesizeTaskChapters({
      task,
      ttsEngine,
      podcastTitle,
      originalTitle,
      coverPath,
      coverUrl,
      author,
      sourceJobId,
      sourceDurationSec,
      chapters,
      customVoices,
      castHints,
      pronunciationHints,
      patchTask,
      isCancelled,
    });
    if (synthResult.cancelled || isCancelled()) return;

    await patchTask(task.id, {
      status: 'completed',
      stage: 'done',
      stageMessage: synthResult.stageMessage,
      progressPct: 100,
      completedAt: Date.now(),
      episodeId: synthResult.firstEpisodeId,
      durationSec: Number(synthResult.totalDuration.toFixed(2)),
    });
  } catch (err) {
    if (isCancelled()) return;
    const msg = err instanceof Error ? err.message : '队列任务执行失败';
    await patchTask(task.id, {
      status: 'failed',
      stage: 'idle',
      stageMessage: '执行失败',
      errorMessage: msg,
    });
    wsHub.emitError(task.id, { message: msg, code: 'QUEUE_TASK_FAILED', recoverable: true });
  }
}
