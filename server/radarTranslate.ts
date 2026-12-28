import { resolveGeminiKeys } from './config.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import type { RadarAiPick, RadarVideoItem } from './radarTypes.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';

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

export async function isGeminiConfigured(): Promise<boolean> {
  const keys = await resolveGeminiKeys();
  if (keys.policy === 'free-only') {
    return Boolean(keys.free.value);
  }
  return Boolean(keys.free.value || keys.paid.value);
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
        typeof obj.zhTitle === 'string'
          ? obj.zhTitle
          : typeof obj.zh === 'string'
            ? obj.zh
            : '';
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
  if (!(await isGeminiConfigured())) {
    return { translatedCount: 0, skippedNoKey: true, translations: {} };
  }

  const maxItems = options?.maxItems ?? 100;
  const candidates = items.filter(needsRadarTranslation).slice(0, maxItems);

  if (candidates.length === 0) {
    return { translatedCount: 0, skippedNoKey: false, translations: {} };
  }

  const systemInstruction = [
    '你是资深中文科技与经济播客编辑，负责把一批外语 YouTube 视频的标题与简介批量翻译成简洁、精准、大白话的中文。',
    '要求：',
    '1. 保留 Vite、React、Rust、Go、Python、Node.js、AI、LLM、Agent、RAG 等常见技术专有名词与产品/人名。',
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
      const res = await executeWithGeminiPool(
        {
          model: 'gemini-3.5-flash-lite',
          operation: 'rewrite',
          label: `雷达标题与简介批量翻译 (${batch.length} 条)`,
          maxRetries: 1,
          baseDelayMs: 800,
        },
        ({ ai }) =>
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: systemInstruction,
            input: payload,
            store: false,
          })
      );

      const rawText = res.data.output_text?.trim() ?? '';
      void recordUsage({
        provider: 'gemini',
        keyTier: res.keyTier,
        operation: 'rewrite',
        model: 'gemini-3.5-flash-lite',
        inputTokens: estimateTextTokens(systemInstruction + payload),
        outputTokens: estimateTextTokens(rawText),
        searchUsed: false,
        failoverFromFree: res.failoverFromFree,
        status: 'ok',
      }).catch(() => undefined);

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
          entry.description &&
          !item.translatedDescription &&
          entry.description.length <= 160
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

export async function pickWeeklyHighlightsWithAi(
  items: RadarVideoItem[]
): Promise<RadarAiPick[]> {
  if (!(await isGeminiConfigured())) {
    throw new Error('请先在「设置 → 密钥与用量」配置 Gemini API Key 后再使用 AI 精选推荐。');
  }

  const pool = items.filter((item) => !item.isShort).slice(0, 30);
  if (pool.length === 0) return [];

  const systemInstruction = [
    '你是一位专注程序员成长（前端、构建工具、Rust/Go/Python/Node.js、AI 底层与新软件形态）以及理性经济/全球视野的播客策展人。',
    '从候选长视频中挑出最值得听、信噪比最高、对长期认知成长最有帮助的 3 期。',
    '严格仅输出 JSON 数组（最多 3 项）：[{"videoId":"...","title":"简洁中文标题","reason":"一句话大白话推荐理由（30~55字）"}]，不要输出其他内容。',
  ].join('\n');

  const input = JSON.stringify(
    pool.map((item) => ({
      videoId: item.videoId,
      channel: item.sourceName,
      group: item.group,
      title: item.translatedTitle || item.title,
      originalTitle: item.title,
      durationMin: item.durationSec ? Math.round(item.durationSec / 60) : undefined,
      snippet: (item.translatedDescription || item.descriptionSnippet)?.slice(0, 120),
    }))
  );

  const res = await executeWithGeminiPool(
    {
      model: 'gemini-3.5-flash-lite',
      operation: 'rewrite',
      label: '精选雷达 AI 推荐 3 期',
      maxRetries: 1,
      baseDelayMs: 800,
    },
    ({ ai }) =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: systemInstruction,
        input,
        store: false,
      })
  );

  const rawText = res.data.output_text?.trim() ?? '';
  void recordUsage({
    provider: 'gemini',
    keyTier: res.keyTier,
    operation: 'rewrite',
    model: 'gemini-3.5-flash-lite',
    inputTokens: estimateTextTokens(systemInstruction + input),
    outputTokens: estimateTextTokens(rawText),
    searchUsed: false,
    failoverFromFree: res.failoverFromFree,
    status: 'ok',
  }).catch(() => undefined);

  const validIds = new Set(pool.map((i) => i.videoId));
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonPayload(rawText)) as unknown;
  } catch {
    throw new Error('AI 精选推荐返回格式解析失败，请重试。');
  }
  if (!Array.isArray(parsed)) return [];

  const picks: RadarAiPick[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const videoId = typeof obj.videoId === 'string' ? obj.videoId.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const reason = typeof obj.reason === 'string' ? obj.reason.trim() : '';
    if (videoId && validIds.has(videoId) && title && reason) {
      picks.push({ videoId, title, reason });
    }
    if (picks.length >= 3) break;
  }
  return picks;
}
