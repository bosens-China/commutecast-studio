import {
  type CastMember,
  formatSegmentsAsTaggedText,
  type QualityReport,
  type ResolvedPodcastMode,
  type RewriteChapterDraft,
  type RewriteDraft,
  serializeSkillV2Markdown,
  type ValidationIssue,
} from '../scriptValidator.ts';
import { buildDynamicVoiceCatalog, loadCanonicalSkillMarkdown } from '../skillExport.ts';
import type {
  ChapterTargetMinutes,
  GeminiRewriteModel,
  PodcastMode,
  ScriptSegment,
  SpeechPacingPreset,
  TranscriptLine,
  TtsEngine,
} from '../types.ts';
import { estimateSpeakerCount } from '../windowing.ts';
import { wsHub } from '../ws.ts';
import {
  buildChapterSectionInput,
  buildStaticProjectContext,
  type ChapterOutlineEntry,
  mergeChapterSections,
  type SectionContinuityBridge,
  splitOverlongSegments,
} from './chapterPrompts.ts';
import {
  type ChapterWriterCaller,
  countSpokenChars,
  defaultChapterWriterCaller,
  runSectionWithAutoRepair,
} from './chapterSectionRunner.ts';
import { type AdaptiveChapterBudget, resolveAdaptiveChapterBudget } from './durationBudget.ts';
import { buildGlossaryLockMarkdown, extractOutlineEntities } from './glossaryExtractor.ts';
import {
  type ChapterTranscriptSection,
  formatTimeRange,
  type GeminiTokenUsage,
  sliceTranscriptByTimeRange,
  splitChapterLinesIntoSections,
} from './transcriptSlice.ts';

export type { ChapterOutlineEntry } from './chapterPrompts.ts';
export type { ChapterWriterCaller } from './chapterSectionRunner.ts';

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
  speechPacing?: SpeechPacingPreset;
  paddingSec?: number;
  jobId?: string;
  recordUsageEnabled?: boolean;
  onProgress?: (progressPct: number, message: string) => Promise<void> | void;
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
  budget: AdaptiveChapterBudget;
  sectionCount: number;
}

/**
 * Multi-Section Chapter Writer Agent optimized for Gemini Implicit KV Cache:
 * - Resolves real-world TTS speech-rate budget (30-60 min adaptive audio -> 8.5k-17k+ chars).
 * - Splits chapters with `budget.sectionCount > 1` into N sequential sub-sections (~2.8k-3.6k
 *   chars each) with continuity bridges so long chapters achieve true 30-60 min audio duration.
 * - Keeps `systemInstruction` and `staticProjectPrefix` byte-for-byte identical across all
 *   chapters, sub-sections, and repair turns to maximize Gemini Implicit KV Cache hits.
 */
export async function writeChapterScript(
  input: WriteChapterScriptInput,
  caller: ChapterWriterCaller = defaultChapterWriterCaller
): Promise<WriteChapterScriptResult> {
  const model: GeminiRewriteModel =
    input.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const requestedMode: PodcastMode = input.mode ?? 'auto';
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

  const sourceDurationSec = Math.max(0, input.targetChapter.endSec - input.targetChapter.startSec);
  const budget = resolveAdaptiveChapterBudget({
    sourceDurationSec,
    sourceCharCount: slice.charCount,
    ttsEngine: catalog.engine,
    speechPacing: input.speechPacing,
    aiRecommendedMinutes:
      input.targetChapter.recommendedMinutes ?? input.targetChapter.estimatedMinutes,
    fallbackTargetMinutes: input.targetChapterMinutes,
  });

  const sections: ChapterTranscriptSection[] =
    budget.sectionCount > 1
      ? splitChapterLinesIntoSections(slice.lines, budget.sectionCount, 20)
      : [
          {
            sectionIndex: 1,
            totalSections: 1,
            startSec: slice.effectiveStartSec,
            endSec: slice.effectiveEndSec,
            timeRange: targetTimeRange,
            charCount: slice.charCount,
            timestampedText: slice.timestampedText,
            lines: slice.lines,
          },
        ];

  const effectiveBudget: AdaptiveChapterBudget =
    sections.length === budget.sectionCount
      ? budget
      : {
          ...budget,
          sectionCount: sections.length,
          targetCharsPerSection: Math.round(budget.targetChars / Math.max(1, sections.length)),
          minCharsPerSection:
            sections.length === 1
              ? budget.minAcceptableChars
              : Math.round((budget.targetChars / Math.max(1, sections.length)) * 0.72),
        };

  const glossaryLockMarkdown = buildGlossaryLockMarkdown({
    videoTitle: input.videoTitle,
    videoDescription: input.videoDescription,
    allChapters: input.allChapters,
  });
  const expectedOutlineTerms = extractOutlineEntities(
    input.targetChapter.title,
    input.targetChapter.outline
  );

  const { systemInstruction, staticProjectPrefix } = buildStaticProjectContext({
    skillProtocol,
    catalogMarkdown: catalog.catalogMarkdown,
    glossaryLockMarkdown,
    videoTitle: input.videoTitle,
    videoDescription: input.videoDescription,
    allChapters: input.allChapters,
  });

  const emitProgress = async (progressPct: number, message: string) => {
    if (input.jobId) {
      wsHub.emitProgress(input.jobId, { stage: 'rewriting', progressPct, message });
    }
    await input.onProgress?.(progressPct, message);
  };

  const totalUsage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  const writtenSections: RewriteChapterDraft[] = [];
  const remainingIssues: ValidationIssue[] = [];
  let totalAttempts = 0;
  let primaryDraftMeta: {
    title: string;
    mode: ResolvedPodcastMode;
    modeReason: string;
    cast: CastMember[];
  } | null = null;
  let continuity: SectionContinuityBridge | undefined;
  let accumulatedChars = 0;

  for (const section of sections) {
    const k = section.sectionIndex;
    const n = section.totalSections;
    const basePct = 20 + Math.round(((k - 1) / Math.max(1, n)) * 42);

    if (n > 1) {
      await emitProgress(
        basePct,
        `第 ${input.targetChapter.index} 章分节精写 ${k}/${n}（累计 ${accumulatedChars.toLocaleString('en-US')} / 目标 ${effectiveBudget.targetChars.toLocaleString('en-US')} 字 · 预计约 ${effectiveBudget.targetMinutes} 分钟）...`
      );
    }

    const initialSectionInput = buildChapterSectionInput({
      staticProjectPrefix,
      targetChapter: input.targetChapter,
      targetTimeRange,
      requestedMode,
      sourceDetectedSpeakers,
      budget: effectiveBudget,
      customNote: input.customNote,
      paddingSec,
      section: n > 1 ? section : undefined,
      sliceTimestampedText: section.timestampedText,
      continuity,
    });

    const secResult = await runSectionWithAutoRepair({
      caller,
      model,
      systemInstruction,
      initialSectionInput,
      enableSearch,
      shouldRecord,
      jobId: input.jobId,
      targetChapter: input.targetChapter,
      videoTitle: input.videoTitle,
      defaultVoiceId,
      allowCustomVoiceProposal: catalog.allowCustomVoiceProposal,
      requestedMode,
      sourceDetectedSpeakers,
      sectionIndex: k,
      totalSections: n,
      sectionCharCount: section.charCount,
      targetMinutes: effectiveBudget.targetMinutes,
      ttsEngine: catalog.engine,
      speechPacing: effectiveBudget.speechPacing,
      minCharsPerSection: effectiveBudget.minCharsPerSection,
      expectedOutlineTerms: n === 1 ? expectedOutlineTerms : undefined,
      continuity,
      basePct,
      emitProgress,
    });

    totalAttempts += secResult.attempts;
    totalUsage.inputTokens += secResult.usage.inputTokens;
    totalUsage.outputTokens += secResult.usage.outputTokens;
    totalUsage.cachedTokens += secResult.usage.cachedTokens;
    writtenSections.push(secResult.chapter);
    accumulatedChars += countSpokenChars(secResult.chapter.segments);
    if (secResult.issues.length > 0) remainingIssues.push(...secResult.issues);

    if (!primaryDraftMeta) {
      primaryDraftMeta = {
        title: secResult.draft.title,
        mode: secResult.draft.mode,
        modeReason: secResult.draft.modeReason,
        cast: secResult.draft.cast,
      };
    }

    if (n > 1) {
      const coveredBullets = Array.from(
        new Set(
          writtenSections
            .flatMap((s) => s.outline)
            .map((o) => o.trim())
            .filter(Boolean)
        )
      ).slice(-6);
      continuity = {
        lockedMode: primaryDraftMeta.mode,
        lockedCast: primaryDraftMeta.cast,
        coveredBullets,
        lastTwoLines: secResult.chapter.segments.slice(-2),
      };
    }
  }

  if (!primaryDraftMeta || writtenSections.length === 0) {
    throw new Error(`第 ${input.targetChapter.index} 章 AI 返回的播客脚本为空，请重试。`);
  }

  const mergedChapter =
    writtenSections.length === 1
      ? {
          ...writtenSections[0],
          segments: splitOverlongSegments(writtenSections[0].segments, 260),
        }
      : mergeChapterSections(writtenSections, input.targetChapter);

  if (sections.length > 1 && expectedOutlineTerms.length >= 2) {
    const bodyLower = mergedChapter.segments
      .map((s) => s.text)
      .join('\n')
      .toLowerCase();
    if (!expectedOutlineTerms.some((term) => bodyLower.includes(term.toLowerCase()))) {
      remainingIssues.push({
        rule: 'outline_entity_coverage',
        message: `合并后的完整章节正文未覆盖本章大纲核心实体（${expectedOutlineTerms.slice(0, 6).join('、')}），请核对章节时间范围是否对齐。`,
      });
    }
  }

  if (sections.length > 1) {
    await emitProgress(
      64,
      `第 ${input.targetChapter.index} 章 ${sections.length}/${sections.length} 节精写完成（共 ${accumulatedChars.toLocaleString('en-US')} 字 · 预计约 ${Math.round(accumulatedChars / effectiveBudget.charsPerMin)} 分钟）`
    );
  }

  const singleChapterDraft: RewriteDraft = {
    title: primaryDraftMeta.title,
    mode: primaryDraftMeta.mode,
    modeReason: primaryDraftMeta.modeReason,
    cast: primaryDraftMeta.cast,
    chapters: [mergedChapter],
  };

  return {
    title: primaryDraftMeta.title,
    chapterTitle: mergedChapter.title,
    mode: primaryDraftMeta.mode,
    modeReason: primaryDraftMeta.modeReason,
    cast: primaryDraftMeta.cast,
    chapter: mergedChapter,
    outline: mergedChapter.outline,
    segments: mergedChapter.segments,
    taggedText: formatSegmentsAsTaggedText(mergedChapter.segments),
    markdown: serializeSkillV2Markdown(singleChapterDraft, {
      engineHint: catalog.engine,
      targetMinutes: effectiveBudget.targetMinutes,
    }),
    modelUsed: model,
    searchGrounded: enableSearch,
    qualityReport: {
      passed: remainingIssues.length === 0,
      attempts: totalAttempts,
      remainingIssues,
    },
    usage: totalUsage,
    budget: effectiveBudget,
    sectionCount: sections.length,
  };
}
