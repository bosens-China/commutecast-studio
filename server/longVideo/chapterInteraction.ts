import { executeWithGeminiPool } from '../geminiPool.ts';
import type { GeminiRewriteModel } from '../types.ts';
import { recordUsage } from '../usage.ts';
import type { ChapterWriterTurn } from './chapterPrompts.ts';
import { extractInteractionUsage, type GeminiTokenUsage } from './transcriptSlice.ts';

export type ChapterWriterCaller = (params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  input: string;
  previousInteractionId?: string;
  turns: ChapterWriterTurn[];
  enableSearch: boolean;
  schema: Record<string, unknown>;
  jobId?: string;
}) => Promise<{
  rawJson: string;
  keyTier: 'free' | 'paid';
  failoverFromFree: boolean;
  interactionId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}>;

export function buildChapterInteractionParams(params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  input: string;
  previousInteractionId?: string;
  enableSearch: boolean;
  schema: Record<string, unknown>;
}) {
  return {
    model: params.model,
    system_instruction: params.systemInstruction,
    input: params.input,
    ...(params.previousInteractionId
      ? { previous_interaction_id: params.previousInteractionId }
      : {}),
    ...(params.enableSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
    // Restrict gemini-4-helium to medium thinking (~3.8x faster, ~4.1x fewer tokens, stays within KV Cache TTL);
    // never set thinking_level on gemini-3.8-flash (default keeps low latency).
    ...(params.model === 'gemini-4-helium'
      ? { generation_config: { thinking_level: 'medium' as const } }
      : {}),
    // store: true enables Gemini Interactions KV Cache reuse via previous_interaction_id.
    store: true,
    response_format: {
      type: 'text' as const,
      mime_type: 'application/json' as const,
      schema: params.schema,
    },
  };
}

/**
 * Seeds a single lightweight (2-token output) stored interaction carrying the chapter's
 * static project context so every sub-section branches off `previous_interaction_id`
 * and actually hits Gemini's KV cache (~75% cached_tokens) without cross-section pollution.
 */
export async function createChapterCacheAnchor(params: {
  model: GeminiRewriteModel;
  systemInstruction: string;
  staticProjectPrefix: string;
  enableSearch?: boolean;
  jobId?: string;
  shouldRecord?: boolean;
}): Promise<{ id: string; keyTier: 'free' | 'paid'; usage: GeminiTokenUsage } | null> {
  const input = `${params.staticProjectPrefix}\n\n---\n\n请完整阅读并记住以上全部静态规则、术语表与章节背景，本轮仅回复“收到”两个字。`;
  try {
    const poolRes = await executeWithGeminiPool(
      {
        model: params.model,
        operation: 'rewrite',
        requiresPaidFeature: Boolean(params.enableSearch),
        paidFeatureName: 'Google 联网搜索核实（Search Grounding）',
        jobId: params.jobId,
        label: `Gemini 缓存锚点 (${params.model})`,
      },
      ({ ai }) =>
        ai.interactions.create({
          model: params.model,
          system_instruction: params.systemInstruction,
          input,
          store: true,
          ...(params.model === 'gemini-4-helium'
            ? { generation_config: { thinking_level: 'medium' as const } }
            : {}),
        })
    );
    const usage = extractInteractionUsage(
      poolRes.data.usage,
      `${params.systemInstruction}\n${input}`,
      poolRes.data.output_text ?? '收到'
    );
    if (params.shouldRecord) {
      void recordUsage({
        provider: 'gemini',
        keyTier: poolRes.keyTier,
        operation: 'rewrite',
        model: params.model,
        ...usage,
        status: 'ok',
        jobId: params.jobId,
      }).catch(() => undefined);
    }
    const id = poolRes.data.id?.trim();
    if (!id) return null;
    return { id, keyTier: poolRes.keyTier, usage };
  } catch {
    return null;
  }
}

export const defaultChapterWriterCaller: ChapterWriterCaller = async ({
  model,
  systemInstruction,
  input,
  previousInteractionId,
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
        buildChapterInteractionParams({
          model,
          systemInstruction,
          input,
          previousInteractionId,
          enableSearch,
          schema,
        })
      )
  );
  const rawJson = poolRes.data.output_text?.trim();
  if (!rawJson) throw new Error('AI 章节改写未返回有效 JSON 结果，请重试。');
  return {
    rawJson,
    keyTier: poolRes.keyTier,
    failoverFromFree: poolRes.failoverFromFree,
    interactionId: poolRes.data.id?.trim() || undefined,
    ...extractInteractionUsage(poolRes.data.usage, `${systemInstruction}\n${input}`, rawJson),
  };
};
