import type { Hono } from 'hono';
import { z } from 'zod';
import { LocalServiceTimeoutError, LocalServiceUnavailableError } from '../doctor.ts';
import { streamAudioFileWithRange } from '../episodes.ts';
import type { VoiceSource } from '../types.ts';
import { sanitizeLocalServiceUrl } from '../urlSecurity.ts';
import { detectLocalTtsCapabilities, getVoicesPayload } from '../voiceCapabilities.ts';
import {
  designSingleVoice,
  generateStarterVoicePack,
  VoiceDesignUnavailableError,
} from '../voiceDesign.ts';
import {
  generateOrGetVoicePreview,
  resolveSafeVoicePreviewPath,
  VoicePreviewValidationError,
} from '../voicePreview.ts';
import {
  createVoiceProfile,
  deleteVoiceProfile,
  getVoiceById,
  getVoiceClipPath,
} from '../voices.ts';

const starterPackSchema = z.object({ overwrite: z.boolean().optional() });

const designSingleVoiceSchema = z.object({
  name: z.string().min(1).max(40),
  voiceDesignPrompt: z.string().min(4).max(300),
  persona: z.string().max(200).optional(),
  referenceText: z.string().max(400).optional(),
});

const voicePreviewSchema = z.object({
  engine: z.enum(['mimo', 'gemini', 'local']),
  voiceId: z.string().trim().min(1).max(64),
});

export function mountVoiceRoutes(app: Hono): void {
  app.get('/api/voices', async (c) => c.json(await getVoicesPayload()));

  app.get('/api/voices/local-capabilities', async (c) => {
    const rawBaseUrl = c.req.query('baseUrl') || undefined;
    let baseUrl: string | undefined;
    if (rawBaseUrl) {
      try {
        baseUrl = sanitizeLocalServiceUrl(rawBaseUrl);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : '无效的本地服务地址' }, 400);
      }
    }
    return c.json(
      await detectLocalTtsCapabilities({ baseUrl, model: c.req.query('model') || undefined })
    );
  });

  app.post('/api/voices', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File))
        return c.json({ error: '请上传或录制有效的参考音频文件（file 字段）。' }, 400);
      const getStr = (k: string) =>
        typeof form.get(k) === 'string' ? String(form.get(k)).trim() : '';
      const rawSource = getStr('source');
      const source: VoiceSource =
        rawSource === 'record' || rawSource === 'voicedesign' ? rawSource : 'upload';
      const voice = await createVoiceProfile({
        file,
        name: getStr('name') || file.name.replace(/\.[^.]+$/, ''),
        referenceText: getStr('referenceText'),
        persona: getStr('persona'),
        source,
      });
      return c.json({ voice }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '音色创建失败' }, 400);
    }
  });

  app.get('/api/voices/:id/audio', async (c) => {
    const voice = await getVoiceById(c.req.param('id'));
    if (!voice) return c.json({ error: '未找到对应的音色条目。' }, 404);
    return streamAudioFileWithRange(c, getVoiceClipPath(voice), voice.mimeType);
  });

  app.delete('/api/voices/:id', async (c) => {
    const id = c.req.param('id');
    if (!(await deleteVoiceProfile(id))) return c.json({ error: '未找到对应的音色条目。' }, 404);
    return c.json({ ok: true, id });
  });

  app.post('/api/voices/generate-starter-pack', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = starterPackSchema.safeParse(body);
    try {
      return c.json({
        ok: true,
        ...(await generateStarterVoicePack(parsed.success ? parsed.data : {})),
      });
    } catch (err) {
      if (err instanceof VoiceDesignUnavailableError) {
        return c.json({ error: err.message, code: err.code, hint: err.hint }, 400);
      }
      return c.json({ error: err instanceof Error ? err.message : '生成默认声线包失败' }, 502);
    }
  });

  app.post('/api/voices/design-single', async (c) => {
    const parsed = designSingleVoiceSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '请填写有效的声线名称与描述（voiceDesignPrompt）。' }, 400);
    try {
      return c.json({ ok: true, ...(await designSingleVoice(parsed.data)) }, 201);
    } catch (err) {
      if (err instanceof VoiceDesignUnavailableError) {
        return c.json({ error: err.message, code: err.code, hint: err.hint }, 400);
      }
      return c.json({ error: err instanceof Error ? err.message : '按需生成声线失败' }, 502);
    }
  });

  app.post('/api/voices/preview', async (c) => {
    const parsed = voicePreviewSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: '试听参数无效，请提供有效的引擎与音色 ID。' }, 400);
    try {
      const result = await generateOrGetVoicePreview(parsed.data);
      return c.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VoicePreviewValidationError) {
        return c.json({ error: err.message }, 400);
      }
      if (err instanceof LocalServiceTimeoutError) {
        return c.json({ error: err.message, code: err.code }, 504);
      }
      if (err instanceof LocalServiceUnavailableError) {
        return c.json({ error: err.message, code: err.code }, 503);
      }
      const msg = err instanceof Error ? err.message : '生成音色试听失败';
      const isConfigMissing =
        msg.includes('未配置') || msg.includes('API Key') || msg.includes('MIMO_API_KEY');
      return c.json({ error: msg }, isConfigMissing ? 400 : 502);
    }
  });

  app.get('/api/voices/preview/:cacheKey', async (c) => {
    const resolved = resolveSafeVoicePreviewPath(c.req.param('cacheKey'));
    if (!resolved) return c.json({ error: '无效的试听音频标识。' }, 400);
    return streamAudioFileWithRange(c, resolved.filePath, resolved.mimeType);
  });
}
