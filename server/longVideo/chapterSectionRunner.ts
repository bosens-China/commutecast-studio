import { executeWithGeminiPool } from '../geminiPool.ts';
import { normalizeRewritePayload, REWRITE_RESPONSE_SCHEMA } from '../rewriteSchema.ts';
import {
  type RewriteChapterDraft,
  type RewriteDraft,
  type ValidationIssue,
  validateRewriteDraft,
} from '../scriptValidator.ts';
import type {
  GeminiRewriteModel,
  PodcastMode,
  ScriptSegment,
  SpeechPacingPreset,
  TtsEngine,
} from '../types.ts';
import { recordUsage } from '../usage.ts';
import {
  type ChapterOutlineEntry,
  type ChapterWriterTurn,
  composeTurnsInput,
  consolidateSingleChapter,
  type SectionContinuityBridge,
  validateSectionContinuity,
} from './chapterPrompts.ts';
import { extractInteractionUsage, type GeminiTokenUsage } from './transcriptSlice.ts';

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

export const defaultChapterWriterCaller: ChapterWriterCaller = async ({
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

export function countSpokenChars(segments: ScriptSegment[]): number {
  return segments.reduce((sum, s) => sum + s.text.trim().length, 0);
}

export async function runSectionWithAutoRepair(params: {
  caller: ChapterWriterCaller;
  model: GeminiRewriteModel;
  systemInstruction: string;
  initialSectionInput: string;
  enableSearch: boolean;
  shouldRecord: boolean;
  jobId?: string;
  targetChapter: ChapterOutlineEntry;
  videoTitle: string;
  defaultVoiceId: string;
  allowCustomVoiceProposal: boolean;
  requestedMode: PodcastMode;
  sourceDetectedSpeakers: number;
  sectionIndex: number;
  totalSections: number;
  sectionCharCount: number;
  targetMinutes: number;
  ttsEngine: TtsEngine;
  speechPacing?: SpeechPacingPreset;
  minCharsPerSection: number;
  expectedOutlineTerms?: string[];
  continuity?: SectionContinuityBridge;
  basePct: number;
  emitProgress: (progressPct: number, message: string) => Promise<void>;
}): Promise<{
  draft: RewriteDraft;
  chapter: RewriteChapterDraft;
  issues: ValidationIssue[];
  attempts: number;
  usage: GeminiTokenUsage;
}> {
  const MAX_REPAIR_TURNS = 2;
  const turns: ChapterWriterTurn[] = [{ role: 'user', content: params.initialSectionInput }];
  const usage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let draft: RewriteDraft | null = null;
  let issues: ValidationIssue[] = [];
  let attempts = 0;

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts += 1;
    const composedInput = composeTurnsInput(turns);
    const turnResult = await params.caller({
      model: params.model,
      systemInstruction: params.systemInstruction,
      input: composedInput,
      turns,
      enableSearch: params.enableSearch,
      schema: REWRITE_RESPONSE_SCHEMA,
      jobId: params.jobId,
    });

    const resolvedUsage = extractInteractionUsage(
      {
        total_input_tokens: turnResult.inputTokens,
        total_output_tokens: turnResult.outputTokens,
        total_cached_tokens: turnResult.cachedTokens,
      },
      `${params.systemInstruction}\n${composedInput}`,
      turnResult.rawJson
    );
    usage.inputTokens += resolvedUsage.inputTokens;
    usage.outputTokens += resolvedUsage.outputTokens;
    usage.cachedTokens += resolvedUsage.cachedTokens;

    if (params.shouldRecord) {
      void recordUsage({
        provider: 'gemini',
        keyTier: turnResult.keyTier,
        operation: 'rewrite',
        model: params.model,
        ...resolvedUsage,
        searchUsed: params.enableSearch,
        failoverFromFree: turnResult.failoverFromFree,
        status: 'ok',
        jobId: params.jobId,
      }).catch(() => undefined);
    }

    try {
      draft = normalizeRewritePayload(
        turnResult.rawJson,
        params.targetChapter.title || params.videoTitle,
        params.defaultVoiceId,
        params.allowCustomVoiceProposal
      );
      if (draft.chapters.length === 0) {
        issues = [
          { rule: 'chapters_valid', message: '未生成任何有效章节或台词片段（chapters 为空）。' },
        ];
      } else {
        const consolidated = consolidateSingleChapter(draft, params.targetChapter);
        const baseIssues = validateRewriteDraft(
          { ...draft, chapters: [consolidated] },
          {
            requestedMode: params.continuity?.lockedMode ?? params.requestedMode,
            sourceDetectedSpeakers: params.sourceDetectedSpeakers,
            sourceCharCount: params.sectionCharCount,
            targetChapterMinutes: params.targetMinutes,
            ttsEngine: params.ttsEngine,
            speechPacing: params.speechPacing,
            minCharsOverride: params.minCharsPerSection,
            expectedOutlineTerms: params.expectedOutlineTerms,
          }
        );
        const contIssues = validateSectionContinuity(
          consolidated,
          params.sectionIndex,
          params.continuity,
          draft.mode
        );
        issues = [...baseIssues, ...contIssues];
      }
    } catch (err) {
      if (err instanceof SyntaxError && turnIdx < MAX_REPAIR_TURNS) {
        issues = [{ rule: 'json_format', message: `返回结果不是合法 JSON（${err.message}）` }];
      } else {
        throw err;
      }
    }

    if (issues.length === 0 || turnIdx >= MAX_REPAIR_TURNS) break;

    const repairRound = turnIdx + 1;
    const isMulti = params.totalSections > 1;
    await params.emitProgress(
      Math.min(64, params.basePct + repairRound * 4),
      isMulti
        ? `第 ${params.targetChapter.index} 章第 ${params.sectionIndex}/${params.totalSections} 节质检发现 ${issues.length} 项问题，自动返工第 ${repairRound}/${MAX_REPAIR_TURNS} 轮...`
        : `第 ${params.targetChapter.index} 章质检发现 ${issues.length} 项问题，正在自动返工第 ${repairRound}/${MAX_REPAIR_TURNS} 轮...`
    );

    const bulletList = issues
      .map((item, idx) => `${idx + 1}. [${item.rule}] ${item.message}`)
      .join('\n');
    turns.push({ role: 'model', content: turnResult.rawJson });
    turns.push({
      role: 'user',
      content: `刚才生成的第 ${params.targetChapter.index} 章${isMulti ? `第 ${params.sectionIndex}/${params.totalSections} 节` : ''}播客稿未通过质量校验，请严格修复以下全部问题并重新输出完整 JSON（充分展开本节原字幕的技术细节与案例，达到目标字数）：\n${bulletList}`,
    });
  }

  if (!draft || draft.chapters.length === 0) {
    throw new Error(
      `第 ${params.targetChapter.index} 章${params.totalSections > 1 ? `第 ${params.sectionIndex}/${params.totalSections} 节` : ''} AI 返回的播客脚本为空，请重试。`
    );
  }

  return {
    draft,
    chapter: consolidateSingleChapter(draft, params.targetChapter),
    issues,
    attempts,
    usage,
  };
}
