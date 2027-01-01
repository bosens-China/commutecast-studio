import {
  formatSegmentsAsTaggedText,
  serializeSkillV2Markdown,
  validateRewriteDraft,
  type CastMember,
  type PronunciationHint,
  type ResolvedPodcastMode,
  type RewriteChapterDraft,
  type RewriteDraft,
} from '../scriptValidator.ts';
import type { ChapterTargetMinutes, PodcastMode, TtsEngine } from '../types.ts';
import { mergeChapterSections } from './chapterContinuity.ts';
import type { ChapterOutlineEntry } from './chapterPrompts.ts';
import { countSpokenChars } from './chapterSectionRunner.ts';
import type { WriteChapterScriptResult } from './chapterWriter.ts';
import { type AdaptiveChapterBudget, resolveAdaptiveChapterBudget } from './durationBudget.ts';
import {
  type ChapterTranscriptSection,
  type GeminiTokenUsage,
  splitChapterLinesIntoSections,
  type TranscriptSliceResult,
} from './transcriptSlice.ts';

export function prepareChapterBudgetAndSections(params: {
  slice: TranscriptSliceResult;
  targetChapter: ChapterOutlineEntry;
  targetTimeRange: string;
  ttsEngine: TtsEngine;
  fallbackTargetMinutes?: ChapterTargetMinutes;
}): { sections: ChapterTranscriptSection[]; effectiveBudget: AdaptiveChapterBudget } {
  const { slice, targetChapter, targetTimeRange, ttsEngine, fallbackTargetMinutes } = params;
  const sourceDurationSec = Math.max(0, targetChapter.endSec - targetChapter.startSec);
  const budget = resolveAdaptiveChapterBudget({
    sourceDurationSec,
    sourceCharCount: slice.charCount,
    ttsEngine,
    aiRecommendedMinutes: targetChapter.recommendedMinutes ?? targetChapter.estimatedMinutes,
    fallbackTargetMinutes,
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

  return { sections, effectiveBudget };
}

export async function finalizeWrittenChapterResult(params: {
  primaryDraftMeta: {
    title: string;
    mode: ResolvedPodcastMode;
    modeReason: string;
    cast: CastMember[];
  };
  writtenSections: RewriteChapterDraft[];
  targetChapter: ChapterOutlineEntry;
  requestedMode: PodcastMode;
  sourceDetectedSpeakers: number;
  sourceCharCount: number;
  effectiveBudget: AdaptiveChapterBudget;
  ttsEngine: TtsEngine;
  expectedOutlineTerms: string[];
  sectionCount: number;
  activeModel: string;
  enableSearch: boolean;
  totalAttempts: number;
  totalUsage: GeminiTokenUsage;
  hintsMap: Map<string, PronunciationHint>;
  emitProgress: (progressPct: number, message: string) => Promise<void>;
}): Promise<WriteChapterScriptResult> {
  const mergedChapter = mergeChapterSections(params.writtenSections, params.targetChapter);
  const singleChapterDraft: RewriteDraft = {
    title: params.primaryDraftMeta.title,
    mode: params.primaryDraftMeta.mode,
    modeReason: params.primaryDraftMeta.modeReason,
    cast: params.primaryDraftMeta.cast,
    chapters: [mergedChapter],
  };

  // Post-merge holistic quality audit across the entire finalized chapter (global dedup + full budget + outline coverage).
  const remainingIssues = validateRewriteDraft(singleChapterDraft, {
    requestedMode: params.requestedMode,
    sourceDetectedSpeakers: params.sourceDetectedSpeakers,
    sourceCharCount: params.sourceCharCount,
    targetChapterMinutes: params.effectiveBudget.targetMinutes,
    ttsEngine: params.ttsEngine,
    minCharsOverride: params.effectiveBudget.minAcceptableChars,
    expectedOutlineTerms: params.expectedOutlineTerms,
    globalDuplicateScan: true,
  });

  if (params.sectionCount > 1) {
    const finalChars = countSpokenChars(mergedChapter.segments);
    await params.emitProgress(
      64,
      `第 ${params.targetChapter.index} 章 ${params.sectionCount}/${params.sectionCount} 节精写完成（共 ${finalChars.toLocaleString('en-US')} 字 · 预计约 ${Math.round(finalChars / params.effectiveBudget.charsPerMin)} 分钟）`
    );
  }

  return {
    title: params.primaryDraftMeta.title,
    chapterTitle: mergedChapter.title,
    mode: params.primaryDraftMeta.mode,
    modeReason: params.primaryDraftMeta.modeReason,
    cast: params.primaryDraftMeta.cast,
    chapter: mergedChapter,
    outline: mergedChapter.outline,
    segments: mergedChapter.segments,
    taggedText: formatSegmentsAsTaggedText(mergedChapter.segments),
    markdown: serializeSkillV2Markdown(singleChapterDraft, {
      engineHint: params.ttsEngine,
      targetMinutes: params.effectiveBudget.targetMinutes,
    }),
    modelUsed: params.activeModel,
    searchGrounded: params.enableSearch,
    qualityReport: {
      passed: remainingIssues.length === 0,
      attempts: params.totalAttempts,
      remainingIssues,
    },
    usage: params.totalUsage,
    budget: params.effectiveBudget,
    sectionCount: params.sectionCount,
    ...(params.hintsMap.size > 0
      ? { pronunciationHints: Array.from(params.hintsMap.values()) }
      : {}),
  };
}
