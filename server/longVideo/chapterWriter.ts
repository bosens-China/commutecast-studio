import { executeWithGeminiPool } from '../geminiPool.ts';
import { normalizeRewritePayload, REWRITE_RESPONSE_SCHEMA } from '../rewriteSchema.ts';
import {
  type CastMember,
  formatSegmentsAsTaggedText,
  type QualityReport,
  type ResolvedPodcastMode,
  type RewriteChapterDraft,
  type RewriteDraft,
  serializeSkillV2Markdown,
  validateRewriteDraft,
} from '../scriptValidator.ts';
import { buildDynamicVoiceCatalog, loadCanonicalSkillMarkdown } from '../skillExport.ts';
import type {
  ChapterTargetMinutes,
  GeminiRewriteModel,
  PodcastMode,
  ScriptSegment,
  TranscriptLine,
  TtsEngine,
} from '../types.ts';
import { recordUsage } from '../usage.ts';
import { estimateSpeakerCount } from '../windowing.ts';
import { wsHub } from '../ws.ts';
import {
  buildChapterWriterPrompts,
  type ChapterOutlineEntry,
  type ChapterWriterTurn,
  composeTurnsInput,
  consolidateSingleChapter,
} from './chapterPrompts.ts';
import {
  extractInteractionUsage,
  formatTimeRange,
  type GeminiTokenUsage,
  sliceTranscriptByTimeRange,
} from './transcriptSlice.ts';

export type { ChapterOutlineEntry } from './chapterPrompts.ts';

export interface WriteChapterScriptInput {
  lines: TranscriptLine[];
  videoTitle: string;
  videoDescription?: string;
  allChapters: ChapterOutlineEntry[];
  targetChapter: ChapterOutlineEntry;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: GeminiRewriteModel;
  enableSearch?: boolean;
  customNote?: string;
  ttsEngine?: TtsEngine;
  paddingSec?: number;
  jobId?: string;
  recordUsageEnabled?: boolean;
}

export interface WriteChapterScriptResult {
  title: string;
  chapterTitle: string;
  mode: ResolvedPodcastMode;
  modeReason: string;
  cast: CastMember[];
  chapter: RewriteChapterDraft;
  outline: string[];
  segments: ScriptSegment[];
  taggedText: string;
  markdown: string;
  modelUsed: GeminiRewriteModel;
  searchGrounded: boolean;
  qualityReport: QualityReport;
  usage: GeminiTokenUsage;
}

export type ChapterWriterCaller = (params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  input: string;
  turns: ChapterWriterTurn[];
  enableSearch: boolean;
  schema: Record<string, unknown>;
  jobId?: string;
}) => Promise<{
  rawJson: string;
  keyTier: 'free' | 'paid';
  failoverFromFree: boolean;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}>;

const defaultChapterWriterCaller: ChapterWriterCaller = async ({
  model,
  systemInstruction,
  input,
  enableSearch,
  schema,
  jobId,
}) => {
  const poolRes = await executeWithGeminiPool(
    {
      model,
      operation: 'rewrite',
      requiresPaidFeature: enableSearch,
      paidFeatureName: 'Google 联网搜索核实（Search Grounding）',
      jobId,
      label: `Gemini 章节精写 (${model})`,
    },
    ({ ai }) =>
      ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input,
        ...(enableSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema },
      })
  );

  const rawJson = poolRes.data.output_text?.trim();
  if (!rawJson) throw new Error('AI 章节改写未返回有效 JSON 结果，请重试。');
  const usage = extractInteractionUsage(
    poolRes.data.usage,
    `${systemInstruction}\n${input}`,
    rawJson
  );
  return {
    rawJson,
    keyTier: poolRes.keyTier,
    failoverFromFree: poolRes.failoverFromFree,
    ...usage,
  };
};

/**
 * Chapter Writer Agent optimized for Gemini Implicit KV Cache:
 * - Static prefix (`system_instruction` + top of `input`) is byte-for-byte identical across
 *   all chapters of the same project and all repair turns (>= 4,096 tokens).
 * - Dynamic tail (at the very end of `input`) contains ONLY the target chapter's metadata
 *   and its lossless `[startSec - 30s, endSec + 30s]` timestamped transcript slice.
 */
export async function writeChapterScript(
  input: WriteChapterScriptInput,
  caller: ChapterWriterCaller = defaultChapterWriterCaller
): Promise<WriteChapterScriptResult> {
  const model: GeminiRewriteModel =
    input.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const requestedMode: PodcastMode = input.mode ?? 'auto';
  const targetMinutes: ChapterTargetMinutes = input.targetChapterMinutes ?? 20;
  const enableSearch = Boolean(input.enableSearch);
  const paddingSec = input.paddingSec ?? 30;
  const shouldRecord = input.recordUsageEnabled ?? caller === defaultChapterWriterCaller;

  const slice = sliceTranscriptByTimeRange(
    input.lines,
    input.targetChapter.startSec,
    input.targetChapter.endSec,
    paddingSec
  );
  if (slice.timestampedText.trim().length < 20) {
    throw new Error(`章节 ${input.targetChapter.index} 对应时间段的原始字幕过短，无法改写。`);
  }

  const [skillProtocol, catalog] = await Promise.all([
    loadCanonicalSkillMarkdown(),
    buildDynamicVoiceCatalog({ ttsEngine: input.ttsEngine }),
  ]);
  const defaultVoiceId =
    catalog.presets[0]?.id ||
    (catalog.customVoices[0] ? `library:${catalog.customVoices[0].id}` : 'mimo_default');
  const sourceDetectedSpeakers = estimateSpeakerCount(slice.timestampedText);
  const targetTimeRange =
    input.targetChapter.timeRange ||
    formatTimeRange(input.targetChapter.startSec, input.targetChapter.endSec);

  const { systemInstruction, initialUserInput } = buildChapterWriterPrompts({
    skillProtocol,
    catalogMarkdown: catalog.catalogMarkdown,
    videoTitle: input.videoTitle,
    videoDescription: input.videoDescription,
    allChapters: input.allChapters,
    targetChapter: input.targetChapter,
    targetTimeRange,
    requestedMode,
    sourceDetectedSpeakers,
    targetMinutes,
    customNote: input.customNote,
    paddingSec,
    sliceTimestampedText: slice.timestampedText,
  });

  const turns: ChapterWriterTurn[] = [{ role: 'user', content: initialUserInput }];
  const MAX_REPAIR_TURNS = 2;
  let attempts = 0;
  let draft: RewriteDraft | null = null;
  let issues = [] as ReturnType<typeof validateRewriteDraft>;
  const totalUsage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts = turnIdx + 1;
    const composedInput = composeTurnsInput(turns);
    const turnResult = await caller({
      model,
      systemInstruction,
      input: composedInput,
      turns,
      enableSearch,
      schema: REWRITE_RESPONSE_SCHEMA,
      jobId: input.jobId,
    });

    const resolvedUsage = extractInteractionUsage(
      {
        total_input_tokens: turnResult.inputTokens,
        total_output_tokens: turnResult.outputTokens,
        total_cached_tokens: turnResult.cachedTokens,
      },
      `${systemInstruction}\n${composedInput}`,
      turnResult.rawJson
    );
    totalUsage.inputTokens += resolvedUsage.inputTokens;
    totalUsage.outputTokens += resolvedUsage.outputTokens;
    totalUsage.cachedTokens += resolvedUsage.cachedTokens;

    if (shouldRecord) {
      void recordUsage({
        provider: 'gemini',
        keyTier: turnResult.keyTier,
        operation: 'rewrite',
        model,
        ...resolvedUsage,
        searchUsed: enableSearch,
        failoverFromFree: turnResult.failoverFromFree,
        status: 'ok',
        jobId: input.jobId,
      }).catch(() => undefined);
    }

    try {
      draft = normalizeRewritePayload(
        turnResult.rawJson,
        input.targetChapter.title || input.videoTitle,
        defaultVoiceId,
        catalog.allowCustomVoiceProposal
      );
      issues = validateRewriteDraft(draft, {
        requestedMode,
        sourceDetectedSpeakers,
        sourceCharCount: slice.charCount,
        targetChapterMinutes: targetMinutes,
      });
    } catch (err) {
      if (err instanceof SyntaxError && turnIdx < MAX_REPAIR_TURNS) {
        issues = [{ rule: 'json_format', message: `返回结果不是合法 JSON（${err.message}）` }];
      } else {
        throw err;
      }
    }

    if (issues.length === 0 || turnIdx >= MAX_REPAIR_TURNS) break;

    const repairRound = turnIdx + 1;
    if (input.jobId) {
      wsHub.emitProgress(input.jobId, {
        stage: 'rewriting',
        progressPct: 45 + repairRound * 15,
        message: `第 ${input.targetChapter.index} 章质检发现 ${issues.length} 项问题，正在自动返工第 ${repairRound}/${MAX_REPAIR_TURNS} 轮...`,
      });
    }
    const bulletList = issues
      .map((item, idx) => `${idx + 1}. [${item.rule}] ${item.message}`)
      .join('\n');
    turns.push({ role: 'model', content: turnResult.rawJson });
    turns.push({
      role: 'user',
      content: `刚才生成的第 ${input.targetChapter.index} 章播客稿未通过质量校验，请严格修复以下全部问题并重新输出完整 JSON（保持章节结构与核心干货不变）：\n${bulletList}`,
    });
  }

  if (!draft || draft.chapters.length === 0) {
    throw new Error(`第 ${input.targetChapter.index} 章 AI 返回的播客脚本为空，请重试。`);
  }

  const chapter = consolidateSingleChapter(draft, input.targetChapter);
  const singleChapterDraft: RewriteDraft = { ...draft, chapters: [chapter] };
  return {
    title: draft.title,
    chapterTitle: chapter.title,
    mode: draft.mode,
    modeReason: draft.modeReason,
    cast: draft.cast,
    chapter,
    outline: chapter.outline,
    segments: chapter.segments,
    taggedText: formatSegmentsAsTaggedText(chapter.segments),
    markdown: serializeSkillV2Markdown(singleChapterDraft, {
      engineHint: catalog.engine,
      targetMinutes,
    }),
    modelUsed: model,
    searchGrounded: enableSearch,
    qualityReport: { passed: issues.length === 0, attempts, remainingIssues: issues },
    usage: totalUsage,
  };
}
