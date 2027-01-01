import { loadConfig } from '../config.ts';
import { executeWithGeminiPool } from '../geminiPool.ts';
import { callOpenAiCompatibleChat, resolveActiveTextLlmConfig } from '../textLlmClient.ts';
import type { GeminiRewriteModel, UsageProvider } from '../types.ts';
import type { ChapterWriterTurn } from './chapterPrompts.ts';
import { extractInteractionUsage } from './transcriptSlice.ts';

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
  provider?: UsageProvider;
  modelUsed?: string;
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
    // Restrict gemini-4-helium to medium thinking (~3.8x faster, ~4.1x fewer tokens, stays within KV Cache TTL).
    generation_config: { thinking_level: 'medium' as const },
    // Pure implicit prefix caching: zero server-side state, no cross-key 403/404 bugs.
    store: false,
    response_format: {
      type: 'text' as const,
      mime_type: 'application/json' as const,
      schema: params.schema,
    },
  };
}

export const defaultChapterWriterCaller: ChapterWriterCaller = async ({
  model,
  systemInstruction,
  input,
  enableSearch,
  schema,
  jobId,
}) => {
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
      label: `章节精写 (${target.model})`,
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
      label: `Gemini 章节精写 (${model})`,
    },
    ({ ai }) =>
      ai.interactions.create(
        buildChapterInteractionParams({
          model,
          systemInstruction,
          input,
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
    ...extractInteractionUsage(poolRes.data.usage, `${systemInstruction}\n${input}`, rawJson),
  };
};
