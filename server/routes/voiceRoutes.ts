import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { z } from 'zod';
import { LocalServiceTimeoutError, LocalServiceUnavailableError } from '../doctor.ts';
import { streamAudioFileWithRange } from '../episodes.ts';
import type { VoiceSource } from '../types.ts';
import { sanitizeLocalServiceUrl, sanitizeUploadExt } from '../urlSecurity.ts';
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
  resolveSafeVoiceClipPath,
  transcribeVoiceAudioFile,
  updateCustomVoice,
  VoiceRefTranscribeError,
} from '../voices.ts';
import { extractVoiceFromYouTube, YouTubeVoiceExtractError } from '../youtubeVoiceExtract.ts';

const MAX_REF_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_REF_EXT = /^\.(wav|mp3|m4a|ogg|webm|flac|aac|mp4)$/;

function mimeFromRefExt(ext: string): string {
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.webm') return 'audio/webm';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.aac') return 'audio/aac';
  return 'audio/wav';
}

const starterPackSchema = z.object({ overwrite: z.boolean().optional() });

const updateVoiceSchema = z
  .object({
    name: z.string().trim().min(1, '音色名称不能为空。').max(40).optional(),
    persona: z.string().max(200).optional(),
    referenceText: z.string().max(400).optional(),
  })
  .refine((v) => v.name !== undefined || v.persona !== undefined || v.referenceText !== undefined, {
    message: '请至少提供一个需要更新的字段。',
  });

const transcribeSavedRefSchema = z.object({ save: z.boolean().optional() });

const designSingleVoiceSchema = z.object({
  name: z.string().min(1).max(40),
  voiceDesignPrompt: z.string().min(4).max(300),
  persona: z.string().max(200).optional(),
  referenceText: z.string().max(400).optional(),
});

const voicePreviewSchema = z.object({
  engine: z.enum(['gemini', 'local']),
  voiceId: z.string().trim().min(1).max(64),
});

const extractYouTubeVoiceSchema = z.object({
  url: z.string().trim().min(1, '请输入 YouTube 视频链接。'),
  name: z.string().trim().max(40).optional(),
  persona: z.string().trim().max(200).optional(),
  startSec: z.number().finite().min(0).max(36_000).optional(),
  durationSec: z.number().finite().min(4).max(15).optional(),
  isolateVocals: z.boolean().optional(),
  cookiesBrowser: z.enum(['none', 'chrome', 'safari', 'edge', 'firefox', 'arc']).optional(),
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

  app.post('/api/voices/transcribe-ref', async (c) => {
    let tempPath: string | null = null;
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: '请上传或录制有效的参考音频文件（file 字段）。' }, 400);
      }
      if (file.size === 0) {
        return c.json({ error: '上传的参考音频为空文件，请重新上传或录制 3–10 秒清晰人声。' }, 400);
      }
      if (file.size > MAX_REF_AUDIO_BYTES) {
        return c.json({ error: '参考干声文件不能超过 10 MB（建议 3–10 秒人声片段）。' }, 400);
      }

      const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
      const rawExt = path.extname(file.name || '').toLowerCase();
      const hasValidMime = rawMime.startsWith('audio/') || rawMime === 'video/webm';
      const hasValidExt = ALLOWED_REF_EXT.test(rawExt);
      if (!hasValidMime && !hasValidExt) {
        return c.json(
          { error: '仅支持常见音频格式（WAV / MP3 / M4A / WebM / OGG / FLAC / AAC）。' },
          400
        );
      }

      const safeExt = hasValidExt
        ? sanitizeUploadExt(file.name, '.wav')
        : rawMime.includes('webm')
          ? '.webm'
          : rawMime.includes('mpeg') || rawMime.includes('mp3')
            ? '.mp3'
            : rawMime.includes('ogg')
              ? '.ogg'
              : rawMime.includes('mp4') || rawMime.includes('m4a')
                ? '.m4a'
                : '.wav';
      const mimeType =
        rawMime && rawMime !== 'application/octet-stream'
          ? rawMime === 'video/webm'
            ? 'audio/webm'
            : rawMime
          : mimeFromRefExt(safeExt);

      const bytes = Buffer.from(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        return c.json({ error: '上传的参考音频为空文件，请重新上传或录制 3–10 秒清晰人声。' }, 400);
      }
      if (bytes.byteLength > MAX_REF_AUDIO_BYTES) {
        return c.json({ error: '参考干声文件不能超过 10 MB（建议 3–10 秒人声片段）。' }, 400);
      }

      tempPath = path.join(
        os.tmpdir(),
        `commutecast-ref-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safeExt}`
      );
      await fs.writeFile(tempPath, bytes);

      const result = await transcribeVoiceAudioFile({
        filePath: tempPath,
        fileName: `ref${safeExt}`,
        mimeType,
        bytes,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof VoiceRefTranscribeError) {
        return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
      }
      const msg = err instanceof Error ? err.message : '自动识别参考文本失败';
      return c.json({ error: msg }, 502);
    } finally {
      if (tempPath) {
        await fs.rm(tempPath, { force: true }).catch(() => undefined);
      }
    }
  });

  app.get('/api/voices/:id/audio', async (c) => {
    const voice = await getVoiceById(c.req.param('id'));
    if (!voice) return c.json({ error: '未找到对应的音色条目。' }, 404);
    return streamAudioFileWithRange(c, getVoiceClipPath(voice), voice.mimeType);
  });

  app.patch('/api/voices/:id', async (c) => {
    const parsed = updateVoiceSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || '音色编辑参数无效。' }, 400);
    }
    try {
      const voice = await updateCustomVoice(c.req.param('id'), parsed.data);
      if (!voice) return c.json({ error: '未找到对应的音色条目。' }, 404);
      return c.json({ voice });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '更新音色失败' }, 400);
    }
  });

  app.post('/api/voices/:id/transcribe-ref', async (c) => {
    const voice = await getVoiceById(c.req.param('id'));
    if (!voice) return c.json({ error: '未找到对应的音色条目。' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const parsed = transcribeSavedRefSchema.safeParse(body);
    const shouldSave = parsed.success ? parsed.data.save !== false : true;

    let clipPath: string;
    try {
      clipPath = resolveSafeVoiceClipPath(voice);
      await fs.access(clipPath);
    } catch {
      return c.json({ error: '未找到该音色对应的音频文件，无法识别。' }, 404);
    }

    const ext = path.extname(voice.fileName).toLowerCase();
    const mimeType =
      (voice.mimeType || mimeFromRefExt(ext)).split(';')[0].trim().toLowerCase() || 'audio/wav';

    try {
      const result = await transcribeVoiceAudioFile({
        filePath: clipPath,
        fileName: voice.fileName,
        mimeType,
      });
      const updatedVoice =
        shouldSave && result.text.trim()
          ? ((await updateCustomVoice(voice.id, { referenceText: result.text })) ?? voice)
          : voice;
      return c.json({ text: result.text, engine: result.engine, voice: updatedVoice });
    } catch (err) {
      if (err instanceof VoiceRefTranscribeError) {
        return c.json({ error: err.message, ...(err.code ? { code: err.code } : {}) }, err.status);
      }
      const msg = err instanceof Error ? err.message : '自动识别参考文本失败';
      return c.json({ error: msg }, 502);
    }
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

  app.post('/api/voices/extract-youtube', async (c) => {
    const parsed = extractYouTubeVoiceSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message || 'YouTube 声线提取参数无效。' },
        400
      );
    }
    try {
      const result = await extractVoiceFromYouTube(parsed.data);
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof YouTubeVoiceExtractError) {
        return c.json({ error: err.message }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : '从 YouTube 提取干声失败' }, 502);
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
      const isConfigMissing = msg.includes('未配置') || msg.includes('API Key');
      return c.json({ error: msg }, isConfigMissing ? 400 : 502);
    }
  });

  app.get('/api/voices/preview/:cacheKey', async (c) => {
    const resolved = resolveSafeVoicePreviewPath(c.req.param('cacheKey'));
    if (!resolved) return c.json({ error: '无效的试听音频标识。' }, 400);
    return streamAudioFileWithRange(c, resolved.filePath, resolved.mimeType);
  });
}
