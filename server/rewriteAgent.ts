import { loadConfig, resolveDefaultRewriteModel } from './config.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import { composeTurnsInput } from './longVideo/chapterPrompts.ts';
import {
  buildChapterInteractionParams,
  countSpokenChars,
} from './longVideo/chapterSectionRunner.ts';
import { resolveAdaptiveChapterBudget } from './longVideo/durationBudget.ts';
import { extractInteractionUsage } from './longVideo/transcriptSlice.ts';
import { normalizeRewritePayload, REWRITE_RESPONSE_SCHEMA } from './rewriteSchema.ts';
import {
  type CastMember,
  formatSegmentsAsTaggedText,
  type PronunciationHint,
  type QualityReport,
  type ResolvedPodcastMode,
  type RewriteChapterDraft,
  type RewriteDraft,
  serializeSkillV2Markdown,
  type ValidationIssue,
  validateRewriteDraft,
} from './scriptValidator.ts';
import {
  buildDynamicVoiceCatalog,
  CANONICAL_MODE_INSTRUCTIONS,
  formatChapterTargetGuidance,
  loadCanonicalSkillMarkdown,
} from './skillExport.ts';
import {
  callOpenAiCompatibleChat,
  formatTextLlmLabel,
  resolveActiveTextLlmConfig,
} from './textLlmClient.ts';
import type {
  ChapterTargetMinutes,
  GeminiRewriteModel,
  PodcastMode,
  ScriptSegment,
  TtsEngine,
  UsageProvider,
} from './types.ts';
import { recordUsage } from './usage.ts';
import { estimateSpeakerCount } from './windowing.ts';
import { wsHub } from './ws.ts';

export interface OptimizeScriptInput {
  transcript: string;
  presetId?: string;
  mode?: PodcastMode;
  targetChapterMinutes?: ChapterTargetMinutes;
  model?: GeminiRewriteModel;
  enableSearch?: boolean;
  customNote?: string;
  listenerProfile?: string;
  videoTitle?: string;
  videoDescription?: string;
  voiceCount?: number;
  voices?: string[];
  ttsEngine?: TtsEngine;
  sourceDetectedSpeakers?: number;
  durationSec?: number;
  jobId?: string;
}

export interface OptimizeScriptResult {
  title: string;
  mode: ResolvedPodcastMode;
  modeReason: string;
  cast: CastMember[];
  chapters: RewriteChapterDraft[];
  outline: string[];
  segments: ScriptSegment[];
  taggedText: string;
  markdown: string;
  modelUsed: string;
  searchGrounded: boolean;
  qualityReport: QualityReport;
  pronunciationHints?: PronunciationHint[];
}

interface RewriteTurnMessage {
  role: 'user' | 'model';
  content: string;
}

export type RewriteModelCaller = (params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  turns: RewriteTurnMessage[];
  enableSearch: boolean;
  schema: Record<string, unknown>;
  jobId?: string;
}) => Promise<{
  rawJson: string;
  keyTier: 'free' | 'paid';
  failoverFromFree: boolean;
  provider?: UsageProvider;
  modelUsed?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}>;

const REWRITE_SYSTEM_INSTRUCTION = [
  '你是 耳畔播客（EarFlow） 资深中文播客总编与质量总监。请严格遵循下方完整 Skill v2 协议，并仅输出符合 JSON Schema 的结构化结果。',
  '补充约束：',
  '1. 角色名纯净不含〔〕括号；每段控制在 70–160 字（硬范围 15–240 字），禁止输出 < 15 字的孤立极短问句/应答词。',
  '2. 不设人为分段数量上限，请按目标音频时长与中文字数预算写饱满；20–45 分钟单篇素材请合并为 1 个饱满深度章，不要切碎。',
  '3. 如正文出现非常规拼读的冷门英文专名，可在可选 pronunciation_hints 字段给出纯英文拼读或连字符提示（严禁 IPA 音标 `/.../`）。',
].join('\n');

const defaultGeminiCaller: RewriteModelCaller = async (params) => {
  const { model, systemInstruction, turns, enableSearch, schema, jobId } = params;
  const input = composeTurnsInput(turns);
  const target = resolveActiveTextLlmConfig(await loadConfig());
  if (target.provider !== 'gemini') {
    const res = await callOpenAiCompatibleChat({
      provider: target.provider,
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      model: target.model,
      systemInstruction,
      input,
      jsonSchema: schema,
      jobId,
      label: `脚本改写 (${target.model})`,
    });
    return {
      rawJson: res.text,
      keyTier: 'paid',
      failoverFromFree: false,
      provider: res.provider,
      modelUsed: res.model,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      cachedTokens: res.cachedTokens,
    };
  }
  const poolRes = await executeWithGeminiPool(
    {
      model,
      operation: 'rewrite',
      requiresPaidFeature: enableSearch,
      paidFeatureName: 'Google 联网搜索核实（Search Grounding）',
      jobId,
      label: `Gemini 脚本改写 (${model})`,
    },
    ({ ai }) =>
      ai.interactions.create(
        buildChapterInteractionParams({ model, systemInstruction, input, enableSearch, schema })
      )
  );
  const rawJson = poolRes.data.output_text?.trim();
  if (!rawJson) throw new Error('AI 改写未返回有效 JSON 结果，请重试。');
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

export async function runRewriteAgent(
  input: OptimizeScriptInput,
  caller: RewriteModelCaller = defaultGeminiCaller
): Promise<OptimizeScriptResult> {
  const transcript = input.transcript.trim();
  if (transcript.length < 20) {
    throw new Error('原始素材文本过短，请先在第一步提取或输入至少 20 字内容。');
  }

  const [skillProtocol, catalog, config] = await Promise.all([
    loadCanonicalSkillMarkdown(),
    buildDynamicVoiceCatalog({ ttsEngine: input.ttsEngine }),
    loadConfig(),
  ]);

  const activeModel: GeminiRewriteModel = await resolveDefaultRewriteModel(input.model);
  let reportedModel: string =
    config.textLlmProvider === 'qwen'
      ? config.qwenModel
      : config.textLlmProvider === 'chatgpt-plan'
        ? config.chatgptPlanModel || 'chatgpt-plan'
        : config.textLlmProvider === 'openai-compat'
          ? config.openaiModel
          : activeModel;
  const displayLabel = formatTextLlmLabel(config.textLlmProvider, reportedModel);

  const requestedMode: PodcastMode = input.mode ?? 'auto';
  const fallbackTargetMinutes: ChapterTargetMinutes = input.targetChapterMinutes ?? 45;
  const enableSearch = config.textLlmProvider === 'gemini' && Boolean(input.enableSearch);
  const sourceDetectedSpeakers = input.sourceDetectedSpeakers ?? estimateSpeakerCount(transcript);
  const listenerProfile = (input.listenerProfile ?? config.listenerProfile)?.trim() ?? '';

  const adaptiveBudget = resolveAdaptiveChapterBudget({
    sourceDurationSec:
      typeof input.durationSec === 'number' &&
      Number.isFinite(input.durationSec) &&
      input.durationSec > 0
        ? input.durationSec
        : 0,
    sourceCharCount: transcript.length,
    ttsEngine: catalog.engine,
    fallbackTargetMinutes,
  });
  const effectiveTargetMinutes = adaptiveBudget.targetMinutes;

  const defaultVoiceId =
    catalog.presets[0]?.id ||
    (catalog.customVoices[0] ? `library:${catalog.customVoices[0].id}` : 'Kore');
  const isLongTranscript = transcript.length > 35_000;

  if (input.jobId) {
    wsHub.emitProgress(input.jobId, {
      stage: 'rewriting',
      progressPct: 15,
      message: isLongTranscript
        ? `检测到超长素材（${transcript.length} 字），正在按 ${effectiveTargetMinutes} 分钟/章规划章节并生成播客稿...`
        : `正在调用 ${displayLabel}${enableSearch ? '（含联网核实）' : ''} 按 Skill v2 协议生成多章节播客稿...`,
    });
  }

  const durationGuidance = adaptiveBudget?.isShortSourceCapped
    ? `${adaptiveBudget.strategyReason}（目标约 ${adaptiveBudget.targetChars.toLocaleString('en-US')} 字，最低不少于 ${adaptiveBudget.minAcceptableChars.toLocaleString('en-US')} 字）`
    : formatChapterTargetGuidance(effectiveTargetMinutes, catalog.engine);

  const initialPrompt = [
    skillProtocol,
    catalog.catalogMarkdown,
    listenerProfile
      ? `### 听众背景与讲解偏好（Listener Profile）\n以下为听众长期偏好，请在不违背原作者原意与事实的前提下，据此校准科普深度、因果铺垫与信息密度：\n${listenerProfile}`
      : '',
    `动态配置：\n- 播客形式要求：${CANONICAL_MODE_INSTRUCTIONS[requestedMode]}\n- 原素材实测说话人数：${sourceDetectedSpeakers} 人\n- 单章目标音频时长与字数预算：${durationGuidance}`,
    isLongTranscript
      ? '- 超长素材多章策略：请通读全部素材，先在内心按主题/演讲边界合并规划若干独立章节（每章对齐目标时长），然后完整输出所有章节，绝不中途省略或截断。'
      : '',
    input.customNote?.trim() ? `- 用户额外偏好：${input.customNote.trim()}` : '',
    input.videoTitle?.trim() ? `素材 / 视频标题：${input.videoTitle.trim()}` : '',
    input.videoDescription?.trim()
      ? `视频简介 / 描述：\n---\n${input.videoDescription.trim().slice(0, 6000)}\n---`
      : '',
    `完整原始字幕 / 转写正文（未截断）：\n---\n${transcript}\n---`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const turns: RewriteTurnMessage[] = [{ role: 'user', content: initialPrompt }];
  const MAX_REPAIR_TURNS = 2;
  let attempts = 0;
  let best: { draft: RewriteDraft; issues: ValidationIssue[]; chars: number } | null = null;

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts = turnIdx + 1;
    const turnResult = await caller({
      model: activeModel,
      systemInstruction: REWRITE_SYSTEM_INSTRUCTION,
      turns,
      enableSearch,
      schema: REWRITE_RESPONSE_SCHEMA,
      jobId: input.jobId,
    });

    if (turnResult.modelUsed) reportedModel = turnResult.modelUsed;
    if (caller === defaultGeminiCaller) {
      const usage = extractInteractionUsage(
        {
          total_input_tokens: turnResult.inputTokens,
          total_output_tokens: turnResult.outputTokens,
          total_cached_tokens: turnResult.cachedTokens,
        },
        `${REWRITE_SYSTEM_INSTRUCTION}\n${turns.map((t) => t.content).join('\n')}`,
        turnResult.rawJson
      );
      void recordUsage({
        provider: turnResult.provider ?? 'gemini',
        keyTier: turnResult.keyTier,
        operation: 'rewrite',
        model: reportedModel,
        ...usage,
        searchUsed: enableSearch,
        failoverFromFree: turnResult.failoverFromFree,
        status: 'ok',
        jobId: input.jobId,
      }).catch(() => undefined);
    }

    let currentIssues: ValidationIssue[] = [];
    try {
      const parsedDraft = normalizeRewritePayload(
        turnResult.rawJson,
        input.videoTitle?.trim() || '耳畔精选播客',
        defaultVoiceId,
        catalog.allowCustomVoiceProposal
      );
      currentIssues = validateRewriteDraft(parsedDraft, {
        requestedMode,
        sourceDetectedSpeakers,
        sourceCharCount: transcript.length,
        targetChapterMinutes: effectiveTargetMinutes,
        ttsEngine: catalog.engine,
        minCharsOverride: Math.min(adaptiveBudget.minAcceptableChars, 4500),
      });
      const spokenChars = countSpokenChars(parsedDraft.chapters.flatMap((c) => c.segments));
      if (
        !best ||
        currentIssues.length < best.issues.length ||
        (currentIssues.length === best.issues.length && spokenChars > best.chars)
      ) {
        best = { draft: parsedDraft, issues: currentIssues, chars: spokenChars };
      }
    } catch (err) {
      if (err instanceof SyntaxError && turnIdx < MAX_REPAIR_TURNS) {
        currentIssues = [
          {
            rule: 'json_format',
            message: `返回结果不是合法 JSON（${err.message}），请仅输出严格符合 Schema 的纯 JSON 对象，不要附加 Markdown 围栏或解释文字`,
          },
        ];
      } else {
        throw err;
      }
    }

    if (currentIssues.length === 0 || turnIdx >= MAX_REPAIR_TURNS) break;

    const repairRound = turnIdx + 1;
    const bulletList = currentIssues
      .map((it, i) => `${i + 1}. [${it.rule}] ${it.message}`)
      .join('\n');
    if (input.jobId) {
      wsHub.emitProgress(input.jobId, {
        stage: 'rewriting',
        progressPct: 50 + repairRound * 18,
        message: `质检发现 ${currentIssues.length} 项问题（${currentIssues[0].message}），正在自动返工修复第 ${repairRound}/${MAX_REPAIR_TURNS} 轮...`,
      });
    }
    turns.push(
      { role: 'model', content: turnResult.rawJson },
      {
        role: 'user',
        content: `刚才生成的播客稿未通过质量校验，请严格修复以下全部问题并重新输出完整 JSON（保留原有优质内容与章节结构）：\n${bulletList}`,
      }
    );
  }

  if (!best || best.draft.chapters.length === 0) {
    throw new Error('AI 返回的播客脚本为空，请重试。');
  }

  const finalDraft = best.draft;
  const finalIssues = best.issues;
  const primaryChapter = finalDraft.chapters[0];
  const taggedText = formatSegmentsAsTaggedText(primaryChapter.segments);
  const markdown = serializeSkillV2Markdown(finalDraft, {
    engineHint: catalog.engine,
    targetMinutes: effectiveTargetMinutes,
  });
  const qualityReport: QualityReport = {
    passed: finalIssues.length === 0,
    attempts,
    remainingIssues: finalIssues,
  };

  if (input.jobId) {
    wsHub.emitComplete(input.jobId, {
      jobId: input.jobId,
      kind: 'script',
      charCount: markdown.length,
      message: qualityReport.passed
        ? `播客脚本质检通过（${finalDraft.chapters.length} 章 · ${attempts === 1 ? '1 轮直出' : `经 ${attempts - 1} 轮自动修复`}）`
        : `播客脚本已生成（${finalDraft.chapters.length} 章 · 尚有 ${finalIssues.length} 项建议可手动微调）`,
    });
  }

  return {
    title: finalDraft.title,
    mode: finalDraft.mode,
    modeReason: finalDraft.modeReason,
    cast: finalDraft.cast,
    chapters: finalDraft.chapters,
    outline: primaryChapter.outline,
    segments: primaryChapter.segments,
    taggedText,
    markdown,
    modelUsed: reportedModel,
    searchGrounded: enableSearch,
    qualityReport,
    ...(finalDraft.pronunciationHints ? { pronunciationHints: finalDraft.pronunciationHints } : {}),
  };
}
