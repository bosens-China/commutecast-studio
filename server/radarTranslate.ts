import { loadConfig } from './config.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import { extractInteractionUsage } from './longVideo/transcriptSlice.ts';
import type { RadarVideoItem } from './radarTypes.ts';
import {
  callOpenAiCompatibleChat,
  isTextLlmConfigured,
  resolveActiveTextLlmConfig,
} from './textLlmClient.ts';
import { recordUsage } from './usage.ts';

const CJK_CHAR_REGEX = /[\u4e00-\u9fff]/g;
const BATCH_SIZE = 20;

export function hasSufficientChineseTitle(text: string): boolean {
  const nonSpaceLen = text.replace(/\s+/g, '').length;
  if (nonSpaceLen === 0) return true;
  const cjkCount = (text.match(CJK_CHAR_REGEX) ?? []).length;
  return cjkCount >= 4 || cjkCount / nonSpaceLen >= 0.25;
}

export function needsRadarTranslation(item: RadarVideoItem): boolean {
  if (item.isShort) return false;
  const needsTitle = !item.translatedTitle && !hasSufficientChineseTitle(item.title);
  const hasDesc = Boolean(item.descriptionSnippet?.trim());
  const needsDesc =
    hasDesc &&
    !item.translatedDescription &&
    !hasSufficientChineseTitle(item.descriptionSnippet ?? '');
  return needsTitle || needsDesc;
}

export async function isTextLlmReady(): Promise<boolean> {
  return isTextLlmConfigured(await loadConfig());
}

function extractJsonPayload(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  if (candidate.startsWith('[') || candidate.startsWith('{')) return candidate;
  const arrStart = candidate.indexOf('[');
  const arrEnd = candidate.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    return candidate.slice(arrStart, arrEnd + 1);
  }
  return candidate;
}

export interface TranslatedRadarEntry {
  title?: string;
  description?: string;
}

export function parseBatchTranslationJson(raw: string): Record<string, TranslatedRadarEntry> {
  const cleaned = extractJsonPayload(raw);
  const parsed = JSON.parse(cleaned) as unknown;
  const result: Record<string, TranslatedRadarEntry> = {};

  if (Array.isArray(parsed)) {
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue;
      const obj = row as Record<string, unknown>;
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      const rawTitle =
        typeof obj.zhTitle === 'string' ? obj.zhTitle : typeof obj.zh === 'string' ? obj.zh : '';
      const rawDesc = typeof obj.zhDesc === 'string' ? obj.zhDesc : '';
      const title = rawTitle.replace(/\s+/g, ' ').trim() || undefined;
      const description = rawDesc.replace(/\s+/g, ' ').trim() || undefined;
      if (id && (title || description)) {
        result[id] = { title, description };
      }
    }
    return result;
  }

  if (parsed && typeof parsed === 'object') {
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val === 'string' && val.trim()) {
        result[id.trim()] = { title: val.trim().replace(/\s+/g, ' ') };
      }
    }
  }
  return result;
}

export async function batchTranslateRadarItems(
  items: RadarVideoItem[],
  options?: { maxItems?: number }
): Promise<{
  translatedCount: number;
  skippedNoKey: boolean;
  translations: Record<string, TranslatedRadarEntry>;
}> {
  const config = await loadConfig();
  if (!isTextLlmConfigured(config)) {
    return { translatedCount: 0, skippedNoKey: true, translations: {} };
  }
  const activeTarget = resolveActiveTextLlmConfig(config);

  const maxItems = options?.maxItems ?? 100;
  const candidates = items.filter(needsRadarTranslation).slice(0, maxItems);

  if (candidates.length === 0) {
    return { translatedCount: 0, skippedNoKey: false, translations: {} };
  }

  const systemInstruction = [
    '你是资深中文跨领域播客编辑，负责把一批外语 YouTube 视频的标题与简介批量翻译成简洁、精准、大白话的中文。',
    '要求：',
    '1. 保留各领域核心外语专有名词、缩写、产品名与人名（如金融、科技、医学、科学、商业等领域常用术语），不强行直译常见专名。',
    '2. zhTitle 干练直白，去掉营销感叹号与废话；若原标题已是中文可省略 zhTitle。',
    '3. zhDesc 用 25~65 字大白话总结这期讲什么核心内容（忽略赞助广告、链接和关注引导）；若原 desc 为空或已是中文可省略 zhDesc。',
    '4. 严格仅输出 JSON 数组：[{"id":"<videoId>","zhTitle":"中文标题","zhDesc":"一句话中文简介"}]，不要输出其他任何内容。',
  ].join('\n');

  const translations: Record<string, TranslatedRadarEntry> = {};

  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const batch = candidates.slice(i, i + BATCH_SIZE);
    const payload = JSON.stringify(
      batch.map((b) => ({
        id: b.videoId,
        channel: b.sourceName,
        title: b.translatedTitle ? undefined : b.title,
        desc: b.translatedDescription ? undefined : b.descriptionSnippet?.slice(0, 180),
      }))
    );

    try {
      let rawText = '';
      if (activeTarget.provider !== 'gemini') {
        const chat = await callOpenAiCompatibleChat({
          provider: activeTarget.provider,
          baseUrl: activeTarget.baseUrl,
          apiKey: activeTarget.apiKey,
          model: activeTarget.model,
          systemInstruction,
          input: payload,
          label: `雷达标题与简介批量翻译 (${batch.length} 条)`,
          maxRetries: 1,
          baseDelayMs: 800,
        });
        rawText = chat.text;
        void recordUsage({
          provider: chat.provider,
          keyTier: 'paid',
          operation: 'rewrite',
          model: chat.model,
          inputTokens: chat.inputTokens,
          outputTokens: chat.outputTokens,
          cachedTokens: chat.cachedTokens,
          searchUsed: false,
          failoverFromFree: false,
          status: 'ok',
        }).catch(() => undefined);
      } else {
        const res = await executeWithGeminiPool(
          {
            model: 'gemini-4-helium',
            operation: 'rewrite',
            label: `雷达标题与简介批量翻译 (${batch.length} 条)`,
            maxRetries: 1,
            baseDelayMs: 800,
          },
          ({ ai }) =>
            ai.interactions.create({
              model: 'gemini-4-helium',
              system_instruction: systemInstruction,
              input: payload,
              store: false,
            })
        );

        rawText = res.data.output_text?.trim() ?? '';
        const usage = extractInteractionUsage(
          res.data.usage,
          `${systemInstruction}\n${payload}`,
          rawText
        );
        void recordUsage({
          provider: 'gemini',
          keyTier: res.keyTier,
          operation: 'rewrite',
          model: 'gemini-4-helium',
          ...usage,
          searchUsed: false,
          failoverFromFree: res.failoverFromFree,
          status: 'ok',
        }).catch(() => undefined);
      }

      const parsed = parseBatchTranslationJson(rawText);
      for (const item of batch) {
        const entry = parsed[item.videoId];
        if (!entry) continue;
        const cleanTitle =
          entry.title &&
          !item.translatedTitle &&
          entry.title !== item.title &&
          entry.title.length <= Math.max(90, item.title.length * 3)
            ? entry.title
            : undefined;
        const cleanDesc =
          entry.description && !item.translatedDescription && entry.description.length <= 160
            ? entry.description
            : undefined;
        if (cleanTitle || cleanDesc) {
          translations[item.videoId] = { title: cleanTitle, description: cleanDesc };
        }
      }
    } catch {
      // Non-fatal: keep remaining batches and existing translations intact
    }
  }

  return {
    translatedCount: Object.keys(translations).length,
    skippedNoKey: false,
    translations,
  };
}
