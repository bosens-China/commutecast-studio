import { normalizeRewritePayload, REWRITE_RESPONSE_SCHEMA } from '../rewriteSchema.ts';
import {
  type RewriteChapterDraft,
  type RewriteDraft,
  type ValidationIssue,
  validateRewriteDraft,
} from '../scriptValidator.ts';
import type { GeminiRewriteModel, PodcastMode, ScriptSegment, TtsEngine } from '../types.ts';
import { recordUsage } from '../usage.ts';
import { validateSectionContinuity } from './chapterContinuity.ts';
import {
  buildChapterInteractionParams,
  type ChapterWriterCaller,
  defaultChapterWriterCaller,
} from './chapterInteraction.ts';
import {
  type ChapterOutlineEntry,
  type ChapterWriterTurn,
  composeTurnsInput,
  consolidateSingleChapter,
  type SectionContinuityBridge,
} from './chapterPrompts.ts';
import { extractInteractionUsage, type GeminiTokenUsage } from './transcriptSlice.ts';

export { buildChapterInteractionParams, type ChapterWriterCaller, defaultChapterWriterCaller };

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
  modelUsed: string;
}> {
  const MAX_REPAIR_TURNS = 2;
  const turns: ChapterWriterTurn[] = [{ role: 'user', content: params.initialSectionInput }];
  const usage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let activeModel: string = params.model;
  let best: {
    draft: RewriteDraft;
    chapter: RewriteChapterDraft;
    issues: ValidationIssue[];
    chars: number;
  } | null = null;
  let attempts = 0;

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts += 1;
    const actualInput = composeTurnsInput(turns);
    const turnResult = await params.caller({
      model: params.model,
      systemInstruction: params.systemInstruction,
      input: actualInput,
      turns,
      enableSearch: params.enableSearch,
      schema: REWRITE_RESPONSE_SCHEMA,
      jobId: params.jobId,
    });
    if (turnResult.modelUsed) activeModel = turnResult.modelUsed;
    const resolvedUsage = extractInteractionUsage(
      {
        total_input_tokens: turnResult.inputTokens,
        total_output_tokens: turnResult.outputTokens,
        total_cached_tokens: turnResult.cachedTokens,
      },
      `${params.systemInstruction}\n${actualInput}`,
      turnResult.rawJson
    );
    usage.inputTokens += resolvedUsage.inputTokens;
    usage.outputTokens += resolvedUsage.outputTokens;
    usage.cachedTokens += resolvedUsage.cachedTokens;

    if (params.shouldRecord) {
      void recordUsage({
        provider: turnResult.provider ?? 'gemini',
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
