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
import { validateSectionContinuity } from './chapterContinuity.ts';
import {
  type ChapterOutlineEntry,
  type ChapterWriterTurn,
  composeTurnsInput,
  consolidateSingleChapter,
  type SectionContinuityBridge,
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

export function buildChapterInteractionParams(params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  input: string;
  enableSearch: boolean;
  schema: Record<string, unknown>;
}) {
  return {
    model: params.model,
    system_instruction: params.systemInstruction,
    input: params.input,
    ...(params.enableSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
    // Restrict gemini-helium to medium thinking (~3.8x faster, ~4.1x fewer tokens, stays within KV Cache TTL);
    // never set thinking_level on flash-lite (default minimal is 2.8x faster with 0 thought tokens).
    ...(params.model === 'gemini-helium'
      ? { generation_config: { thinking_level: 'medium' as const } }
      : {}),
    // store: true enables Gemini implicit KV Cache (~75% hit rate across sections & repair turns).
    store: true,
    response_format: {
      type: 'text' as const,
      mime_type: 'application/json' as const,
      schema: params.schema,
    },
  };
}

function isQuotaExhaustedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number | string; message?: string };
  if (e.status === 429 || e.code === 429) return true;
  const msg = (e.message || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('quota') ||
    msg.includes('spending cap')
  );
}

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
      ai.interactions.create(
        buildChapterInteractionParams({ model, systemInstruction, input, enableSearch, schema })
      )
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

function buildTargetedRepairDirectives(params: {
  issues: ValidationIssue[];
  currentChars: number;
  minCharsPerSection: number;
  targetCharsPerSection?: number;
  sectionIndex: number;
  totalSections: number;
}): string[] {
  const rules = new Set(params.issues.map((i) => i.rule));
  const hints: string[] = [];
  if (rules.has('length_budget')) {
    const deficit = Math.max(0, params.minCharsPerSection - params.currentChars);
    const targetNote = params.targetCharsPerSection
      ? `（目标约 ${params.targetCharsPerSection.toLocaleString('en-US')} 字）`
      : '';
    hints.push(
      `- 字数补足：当前仅 ${params.currentChars} 字，低于下限 ${params.minCharsPerSection} 字${targetNote}，至少还需补充 ${deficit} 字；请把本节字幕切片里的核心论据、原话案例、因果推导与生活类比充分讲透，严禁靠复述前文凑字。`
    );
  }
  if (rules.has('duplicate_content')) {
    hints.push(
      '- 去重推进：彻底删除与前文或前序小节重复的表述与论点，改为深入展开本节切片中尚未讲过的新细节。'
    );
  }
  if (rules.has('section_continuity')) {
    hints.push(
      `- 防提前收尾：当前是第 ${params.sectionIndex}/${params.totalSections} 节（非最后一节），请删除所有全章总结与告别语，在末尾自然留白衔接下一节。`
    );
  }
  if (rules.has('segment_hygiene')) {
    hints.push(
      '- 分段节奏：每段控制在 70–160 字（硬范围 15–240 字），禁止出现少于 15 字的孤立极短问句或应答词。'
    );
  }
  if (rules.has('role_mode_compliance')) {
    hints.push('- 角色锁定：严格沿用已锁定的播客模式与角色名称，严禁中途改名或增减说话人。');
  }
  return hints;
}

export async function runSectionWithAutoRepair(params: {
  caller: ChapterWriterCaller;
  model: GeminiRewriteModel;
  allowModelFallback?: boolean;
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
  targetCharsPerSection?: number;
  expectedOutlineTerms?: string[];
  continuity?: SectionContinuityBridge;
  priorSegments?: ScriptSegment[];
  basePct: number;
  emitProgress: (progressPct: number, message: string) => Promise<void>;
}): Promise<{
  draft: RewriteDraft;
  chapter: RewriteChapterDraft;
  issues: ValidationIssue[];
  attempts: number;
  usage: GeminiTokenUsage;
  modelUsed: GeminiRewriteModel;
}> {
  const MAX_REPAIR_TURNS = 2;
  const turns: ChapterWriterTurn[] = [{ role: 'user', content: params.initialSectionInput }];
  const usage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let activeModel: GeminiRewriteModel = params.model;
  let best: {
    draft: RewriteDraft;
    chapter: RewriteChapterDraft;
    issues: ValidationIssue[];
    chars: number;
  } | null = null;
  let attempts = 0;

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts += 1;
    const composedInput = composeTurnsInput(turns);
    let turnResult: Awaited<ReturnType<ChapterWriterCaller>>;
    try {
      turnResult = await params.caller({
        model: activeModel,
        systemInstruction: params.systemInstruction,
        input: composedInput,
        turns,
        enableSearch: params.enableSearch,
        schema: REWRITE_RESPONSE_SCHEMA,
        jobId: params.jobId,
      });
    } catch (err) {
      if (
        params.allowModelFallback &&
        activeModel === 'gemini-helium' &&
        isQuotaExhaustedError(err)
      ) {
        activeModel = 'gemini-3.5-flash-lite';
        await params.emitProgress(
          params.basePct,
          'gemini-helium 触发配额/限流（429），自动切换 gemini-3.5-flash-lite 继续精写...'
        );
        turnResult = await params.caller({
          model: activeModel,
          systemInstruction: params.systemInstruction,
          input: composedInput,
          turns,
          enableSearch: params.enableSearch,
          schema: REWRITE_RESPONSE_SCHEMA,
          jobId: params.jobId,
        });
      } else {
        throw err;
      }
    }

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
        model: activeModel,
        ...resolvedUsage,
        searchUsed: params.enableSearch,
        failoverFromFree: turnResult.failoverFromFree,
        status: 'ok',
        jobId: params.jobId,
      }).catch(() => undefined);
    }

    let issues: ValidationIssue[] = [];
    let currentChars = 0;
    try {
      const draft = normalizeRewritePayload(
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
        currentChars = countSpokenChars(consolidated.segments);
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
          draft.mode,
          params.totalSections,
          params.priorSegments
        );
        issues = [...baseIssues, ...contIssues];

        // Keep best non-empty candidate so a failed repair turn never regresses section quality.
        const isBetter =
          !best ||
          issues.length < best.issues.length ||
          (issues.length === best.issues.length && currentChars >= best.chars);
        if (isBetter) {
          best = { draft, chapter: consolidated, issues, chars: currentChars };
        }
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
    const directives = buildTargetedRepairDirectives({
      issues,
      currentChars,
      minCharsPerSection: params.minCharsPerSection,
      targetCharsPerSection: params.targetCharsPerSection,
      sectionIndex: params.sectionIndex,
      totalSections: params.totalSections,
    });
    const guidanceBlock =
      directives.length > 0 ? `\n\n重点修复动作：\n${directives.join('\n')}` : '';

    turns.push({ role: 'model', content: turnResult.rawJson });
    turns.push({
      role: 'user',
      content: `刚才生成的第 ${params.targetChapter.index} 章${isMulti ? `第 ${params.sectionIndex}/${params.totalSections} 节` : ''}播客稿未通过质量校验，请严格修复以下全部问题并重新输出完整 JSON（充分展开本节原字幕的核心细节、论据与案例，达到目标字数）：\n${bulletList}${guidanceBlock}`,
    });
  }

  if (!best) {
    throw new Error(
      `第 ${params.targetChapter.index} 章${params.totalSections > 1 ? `第 ${params.sectionIndex}/${params.totalSections} 节` : ''} AI 返回的播客脚本为空，请重试。`
    );
  }

  return {
    draft: best.draft,
    chapter: best.chapter,
    issues: best.issues,
    attempts,
    usage,
    modelUsed: activeModel,
  };
}
