import { loadConfig } from './config.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import { extractInteractionUsage } from './longVideo/transcriptSlice.ts';
import { callOpenAiCompatibleChat, resolveActiveTextLlmConfig } from './textLlmClient.ts';
import { recordUsage } from './usage.ts';

const CJK_CHAR_REGEX = /[\u4e00-\u9fff]/g;
const WRAP_QUOTE_REGEX = /^[「『《“"'`]+|[」』》”"'`]+$/g;

function hasSufficientChinese(text: string): boolean {
  const nonSpaceLen = text.replace(/\s+/g, '').length;
  if (nonSpaceLen === 0) return true;
  const cjkCount = (text.match(CJK_CHAR_REGEX) ?? []).length;
  return cjkCount >= 4 || cjkCount / nonSpaceLen >= 0.25;
}

function cleanTranslatedTitle(raw: string): string {
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? '';
  return firstLine
    .replace(/^(标题|译文|中文标题)\s*[:：]\s*/i, '')
    .replace(WRAP_QUOTE_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function maybeTranslateTitleToChinese(
  title: string,
  options?: { jobId?: string }
): Promise<{ title: string; originalTitle?: string }> {
  const original = title.trim();
  if (!original || hasSufficientChinese(original)) {
    return { title: original };
  }

  try {
    const systemInstruction = [
      '你是资深中文跨领域播客编辑，负责把外语视频标题翻译成简洁、自然的中文播客标题。',
      '要求：',
      '1. 保留各领域常见外语专有名词、缩写、产品名与人名（如金融、科技、医学、工程与学术术语），不强行直译通行专名。',
      '2. 去除营销感叹号堆叠与无意义前缀，表达干练顺口，适合纯听觉播报。',
      '3. 仅输出翻译后的单行纯文本标题，不要加引号、书名号或任何解释。',
    ].join('\n');

    const target = resolveActiveTextLlmConfig(await loadConfig());
    let rawText = '';
    if (target.provider !== 'gemini') {
      const chat = await callOpenAiCompatibleChat({
        provider: target.provider,
        baseUrl: target.baseUrl,
        apiKey: target.apiKey,
        model: target.model,
        systemInstruction,
        input: original,
        jobId: options?.jobId,
        label: '标题中文翻译',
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
        jobId: options?.jobId,
      }).catch(() => undefined);
    } else {
      const res = await executeWithGeminiPool(
        {
          model: 'gemini-4-helium',
          operation: 'rewrite',
          jobId: options?.jobId,
          label: '标题中文翻译',
          maxRetries: 1,
          baseDelayMs: 800,
        },
        ({ ai }) =>
          ai.interactions.create({
            model: 'gemini-4-helium',
            system_instruction: systemInstruction,
            input: original,
            store: false,
          })
      );

      rawText = res.data.output_text?.trim() ?? '';
      const usage = extractInteractionUsage(
        res.data.usage,
        `${systemInstruction}\n${original}`,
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
        jobId: options?.jobId,
      }).catch(() => undefined);
    }

    const translated = cleanTranslatedTitle(rawText);

    if (
      !translated ||
      translated === original ||
      translated.length > Math.max(80, original.length * 3)
    ) {
      return { title: original };
    }

    return {
      title: translated,
      originalTitle: original,
    };
  } catch {
    return { title: original };
  }
}
