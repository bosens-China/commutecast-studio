import { Hono } from 'hono';
import { z } from 'zod';
import { testChatGptPlanConnection } from '../chatgptResponses.ts';
import { loadConfig } from '../config.ts';
import { testApiKey } from '../geminiPool.ts';
import { testOpenAiCompatibleConnection } from '../textLlmClient.ts';
import type { KeyTestProvider, UsageRange } from '../types.ts';
import { getUsageSummary, resetUsageLedger } from '../usage.ts';

const testKeySchema = z.union([
  z.object({
    provider: z.enum(['gemini-free', 'gemini-paid']),
    apiKey: z.string().max(256).optional(),
  }),
  z.object({
    tier: z.enum(['free', 'paid', 'qwen', 'chatgpt-plan', 'openai-compat']),
    apiKey: z.string().max(256).optional(),
    baseUrl: z.string().max(512).optional(),
    model: z.string().max(160).optional(),
  }),
]);

export function mountKeysUsageRoutes(app: Hono): void {
  app.post('/api/keys/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = testKeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: '无效的密钥检测目标，支持 free / paid / qwen / chatgpt-plan / openai-compat。' },
        400
      );
    }

    const data = parsed.data;
    if ('provider' in data) {
      const result = await testApiKey(data.provider, data.apiKey);
      return c.json(result);
    }

    if (data.tier === 'free' || data.tier === 'paid') {
      const geminiProvider: KeyTestProvider = data.tier === 'free' ? 'gemini-free' : 'gemini-paid';
      const result = await testApiKey(geminiProvider, data.apiKey);
      return c.json(result);
    }

    const config = await loadConfig();
    if (data.tier === 'chatgpt-plan') {
      const result = await testChatGptPlanConnection(data.model?.trim() || config.chatgptPlanModel);
      return c.json({ ...result, testedDraft: false });
    }
    const draftKey = data.apiKey?.trim() || '';
    const isQwen = data.tier === 'qwen';
    const rawDraftUrl = data.baseUrl?.trim() || '';
    const savedBaseUrl = isQwen ? config.qwenBaseUrl : config.openaiBaseUrl;
    const normUrl = (u: string) => u.trim().replace(/\/+$/, '');
    if (
      !isQwen &&
      !draftKey &&
      rawDraftUrl &&
      normUrl(rawDraftUrl) !== normUrl(savedBaseUrl || '')
    ) {
      return c.json({
        ok: false,
        message:
          '更换自定义 Base URL 时请同时填写对应的 API Key 后再测试（防止将旧服务商密钥发往新地址）。',
        testedDraft: false,
      });
    }
    const baseUrl = rawDraftUrl || savedBaseUrl;
    const model = data.model?.trim() || (isQwen ? config.qwenModel : config.openaiModel);
    const apiKey =
      draftKey || (isQwen ? config.qwenApiKey?.trim() || '' : config.openaiApiKey?.trim() || '');
    const result = await testOpenAiCompatibleConnection({
      provider: data.tier,
      baseUrl,
      apiKey,
      model,
    });
    return c.json({ ...result, testedDraft: draftKey.length > 0 });
  });

  app.get('/api/usage', async (c) => {
    const rawRange = (c.req.query('range') || 'month').trim();
    const range: UsageRange =
      rawRange === 'today' || rawRange === 'month' || rawRange === 'all' ? rawRange : 'month';
    const summary = await getUsageSummary(range);
    return c.json(summary);
  });

  app.post('/api/usage/reset', async (c) => {
    const res = await resetUsageLedger();
    return c.json({ ok: true, ...res });
  });
}
