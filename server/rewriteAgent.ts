import { executeWithGeminiPool } from './geminiPool.ts';
import { extractInteractionUsage } from './longVideo/transcriptSlice.ts';
import { normalizeRewritePayload, REWRITE_RESPONSE_SCHEMA } from './rewriteSchema.ts';
import {
  type CastMember,
  formatSegmentsAsTaggedText,
  type QualityReport,
  type ResolvedPodcastMode,
  type RewriteChapterDraft,
  type RewriteDraft,
  serializeSkillV2Markdown,
  validateRewriteDraft,
} from './scriptValidator.ts';
import {
  buildDynamicVoiceCatalog,
  formatChapterTargetGuidance,
  loadCanonicalSkillMarkdown,
} from './skillExport.ts';
import { loadConfig } from './config.ts';
import type {
  ChapterTargetMinutes,
  GeminiRewriteModel,
  PodcastMode,
  ScriptSegment,
  SpeechPacingPreset,
  TtsEngine,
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
  speechPacing?: SpeechPacingPreset;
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
  modelUsed: GeminiRewriteModel;
  searchGrounded: boolean;
  qualityReport: QualityReport;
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
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}>;

const MODE_INSTRUCTIONS: Record<PodcastMode, string> = {
  auto: '按内容本质自动判断：单人演讲/文章默认用 solo（单人精讲）；若信息密集且需要听众视角追问可升级为 dual（双人对谈）并在 modeReason 中说明原因；严禁在原始素材仅有 1 位说话人时使用 multi！',
  solo: '必须输出 solo（单人电台精讲）：全篇严格 1 位角色（如「主播」）。',
  dual: '必须输出 dual（双人深度对谈）：全篇严格 2 位角色（如「主播」与「搭档」）。',
  multi: '必须输出 multi（多人圆桌访谈）：2 至 4 位清晰角色（如「主持人」「嘉宾A」「嘉宾B」）。',
};

const defaultGeminiCaller: RewriteModelCaller = async ({
  model,
  systemInstruction,
  turns,
  enableSearch,
  schema,
  jobId,
}) => {
  const inputPayload =
    turns.length === 1
      ? turns[0].content
      : turns
          .map((t, idx) =>
            t.role === 'model'
              ? `【上一轮生成草稿 #${idx}】\n${t.content}`
              : idx === 0
                ? t.content
                : `【质检返工修复指令】\n${t.content}`
          )
          .join('\n\n---\n\n');

  const poolRes = await executeWithGeminiPool(
    {
      model,
      operation: 'rewrite',
      requiresPaidFeature: enableSearch,
      paidFeatureName: 'Google 联网搜索核实（Search Grounding）',
      jobId,
      label: `Gemini 多章自愈改写 (${model})`,
    },
    ({ ai }) =>
      ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: inputPayload,
        ...(enableSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      })
  );

  const rawJson = poolRes.data.output_text?.trim();
  if (!rawJson) {
    throw new Error('AI 改写未返回有效 JSON 结果，请重试。');
  }
  const usage = extractInteractionUsage(
    poolRes.data.usage,
    `${systemInstruction}\n${inputPayload}`,
    rawJson
  );
  return {
    rawJson,
    keyTier: poolRes.keyTier,
    failoverFromFree: poolRes.failoverFromFree,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cachedTokens: usage.cachedTokens,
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

  const model: GeminiRewriteModel =
    input.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const requestedMode: PodcastMode = input.mode ?? 'auto';
  const targetMinutes: ChapterTargetMinutes = input.targetChapterMinutes ?? 45;
  const enableSearch = Boolean(input.enableSearch);
  const sourceDetectedSpeakers = input.sourceDetectedSpeakers ?? estimateSpeakerCount(transcript);

  const [skillProtocol, catalog, config] = await Promise.all([
    loadCanonicalSkillMarkdown(),
    buildDynamicVoiceCatalog({ ttsEngine: input.ttsEngine }),
    loadConfig(),
  ]);
  const speechPacing: SpeechPacingPreset = input.speechPacing ?? config.speechPacing ?? 'balanced';
  const listenerProfile = (input.listenerProfile ?? config.listenerProfile)?.trim() ?? '';

  const defaultVoiceId =
    catalog.presets[0]?.id ||
    (catalog.customVoices[0] ? `library:${catalog.customVoices[0].id}` : 'mimo_default');
  const isLongTranscript = transcript.length > 35_000;

  if (input.jobId) {
    wsHub.emitProgress(input.jobId, {
      stage: 'rewriting',
      progressPct: 15,
      message: isLongTranscript
        ? `检测到超长素材（${transcript.length} 字），正在按 ${targetMinutes} 分钟/章规划章节并生成播客稿...`
        : `正在调用 ${model}${enableSearch ? '（含联网核实）' : ''} 按 Skill v2 协议生成多章节播客稿...`,
    });
  }

  const systemInstruction = [
    '你是 CommuteCast Studio 资深中文播客总编与质量总监，听众正在开车通勤、做家务、健身运动或散步，完全不看屏幕。必须严格遵循 Skill v2 协议输出符合 JSON Schema 的结构化结果。',
    '核心硬性约束：',
    '1. 严格忠实原作者原意：完整保留作者核心观点、立场、论证逻辑与关键数据，严禁歪曲原意或凭空编造数据；润色、类比与背景科普仅用于帮助听众听懂原意。',
    '2. 去除所有视觉指代词（看屏幕/如图/点击按钮）、Markdown 符号（**、```）、URL 与舞台动作括号（（笑声）/[鼓掌]）。',
    '3. 具体小例子落地与因果闭环：代码演示讲「输入→转换→解决的痛点」；架构图按「入口到出口」口播；抽象或跨领域概念先拆清 2–3 个承重墙名词并配 1 个具体小例子再讲机制，把「痛点→设计原因→收益/代价」讲透；看似矛盾的现象必补齐中间程度差/阈值差，严禁逻辑跳步让听众靠猜。',
    '4. 陌生名词与英文单词自然介绍背景：保留真实行业/技术英文词，不强行硬译成别扭纯中文；首次出现陌生专业词或英文单词时，用自然口语顺嘴交代 1 句背景与用途（可按需带出中文意思，跳过听众画像已懂的本行常识）；如已开启联网搜索工具，优先核实不确定的新技术名词、版本与人名。',
    '5. 单位本地化与发音友好：英文计量单位转为中文日常说法（如 gigabytes→G、milliseconds→毫秒、billion→十亿）；海外价格与产品梗转为中文听众秒懂的参照；避免让 TTS 读劈叉的符号堆叠。',
    '6. 脱屏降密与自然回顾：每段只讲透 1 个小点，控制在 70–150 字（绝对不超过 240 字），每 2–3 个要点用自然日常口语顺嘴回顾主线（切勿把规则术语念出口），并附带 2–6 字清晰语气提示（style）。',
    '7. 不设人为分段数量上限，请按目标音频时长与中文字数预算写饱满；20–30 分钟原素材若目标为 20–30 分钟一章，请合并为 1 个饱满深度章，不要切碎。',
    '8. 角色名纯净不含〔〕括号；原素材为单人演讲时严禁编造多人圆桌（multi）。',
  ].join('\n');

  // Strict static-prefix-first layout (skillProtocol + dynamic voice catalog) before dynamic request inputs
  const initialPrompt = [
    skillProtocol,
    catalog.catalogMarkdown,
    listenerProfile
      ? `### 听众背景与讲解偏好（Listener Profile）\n以下为听众长期偏好，请在不违背原作者原意与事实的前提下，据此校准科普深度、因果铺垫与信息密度：\n${listenerProfile}`
      : '',
    `动态配置：\n- 播客形式要求：${MODE_INSTRUCTIONS[requestedMode]}\n- 原素材实测说话人数：${sourceDetectedSpeakers} 人\n- 单章目标音频时长与字数预算：${formatChapterTargetGuidance(targetMinutes, catalog.engine, speechPacing)}`,
    isLongTranscript
      ? '- 超长素材多章策略：请通读全部素材，先在内心按主题/演讲边界合并规划若干独立章节（每章对齐目标时长），然后完整输出所有章节，绝不中途省略或截断。'
      : '',
    input.presetId ? `- 预设风格 ID：${input.presetId}` : '',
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
  let draft: RewriteDraft | null = null;
  let issues = [] as ReturnType<typeof validateRewriteDraft>;

  for (let turnIdx = 0; turnIdx <= MAX_REPAIR_TURNS; turnIdx++) {
    attempts = turnIdx + 1;
    const turnResult = await caller({
      model,
      systemInstruction,
      turns,
      enableSearch,
      schema: REWRITE_RESPONSE_SCHEMA,
      jobId: input.jobId,
    });

    if (caller === defaultGeminiCaller) {
      const usage = extractInteractionUsage(
        {
          total_input_tokens: turnResult.inputTokens,
          total_output_tokens: turnResult.outputTokens,
          total_cached_tokens: turnResult.cachedTokens,
        },
        `${systemInstruction}\n${turns.map((t) => t.content).join('\n')}`,
        turnResult.rawJson
      );
      void recordUsage({
        provider: 'gemini',
        keyTier: turnResult.keyTier,
        operation: 'rewrite',
        model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        searchUsed: enableSearch,
        failoverFromFree: turnResult.failoverFromFree,
        status: 'ok',
        jobId: input.jobId,
      }).catch(() => undefined);
    }

    try {
      draft = normalizeRewritePayload(
        turnResult.rawJson,
        input.videoTitle?.trim() || '晨途精选播客',
        defaultVoiceId,
        catalog.allowCustomVoiceProposal
      );
      issues = validateRewriteDraft(draft, {
        requestedMode,
        sourceDetectedSpeakers,
        sourceCharCount: transcript.length,
        targetChapterMinutes: targetMinutes,
        ttsEngine: catalog.engine,
        speechPacing,
      });
    } catch (err) {
      if (err instanceof SyntaxError && turnIdx < MAX_REPAIR_TURNS) {
        issues = [
          {
            rule: 'json_format',
            message: `返回结果不是合法 JSON（${err.message}），请仅输出严格符合 Schema 的纯 JSON 对象，不要附加 Markdown 围栏或解释文字`,
          },
        ];
      } else {
        throw err;
      }
    }

    if (issues.length === 0 || turnIdx >= MAX_REPAIR_TURNS) {
      break;
    }

    const repairRound = turnIdx + 1;
    const bulletList = issues
      .map((item, idx) => `${idx + 1}. [${item.rule}] ${item.message}`)
      .join('\n');
    if (input.jobId) {
      wsHub.emitProgress(input.jobId, {
        stage: 'rewriting',
        progressPct: 50 + repairRound * 18,
        message: `质检发现 ${issues.length} 项问题（${issues[0].message}），正在自动返工修复第 ${repairRound}/${MAX_REPAIR_TURNS} 轮...`,
      });
    }

    turns.push({ role: 'model', content: turnResult.rawJson });
    turns.push({
      role: 'user',
      content: `刚才生成的播客稿未通过质量校验，请严格修复以下全部问题并重新输出完整 JSON（保留原有优质内容与章节结构）：\n${bulletList}`,
    });
  }

  if (!draft || draft.chapters.length === 0) {
    throw new Error('AI 返回的播客脚本为空，请重试。');
  }

  const primaryChapter = draft.chapters[0];
  const taggedText = formatSegmentsAsTaggedText(primaryChapter.segments);
  const markdown = serializeSkillV2Markdown(draft, {
    engineHint: catalog.engine,
    targetMinutes,
  });

  const qualityReport: QualityReport = {
    passed: issues.length === 0,
    attempts,
    remainingIssues: issues,
  };

  if (input.jobId) {
    wsHub.emitComplete(input.jobId, {
      jobId: input.jobId,
      kind: 'script',
      charCount: markdown.length,
      message: qualityReport.passed
        ? `播客脚本质检通过（${draft.chapters.length} 章 · ${attempts === 1 ? '1 轮直出' : `经 ${attempts - 1} 轮自动修复`}）`
        : `播客脚本已生成（${draft.chapters.length} 章 · 尚有 ${issues.length} 项建议可手动微调）`,
    });
  }

  return {
    title: draft.title,
    mode: draft.mode,
    modeReason: draft.modeReason,
    cast: draft.cast,
    chapters: draft.chapters,
    outline: primaryChapter.outline,
    segments: primaryChapter.segments,
    taggedText,
    markdown,
    modelUsed: model,
    searchGrounded: enableSearch,
    qualityReport,
  };
}
