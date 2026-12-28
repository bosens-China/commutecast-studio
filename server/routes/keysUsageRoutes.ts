import { Hono } from 'hono';
import { z } from 'zod';
import { testApiKey } from '../geminiPool.ts';
import type { UsageRange } from '../types.ts';
import { getUsageSummary, resetUsageLedger } from '../usage.ts';

const testKeySchema = z.object({
  provider: z.enum(['gemini-free', 'gemini-paid', 'mimo']),
  apiKey: z.string().max(256).optional(),
});

export function mountKeysUsageRoutes(app: Hono): void {
  app.post('/api/keys/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = testKeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: '无效的密钥检测目标，仅支持 gemini-free / gemini-paid / mimo。' },
        400
      );
    }
    const result = await testApiKey(parsed.data.provider, parsed.data.apiKey);
    return c.json(result);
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
