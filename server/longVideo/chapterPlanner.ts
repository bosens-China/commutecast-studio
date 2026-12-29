import { loadConfig } from '../config.ts';
import { executeWithGeminiPool } from '../geminiPool.ts';
import type {
  ChapterTargetMinutes,
  GeminiKeyPolicy,
  GeminiRewriteModel,
  SpeechPacingPreset,
  TranscriptLine,
} from '../types.ts';
import { recordUsage } from '../usage.ts';
import { formatTimestamp } from '../windowing.ts';
import { wsHub } from '../ws.ts';
import {
  buildPlannerSystemInstruction,
  fillChapterTimelineGaps,
  normalizeChapters,
  type PlannedChapter,
  PLANNER_CHAPTER_SCHEMA,
  parseRawChapters,
  type RawPlannedChapter,
} from './plannerNormalize.ts';
import {
  buildTimestampedTranscript,
  extractInteractionUsage,
  formatTimeRange,
  type GeminiTokenUsage,
  splitLinesIntoPlanChunks,
} from './transcriptSlice.ts';

export interface PlanChaptersInput {
  lines: TranscriptLine[];
  videoTitle: string;
  videoDescription?: string;
  durationSec?: number;
  targetChapterMinutes?: ChapterTargetMinutes;
  speechPacing?: SpeechPacingPreset;
  model?: GeminiRewriteModel;
  keyPolicy?: GeminiKeyPolicy;
  jobId?: string;
  maxSinglePassChars?: number;
  maxCharsPerChunk?: number;
  recordUsageEnabled?: boolean;
}

export interface PlanChaptersResult {
  chapters: PlannedChapter[];
  strategy: 'single-pass' | 'map-reduce';
  chunkCount: number;
  modelUsed: GeminiRewriteModel;
  usage: GeminiTokenUsage;
}

export type PlannerModelCaller = (params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  stage: 'single-pass' | 'map' | 'reduce';
  chunkIndex?: number;
  jobId?: string;
}) => Promise<{
  rawJson: string;
  keyTier: 'free' | 'paid';
  failoverFromFree: boolean;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}>;

const defaultPlannerCaller: PlannerModelCaller = async ({
  model,
  systemInstruction,
  input,
  schema,
  stage,
  chunkIndex,
  jobId,
}) => {
  const stageLabel =
    stage === 'map'
      ? `分段大纲提取 #${(chunkIndex ?? 0) + 1}`
      : stage === 'reduce'
        ? '全片章节汇总去重'
        : '全片章节规划';
  const poolRes = await executeWithGeminiPool(
    { model, operation: 'rewrite', jobId, label: `Gemini 长视频${stageLabel} (${model})` },
    ({ ai }) =>
      ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input,
        store: true,
        ...(model === 'gemini-helium' ? { generation_config: { thinking_level: 'medium' } } : {}),
        response_format: { type: 'text', mime_type: 'application/json', schema },
      })
  );

  const rawJson = poolRes.data.output_text?.trim();
  if (!rawJson) throw new Error(`长视频${stageLabel}未返回有效 JSON 结果，请重试。`);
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

function isQuotaExhaustedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number | string; message?: string };
  return (
    e.status === 429 ||
    e.code === 429 ||
    /429|resource_exhausted|rate limit|too many requests|quota|spending cap/i.test(e.message || '')
  );
}

async function resolvePlannerStageModels(
  pinnedModel?: GeminiRewriteModel,
  explicitPolicy?: GeminiKeyPolicy
) {
  if (pinnedModel) {
    return { mapModel: pinnedModel, reduceModel: pinnedModel, singlePassModel: pinnedModel };
  }
  const policy =
    explicitPolicy ??
    (await loadConfig()
      .then((c) => c.geminiKeyPolicy)
      .catch(() => 'free-first-fallback-paid' as GeminiKeyPolicy));
  const strong: GeminiRewriteModel =
    policy === 'free-only' ? 'gemini-3.5-flash-lite' : 'gemini-helium';
  return {
    mapModel: 'gemini-3.5-flash-lite' as GeminiRewriteModel,
    reduceModel: strong,
    singlePassModel: strong,
  };
}

/**
 * Multi-stage Long-Video Planner Agent:
 * - Single-pass for <= 140k chars timestamped transcripts.
 * - Map-Reduce (fast flash-lite Map scan -> stronger reasoning Reduce dedup & alignment) for
 *   ultra-long videos so later hours are never dropped while keeping cost low.
 */
export async function planVideoChapters(
  input: PlanChaptersInput,
  caller: PlannerModelCaller = defaultPlannerCaller
): Promise<PlanChaptersResult> {
  if (!input.lines || input.lines.length === 0) {
    throw new Error('缺少带时间戳的原始字幕行，无法规划章节目录。');
  }

  const stageModels = await resolvePlannerStageModels(input.model, input.keyPolicy);
  const targetMinutes: ChapterTargetMinutes = input.targetChapterMinutes ?? 45;
  const speechPacing: SpeechPacingPreset = input.speechPacing ?? 'balanced';
  const systemInstruction = buildPlannerSystemInstruction(speechPacing);
  const maxSinglePassChars = input.maxSinglePassChars ?? 140_000;
  const maxCharsPerChunk = input.maxCharsPerChunk ?? 120_000;
  const shouldRecord = input.recordUsageEnabled ?? caller === defaultPlannerCaller;

  const lastLineSec = input.lines[input.lines.length - 1]?.startSec ?? 0;
  const effectiveDurationSec = Math.max(
    Math.ceil(input.durationSec ?? 0),
    Math.ceil(lastLineSec) + 10
  );
  const fullTimestamped = buildTimestampedTranscript(input.lines, { anchorIntervalSec: 15 });
  const descBlock = input.videoDescription?.trim()
    ? `视频简介（可参考演讲议程与专有名词）：\n${input.videoDescription.trim().slice(0, 5000)}`
    : '';

  const emit = (progressPct: number, message: string) => {
    if (input.jobId) wsHub.emitProgress(input.jobId, { stage: 'rewriting', progressPct, message });
  };
  const totalUsage: GeminiTokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  const trackCall = async (
    stage: 'single-pass' | 'map' | 'reduce',
    prompt: string,
    chunkIndex?: number
  ): Promise<{ rawJson: string; modelUsed: GeminiRewriteModel }> => {
    let stageModel =
      stage === 'map'
        ? stageModels.mapModel
        : stage === 'reduce'
          ? stageModels.reduceModel
          : stageModels.singlePassModel;
    const invoke = (model: GeminiRewriteModel) =>
      caller({
        model,
        systemInstruction,
        input: prompt,
        schema: PLANNER_CHAPTER_SCHEMA,
        stage,
        chunkIndex,
        jobId: input.jobId,
      });
    let res: Awaited<ReturnType<PlannerModelCaller>>;
    try {
      res = await invoke(stageModel);
    } catch (err) {
      if (!input.model && stageModel === 'gemini-helium' && isQuotaExhaustedError(err)) {
        stageModel = 'gemini-3.5-flash-lite';
        emit(
          stage === 'reduce' ? 84 : 32,
          'gemini-helium 触发配额/限流（429），自动切换 gemini-3.5-flash-lite 完成目录规划...'
        );
        res = await invoke(stageModel);
      } else {
        throw err;
      }
    }
    const resolved = extractInteractionUsage(
      {
        total_input_tokens: res.inputTokens,
        total_output_tokens: res.outputTokens,
        total_cached_tokens: res.cachedTokens,
      },
      `${systemInstruction}\n${prompt}`,
      res.rawJson
    );
    totalUsage.inputTokens += resolved.inputTokens;
    totalUsage.outputTokens += resolved.outputTokens;
    totalUsage.cachedTokens += resolved.cachedTokens;
    if (shouldRecord) {
      await recordUsage({
        provider: 'gemini',
        operation: 'rewrite',
        model: stageModel,
        status: 'ok',
        jobId: input.jobId,
        keyTier: res.keyTier,
        failoverFromFree: res.failoverFromFree,
        ...resolved,
      }).catch(() => undefined);
    }
    return { rawJson: res.rawJson, modelUsed: stageModel };
  };

  const isUltraLong = effectiveDurationSec > 3600;
  const idealThickMinCount = Math.max(2, Math.floor(effectiveDurationSec / 6000));
  const idealThickMaxCount = Math.max(
    idealThickMinCount + 1,
    Math.ceil(effectiveDurationSec / 3600)
  );
  const chapterSizingGuidance = isUltraLong
    ? `超长视频（> 60 分钟）厚章规划要求：请将相邻相关演讲归组为约 ${idealThickMinCount}–${idealThickMaxCount} 个厚实主题章节（每章覆盖约 60–100 分钟原始素材，切勿切碎成 15–20 分钟小章），并为每章依据内容密度给出 30–60 分钟范围内的 recommendedMinutes 与简洁 densityReason。`
    : `成片时长自适应规划要求：按原素材信息密度给出合理的 recommendedMinutes（≥ 25 分钟素材落在 30–60 分钟区间，不足 25 分钟素材按原长比例不注水）与简洁 densityReason，不要硬拆碎章。`;

  if (fullTimestamped.length <= maxSinglePassChars) {
    emit(30, '正在通读完整字幕并按内容密度规划 30–60 分钟深度播客目录...');
    const prompt = [
      `视频标题：${input.videoTitle}`,
      `视频总时长：${formatTimestamp(effectiveDurationSec)}（${effectiveDurationSec} 秒）`,
      chapterSizingGuidance,
      `完整覆盖 0 秒到 ${effectiveDurationSec} 秒。`,
      descBlock,
      `带真实 [HH:MM:SS] 时间戳的完整原始字幕：\n---\n${fullTimestamped}\n---`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { rawJson, modelUsed } = await trackCall('single-pass', prompt);
    const chapters = fillChapterTimelineGaps({
      chapters: normalizeChapters(
        parseRawChapters(rawJson),
        0,
        effectiveDurationSec,
        targetMinutes,
        speechPacing
      ),
      fallbackSegments: [],
      lines: input.lines,
      totalDurationSec: effectiveDurationSec,
      targetMinutes,
      speechPacing,
    });
    if (chapters.length === 0) throw new Error('章节规划结果为空，请重试或切换模型。');
    return {
      chapters,
      strategy: 'single-pass',
      chunkCount: 1,
      modelUsed,
      usage: totalUsage,
    };
  }

  const chunks = splitLinesIntoPlanChunks(input.lines, maxCharsPerChunk, 60);
  const localSegments: RawPlannedChapter[] = [];

  for (const chunk of chunks) {
    emit(
      Math.min(72, 15 + Math.round(((chunk.index + 1) / chunks.length) * 55)),
      `长视频分段扫描第 ${chunk.index + 1}/${chunks.length} 段（${formatTimeRange(chunk.startSec, chunk.endSec)}）...`
    );
    const mapPrompt = [
      `视频标题：${input.videoTitle}`,
      `全片总时长：${formatTimestamp(effectiveDurationSec)}（${effectiveDurationSec} 秒）`,
      `当前扫描分段：第 ${chunk.index + 1} / ${chunks.length} 段，时间范围 ${formatTimeRange(chunk.startSec, chunk.endSec)}（${Math.floor(chunk.startSec)} 秒 ~ ${Math.ceil(chunk.endSec)} 秒）`,
      descBlock,
      '请提取本时间段内出现的每一场独立演讲 / 主题段落，准确标注来自字幕的真实 startSec 与 endSec（秒），忽略中场音乐或空白等待（如 [music] / Heat.）。title、summary、outline 必须严格仅总结该 [startSec, endSec] 内真实讲到的内容，严禁混入视频简介或其他时间段的议程。如某演讲在分段末尾未结束，请将 endSec 标到本段末尾。',
      `本分段带时间戳原始字幕：\n---\n${chunk.timestampedText}\n---`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { rawJson: rawMapJson } = await trackCall('map', mapPrompt, chunk.index);
    localSegments.push(
      ...normalizeChapters(
        parseRawChapters(rawMapJson),
        chunk.startSec,
        chunk.endSec,
        targetMinutes,
        speechPacing
      )
    );
  }

  emit(82, `已提取 ${localSegments.length} 个局部议题，正在汇总去重并生成全片章节目录...`);

  const localCatalogLines = localSegments.map(
    (seg, idx) =>
      `${idx + 1}. [${formatTimeRange(seg.startSec ?? 0, seg.endSec ?? 0)}] (${seg.startSec}s - ${seg.endSec}s) ${seg.title} | 形式:${seg.suggestedMode} | 概要:${seg.summary} | 要点:${(seg.outline ?? []).join('；')}`
  );
  const reducePrompt = [
    `视频标题：${input.videoTitle}`,
    `全片总时长：${formatTimestamp(effectiveDurationSec)}（${effectiveDurationSec} 秒）`,
    chapterSizingGuidance,
    descBlock,
    '以下是按时间顺序从全片所有分段扫描出的局部议题列表（相邻分段存在约 60 秒重叠，跨段演讲可能被拆成两条相邻记录）：',
    localCatalogLines.join('\n'),
    [
      '请执行最终汇总、去重与厚章归组（Reduce）：',
      '1. 合并被分段边界切开的同一场演讲（取最早真实 startSec 与最晚真实 endSec），消除重叠；',
      `2. 严禁保留十几分钟的碎章！将相邻且主题相关的演讲合并为「每章覆盖约 60–100 分钟原始素材」的厚实主题大章（全片约 ${idealThickMinCount}–${idealThickMaxCount} 章，例如 10 小时大会约 7–9 章），确保每章足以撑起 30–60 分钟的深度播客；`,
      '3. **严格时间轴与大纲对齐**：每章的 title、summary、outline 必须 100% 仅总结该最终 [startSec, endSec] 内确实包含的局部议题，严禁把相邻章节的演讲主题、版本号或嘉宾误写到本章！',
      '4. 为每个最终章节基于实际原素材跨度与干货密度评估 recommendedMinutes（30–60 整数）及 1 句中文 densityReason；',
      `5. 确保最终章节严格递增、互不重叠，完整覆盖从 0 秒到 ${effectiveDurationSec} 秒的整场内容，绝不遗漏后半程！`,
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');

  const { rawJson: rawReduceJson, modelUsed } = await trackCall('reduce', reducePrompt);
  let finalChapters = normalizeChapters(
    parseRawChapters(rawReduceJson),
    0,
    effectiveDurationSec,
    targetMinutes,
    speechPacing
  );
  const localNormalized = normalizeChapters(
    localSegments,
    0,
    effectiveDurationSec,
    targetMinutes,
    speechPacing
  );
  const lastLocalEnd = localNormalized[localNormalized.length - 1]?.endSec ?? 0;
  const lastReducedEnd = finalChapters[finalChapters.length - 1]?.endSec ?? 0;
  if (
    finalChapters.length === 0 ||
    (localNormalized.length > 0 && lastLocalEnd > 600 && lastReducedEnd < lastLocalEnd * 0.6)
  ) {
    finalChapters = localNormalized;
  }

  finalChapters = fillChapterTimelineGaps({
    chapters: finalChapters,
    fallbackSegments: localNormalized,
    lines: input.lines,
    totalDurationSec: effectiveDurationSec,
    targetMinutes,
    speechPacing,
  });

  if (finalChapters.length === 0) {
    throw new Error('超长视频章节规划未能提取出有效章节，请重试。');
  }
  return {
    chapters: finalChapters,
    strategy: 'map-reduce',
    chunkCount: chunks.length,
    modelUsed,
    usage: totalUsage,
  };
}
