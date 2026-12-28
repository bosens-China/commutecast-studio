import { Hono } from 'hono';
import { z } from 'zod';
import { localRuntimeManager } from '../localRuntime.ts';
import { listRecommendedModels, ModelValidationError } from '../modelCatalog.ts';
import { ModelDownloadConflictError, modelDownloadManager } from '../modelDownload.ts';

const downloadModelSchema = z.object({
  modelId: z.string().min(1),
  mirror: z.enum(['modelscope', 'hf-mirror', 'official']).optional(),
  fresh: z.boolean().optional(),
});

const runtimeStartSchema = z.object({
  role: z.enum(['asr', 'tts']),
  mirror: z.enum(['modelscope', 'hf-mirror', 'official']).optional(),
});

const runtimeStopSchema = z.object({
  role: z.enum(['asr', 'tts']),
});

export function mountP0P1Routes(app: Hono): void {
  // --- Recommended Models & Pre-Download Manager ---
  app.get('/api/models/recommended', async (c) => {
    const listing = await listRecommendedModels();
    return c.json(listing);
  });

  app.get('/api/models/download/status', (c) => {
    return c.json(modelDownloadManager.getStatus());
  });

  app.post('/api/models/download', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = downloadModelSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '模型下载参数无效。' }, 400);
    }
    try {
      const result = await modelDownloadManager.startDownload(parsed.data);
      return c.json(result, 202);
    } catch (err) {
      if (err instanceof ModelValidationError) {
        return c.json({ error: err.message }, 400);
      }
      if (err instanceof ModelDownloadConflictError) {
        return c.json({ error: err.message }, 409);
      }
      const msg = err instanceof Error ? err.message : '启动模型下载失败';
      return c.json({ error: msg }, 500);
    }
  });

  app.post('/api/models/download/cancel', (c) => {
    return c.json(modelDownloadManager.cancelDownload());
  });

  // --- Safe Local mlx-audio Runtime Start/Stop ---
  app.get('/api/local/runtime/status', async (c) => {
    const status = await localRuntimeManager.getStatus();
    return c.json(status);
  });

  app.post('/api/local/runtime/start', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = runtimeStartSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '请指定要启动的服务角色（asr 或 tts）。' }, 400);
    }
    try {
      const status = await localRuntimeManager.startService(
        parsed.data.role,
        parsed.data.mirror ?? 'modelscope'
      );
      return c.json(status);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '启动本地语音服务失败';
      return c.json({ error: msg }, 400);
    }
  });

  app.post('/api/local/runtime/stop', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = runtimeStopSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '请指定要停止的服务角色（asr 或 tts）。' }, 400);
    }
    const status = await localRuntimeManager.stopService(parsed.data.role);
    return c.json(status);
  });
}
