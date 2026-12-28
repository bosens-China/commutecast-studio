import { Hono } from 'hono';
import { z } from 'zod';
import {
  addRadarSource,
  generateRadarAiPicks,
  getRadarPayload,
  refreshRadar,
  removeRadarSource,
  resetDefaultRadarSources,
  translateCachedRadarItems,
  updateRadarSource,
} from '../radar.ts';
import type { RadarGroupId } from '../radarTypes.ts';

const RADAR_GROUP_ENUM = z.enum([
  'frontend-build',
  'systems-langs',
  'ai-frontier',
  'econ-world',
  'custom',
]);

const addSourceSchema = z.object({
  input: z.string().trim().min(2).max(300),
  group: RADAR_GROUP_ENUM.optional(),
  name: z.string().trim().max(80).optional(),
});

const patchSourceSchema = z.object({
  enabled: z.boolean().optional(),
  group: RADAR_GROUP_ENUM.optional(),
  name: z.string().trim().min(1).max(80).optional(),
});

const refreshSchema = z.object({
  translate: z.boolean().optional(),
  probeDurations: z.boolean().optional(),
});

const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const translateSchema = z.object({
  days: z.number().int().min(1).max(365).optional(),
  month: z.string().regex(MONTH_REGEX).optional(),
});

const aiPicksSchema = z.object({
  days: z.number().int().min(1).max(365).optional(),
  month: z.string().regex(MONTH_REGEX).optional(),
  minMinutes: z.number().int().min(0).max(120).optional(),
});

function parseIntQuery(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function mountRadarRoutes(app: Hono): void {
  app.get('/api/radar', async (c) => {
    const days = parseIntQuery(c.req.query('days'), 30, 1, 365);
    const rawMonth = c.req.query('month');
    const month = rawMonth && MONTH_REGEX.test(rawMonth) ? rawMonth : undefined;
    const minMinutes = parseIntQuery(c.req.query('minMinutes'), 10, 0, 120);
    const includeShorts =
      c.req.query('includeShorts') === 'true' || c.req.query('includeShorts') === '1';
    const rawGroup = c.req.query('group');
    const group: RadarGroupId | 'all' =
      rawGroup && RADAR_GROUP_ENUM.safeParse(rawGroup).success ? (rawGroup as RadarGroupId) : 'all';

    return c.json(await getRadarPayload({ days, month, group, minMinutes, includeShorts }));
  });

  app.post('/api/radar/refresh', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = refreshSchema.safeParse(body);
    try {
      const summary = await refreshRadar(parsed.success ? parsed.data : undefined);
      const payload = await getRadarPayload({ days: 30, minMinutes: 10 });
      return c.json({ ok: true, summary, payload });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '雷达刷新失败' }, 502);
    }
  });

  app.post('/api/radar/translate', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = translateSchema.safeParse(body);
    try {
      const result = await translateCachedRadarItems(parsed.success ? parsed.data : undefined);
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '批量翻译失败' }, 502);
    }
  });

  app.post('/api/radar/ai-picks', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = aiPicksSchema.safeParse(body);
    try {
      const picks = await generateRadarAiPicks(parsed.success ? parsed.data : undefined);
      return c.json({ ok: true, picks });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '生成 AI 精选失败' }, 400);
    }
  });

  app.post('/api/radar/sources', async (c) => {
    const parsed = addSourceSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '请输入有效的 YouTube 频道 @handle、频道链接或播单链接。' }, 400);
    }
    try {
      const result = await addRadarSource(parsed.data.input, {
        group: parsed.data.group,
        name: parsed.data.name,
      });
      return c.json({ ok: true, ...result }, result.added ? 201 : 200);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '添加订阅源失败' }, 400);
    }
  });

  app.patch('/api/radar/sources/:id', async (c) => {
    const parsed = patchSourceSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '订阅源更新参数无效。' }, 400);
    }
    const updated = await updateRadarSource(c.req.param('id'), parsed.data);
    if (!updated) return c.json({ error: '未找到对应的订阅源。' }, 404);
    return c.json({ ok: true, source: updated });
  });

  app.delete('/api/radar/sources/:id', async (c) => {
    const removed = await removeRadarSource(c.req.param('id'));
    if (!removed) return c.json({ error: '未找到对应的订阅源。' }, 404);
    return c.json({ ok: true, id: c.req.param('id') });
  });

  app.post('/api/radar/sources/reset', async (c) => {
    const sources = await resetDefaultRadarSources();
    return c.json({ ok: true, sources });
  });
}
