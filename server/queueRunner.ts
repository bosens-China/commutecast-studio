import { optimizeScript } from './ai.ts';
import { processAudioExtract } from './audio.ts';
import { loadConfig } from './config.ts';
import {
  buildBindingsForSpeakers,
  type CastHint,
  type ParsedChapterDraft,
  parseDirectPodcastScript,
} from './directScriptParser.ts';
import { synthesizeEpisode } from './synthesize.ts';
import type { QueueTask, TtsEngine } from './types.ts';
import { listCustomVoices } from './voices.ts';
import { wsHub } from './ws.ts';
import { extractYouTubeTranscript } from './youtube.ts';

export { parseDirectPodcastScript } from './directScriptParser.ts';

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
        allowSingleDefaultFallback: true,
        jobId: task.id,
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
      if (!ytRes.hasCaptions || !ytRes.rawText)
        throw new Error(ytRes.reason || '该视频无公开字幕，请附加音频后重试。');
      transcript = ytRes.rawText;
    } else {
      transcript = (task.rawInputText || '').trim();
      if (!transcript) throw new Error('粘贴文本内容为空。');
    }

    if (isCancelled()) return;
    const customVoices = await listCustomVoices();
    let podcastTitle = title;
    let castHints: CastHint[] = [];
    let chapters: ParsedChapterDraft[] = [];

    if (kind === 'text' && task.skipRewrite) {
      const parsed = parseDirectPodcastScript(transcript, title);
      if (parsed.chapters.length === 0)
        throw new Error('未能从粘贴内容中解析出有效播客台词，请检查格式。');
      podcastTitle = parsed.title;
      castHints = parsed.cast;
      chapters = parsed.chapters;
    } else {
      const hasPaidGeminiKey = Boolean(
        config.geminiPaidApiKey?.trim() || process.env.GEMINI_PAID_API_KEY?.trim()
      );
      const enableSearch = Boolean(
        config.enableSearchGrounding && hasPaidGeminiKey && config.geminiKeyPolicy !== 'free-only'
      );

      await patchTask(task.id, {
        title,
        originalTitle,
        coverPath,
        coverUrl,
        author,
        videoDescription: description,
        charCount: transcript.length,
        stage: 'rewriting',
        stageMessage: enableSearch
          ? '正在按 Skill v2 协议改写中文播客脚本（含 Google 搜索核实）...'
          : '正在按 Skill v2 协议改写中文播客脚本...',
        progressPct: 50,
      });
      const rewrite = await optimizeScript({
        transcript,
        presetId: task.presetId,
        mode: task.mode ?? 'auto',
        targetChapterMinutes: task.targetChapterMinutes ?? config.defaultChapterTargetMinutes,
        enableSearch,
        customNote: task.customNote,
        videoTitle: title,
        videoDescription: description,
        ttsEngine,
        voiceCount: Math.max(2, customVoices.length),
        voices: customVoices.slice(0, 4).map((v) => `${v.name}（${v.persona || '自定义音色'}）`),
        jobId: task.id,
      });
      podcastTitle = rewrite.title || title;
      castHints = rewrite.cast;
      chapters =
        rewrite.chapters.length > 0
          ? rewrite.chapters.map((ch) => ({
              title: ch.title,
              outline: ch.outline,
              segments: ch.segments,
            }))
          : [{ title: podcastTitle, outline: rewrite.outline, segments: rewrite.segments }];
    }

    if (isCancelled()) return;
    let totalDuration = 0;
    let firstEpisodeId: string | undefined;
    let lastFileName = '';

    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const isMulti = chapters.length > 1;
      const epTitle = isMulti
        ? ch.title.startsWith(podcastTitle)
          ? ch.title
          : `${podcastTitle} · 第${i + 1}章 ${ch.title}`
        : podcastTitle;

      await patchTask(task.id, {
        title: podcastTitle,
        originalTitle,
        coverPath,
        stage: 'synthesizing',
        stageMessage: isMulti
          ? `正在合成第 ${i + 1}/${chapters.length} 章「${ch.title}」...`
          : '正在进行多角色语音合成并落盘 MP3...',
        progressPct: Math.min(96, 70 + Math.round((i / chapters.length) * 26)),
      });

      const speakers = Array.from(new Set(ch.segments.map((s) => s.speaker)));
      const synth = await synthesizeEpisode({
        title: epTitle,
        originalTitle,
        coverPath,
        coverUrl,
        groupId: isMulti ? (task.groupId ? `${task.groupId}-ch${i + 1}` : undefined) : task.groupId,
        branchLabel: task.branchLabel,
        sourceJobId,
        sourceUrl: task.url,
        sourceAuthor: author,
        outline: ch.outline,
        segments: ch.segments,
        speakerBindings: buildBindingsForSpeakers(speakers, ttsEngine, customVoices, castHints),
        ttsEngine,
        allowSingleDefaultFallback: true,
        jobId: isMulti ? `${task.id}-ch${i + 1}` : task.id,
      });
      if (isCancelled()) return;
      if (!firstEpisodeId) firstEpisodeId = synth.episode.id;
      totalDuration += synth.episode.durationSec;
      lastFileName = synth.episode.fileName;
    }

    await patchTask(task.id, {
      status: 'completed',
      stage: 'done',
      stageMessage:
        chapters.length > 1
          ? `已完成 ${chapters.length} 章播客（最新：${lastFileName}）`
          : `已完成：${lastFileName}`,
      progressPct: 100,
      completedAt: Date.now(),
      episodeId: firstEpisodeId,
      durationSec: Number(totalDuration.toFixed(2)),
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
