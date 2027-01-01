import { optimizeScript } from './ai.ts';
import type { CastHint, ParsedChapterDraft } from './directScriptParser.ts';
import { writeChapterScript } from './longVideo/chapterWriter.ts';
import { formatTimeRange } from './longVideo/transcriptSlice.ts';
import type { PronunciationHint } from './scriptValidator.ts';
import type { AppConfig, QueueTask, TranscriptLine, TtsEngine, VoiceProfile } from './types.ts';

const LONG_VIDEO_THRESHOLD_SEC = 3600;
const DENSE_SINGLE_CHAPTER_MIN_SEC = 1200; // 20 min -> route 20-60m talks through chapterWriter

export function shouldUseSingleChapterWriter(params: {
  kind: QueueTask['kind'];
  sourceDurationSec?: number;
  sourceLines?: TranscriptLine[];
}): boolean {
  return Boolean(
    (params.kind === 'youtube' || params.kind === 'audio') &&
    params.sourceLines &&
    params.sourceLines.length > 0 &&
    params.sourceDurationSec !== undefined &&
    params.sourceDurationSec >= DENSE_SINGLE_CHAPTER_MIN_SEC &&
    params.sourceDurationSec <= LONG_VIDEO_THRESHOLD_SEC
  );
}

export async function rewriteQueuedTaskScript(params: {
  task: QueueTask;
  kind: NonNullable<QueueTask['kind']>;
  config: AppConfig;
  ttsEngine: TtsEngine;
  transcript: string;
  title: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  author: string;
  description?: string;
  sourceDurationSec?: number;
  sourceLines?: TranscriptLine[];
  customVoices: VoiceProfile[];
  patchTask: (id: string, patch: Partial<QueueTask>) => Promise<void>;
}): Promise<{
  podcastTitle: string;
  castHints: CastHint[];
  chapters: ParsedChapterDraft[];
  pronunciationHints?: PronunciationHint[];
}> {
  const { task, kind, config, ttsEngine, transcript, title, description, customVoices, patchTask } =
    params;
  const hasPaidGeminiKey = Boolean(
    config.geminiPaidApiKey?.trim() || process.env.GEMINI_PAID_API_KEY?.trim()
  );
  const enableSearch = Boolean(
    config.textLlmProvider === 'gemini' &&
    config.enableSearchGrounding &&
    hasPaidGeminiKey &&
    config.geminiKeyPolicy !== 'free-only'
  );
  const targetChapterMinutes = task.targetChapterMinutes ?? config.defaultChapterTargetMinutes;
  const rewriteTtsEngine: TtsEngine = task.dualTtsCompare ? 'gemini' : ttsEngine;
  const useChapterWriter = shouldUseSingleChapterWriter({
    kind,
    sourceDurationSec: params.sourceDurationSec,
    sourceLines: params.sourceLines,
  });

  await patchTask(task.id, {
    title,
    originalTitle: params.originalTitle,
    coverPath: params.coverPath,
    coverUrl: params.coverUrl,
    author: params.author,
    videoDescription: description,
    charCount: transcript.length,
    stage: 'rewriting',
    stageMessage: useChapterWriter
      ? '正在按单章深度精写协议（Glossary Lock + 分节续写）改写中文播客脚本...'
      : enableSearch
        ? '正在按 Skill v2 协议改写中文播客脚本（含 Google 搜索核实）...'
        : '正在按 Skill v2 协议改写中文播客脚本...',
    progressPct: 50,
  });

  if (useChapterWriter) {
    const lines = params.sourceLines!;
    const endSec = Math.max(
      Math.ceil(params.sourceDurationSec!),
      Math.ceil(lines[lines.length - 1]?.startSec ?? 0) + 10
    );
    const singleOutline = {
      index: 1,
      title,
      startSec: 0,
      endSec,
      timeRange: formatTimeRange(0, endSec),
      outline: [title],
    };
    const chRes = await writeChapterScript({
      lines,
      videoTitle: title,
      videoDescription: description,
      allChapters: [singleOutline],
      targetChapter: singleOutline,
      mode: task.mode ?? 'auto',
      targetChapterMinutes,
      enableSearch,
      customNote: task.customNote,
      ttsEngine: rewriteTtsEngine,
      jobId: task.id,
      onProgress: async (progressPct, stageMessage) => {
        await patchTask(task.id, {
          stage: 'rewriting',
          progressPct: Math.min(68, Math.max(50, progressPct)),
          stageMessage,
        });
      },
    });
    const podcastTitle = chRes.title || title;
    return {
      podcastTitle,
      castHints: chRes.cast,
      pronunciationHints: chRes.pronunciationHints,
      chapters: [
        {
          title: chRes.chapterTitle || podcastTitle,
          outline: chRes.outline,
          segments: chRes.segments,
        },
      ],
    };
  }

  const rewrite = await optimizeScript({
    transcript,
    mode: task.mode ?? 'auto',
    targetChapterMinutes,
    enableSearch,
    customNote: task.customNote,
    videoTitle: title,
    videoDescription: description,
    durationSec: params.sourceDurationSec,
    ttsEngine: rewriteTtsEngine,
    voiceCount: Math.max(2, customVoices.length),
    voices: customVoices.slice(0, 4).map((v) => `${v.name}（${v.persona || '自定义音色'}）`),
    jobId: task.id,
  });
  const podcastTitle = rewrite.title || title;
  return {
    podcastTitle,
    castHints: rewrite.cast,
    pronunciationHints: rewrite.pronunciationHints,
    chapters:
      rewrite.chapters.length > 0
        ? rewrite.chapters.map((ch) => ({
            title: ch.title,
            outline: ch.outline,
            segments: ch.segments,
          }))
        : [{ title: podcastTitle, outline: rewrite.outline, segments: rewrite.segments }],
  };
}
