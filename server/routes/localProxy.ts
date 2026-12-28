import { Hono } from 'hono';
import { z } from 'zod';
import { loadConfig } from '../config.ts';
import {
  buildLocalServiceTimeoutError,
  buildLocalServiceUnavailableError,
  isNetworkConnectionError,
  isTimeoutError,
  pingLocalEndpoint,
} from '../doctor.ts';
import { sanitizeLocalServiceUrl } from '../urlSecurity.ts';
import { buildLocalTtsSpeechPayload } from '../voiceCapabilities.ts';

const pingSchema = z.object({
  baseUrl: z.string().url().optional(),
  kind: z.enum(['asr', 'tts']).optional(),
});

const localTtsSchema = z.object({
  input: z.string().min(1),
  voice: z.string().optional(),
  model: z.string().optional(),
  response_format: z.string().optional(),
  ref_audio: z.string().optional(),
  ref_text: z.string().optional(),
  reference_audio_base64: z.string().optional(),
  reference_text: z.string().optional(),
  instruct: z.string().optional(),
  lang_code: z.string().optional(),
  baseUrl: z.string().url().optional(),
});

export function createLocalProxyRoutes(): Hono {
  const router = new Hono();

  router.post('/ping', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = pingSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '无效的本地服务探测参数。' }, 400);
    }
    const config = await loadConfig();
    const targetUrl =
      parsed.data.baseUrl ||
      (parsed.data.kind === 'tts' ? config.ttsLocalBaseUrl : config.asrLocalBaseUrl);

    try {
      sanitizeLocalServiceUrl(targetUrl);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '非法的本地服务地址' }, 400);
    }

    const result = await pingLocalEndpoint(targetUrl);
    return c.json(result);
  });

  router.post('/asr', async (c) => {
    const started = Date.now();
    try {
      const formData = await c.req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: '请上传有效的音频文件（file 字段）。' }, 400);
      }

      const config = await loadConfig();
      const rawBase =
        typeof formData.get('baseUrl') === 'string' && String(formData.get('baseUrl')).trim()
          ? String(formData.get('baseUrl'))
          : config.asrLocalBaseUrl;
      const model =
        typeof formData.get('model') === 'string' && String(formData.get('model')).trim()
          ? String(formData.get('model'))
          : config.asrLocalModel;

      let cleanBase: string;
      try {
        cleanBase = sanitizeLocalServiceUrl(rawBase);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : '非法的本地 ASR 地址' }, 400);
      }
      const upstreamForm = new FormData();
      upstreamForm.append('file', file, file.name || 'audio.mp3');
      upstreamForm.append('model', model);

      let upstreamRes: Response;
      try {
        upstreamRes = await fetch(`${cleanBase}/v1/audio/transcriptions`, {
          method: 'POST',
          body: upstreamForm,
          signal: AbortSignal.timeout(300_000),
        });
      } catch (err) {
        if (isTimeoutError(err)) {
          const timeoutErr = buildLocalServiceTimeoutError('asr', cleanBase);
          return c.json({ error: timeoutErr.message, code: timeoutErr.code }, 504);
        }
        if (isNetworkConnectionError(err)) {
          const unavailable = buildLocalServiceUnavailableError('asr', cleanBase);
          return c.json({ error: unavailable.message, code: unavailable.code }, 503);
        }
        throw err;
      }

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        return c.json(
          {
            error: `本地 ASR 接口返回 HTTP ${upstreamRes.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
          },
          502
        );
      }

      const contentType = upstreamRes.headers.get('content-type') || '';
      let text = '';
      if (contentType.includes('application/json')) {
        const data = (await upstreamRes.json()) as { text?: string; transcript?: string };
        text = (data.text ?? data.transcript ?? '').trim();
      } else {
        text = (await upstreamRes.text()).trim();
      }

      if (!text) {
        return c.json({ error: '本地 ASR 接口返回了空文本。' }, 502);
      }

      return c.json({
        text,
        elapsedMs: Date.now() - started,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '本地 ASR 代理失败';
      return c.json({ error: `本地 ASR 调用失败：${msg}` }, 502);
    }
  });

  router.post('/tts', async (c) => {
    try {
      const body = await c.req.json().catch(() => null);
      const parsed = localTtsSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: '缺少待合成的文本参数（input）。' }, 400);
      }

      const config = await loadConfig();
      let cleanBase: string;
      try {
        cleanBase = sanitizeLocalServiceUrl(parsed.data.baseUrl || config.ttsLocalBaseUrl);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : '非法的本地 TTS 地址' }, 400);
      }
      const payload = buildLocalTtsSpeechPayload({
        model: parsed.data.model || config.ttsLocalModel,
        input: parsed.data.input,
        voice: parsed.data.voice,
        instruct: parsed.data.instruct,
        langCode: parsed.data.lang_code,
        responseFormat: parsed.data.response_format || 'wav',
        refAudio: parsed.data.ref_audio,
        refText: parsed.data.ref_text,
        referenceAudioBase64: parsed.data.reference_audio_base64,
        referenceText: parsed.data.reference_text,
      });

      let upstreamRes: Response;
      try {
        upstreamRes = await fetch(`${cleanBase}/v1/audio/speech`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(600_000),
        });
      } catch (err) {
        if (isTimeoutError(err)) {
          const timeoutErr = buildLocalServiceTimeoutError('tts', cleanBase);
          return c.json({ error: timeoutErr.message, code: timeoutErr.code }, 504);
        }
        if (isNetworkConnectionError(err)) {
          const unavailable = buildLocalServiceUnavailableError('tts', cleanBase);
          return c.json({ error: unavailable.message, code: unavailable.code }, 503);
        }
        throw err;
      }

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => '');
        return c.json(
          {
            error: `本地 TTS 接口返回 HTTP ${upstreamRes.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
          },
          502
        );
      }

      const audioBuffer = await upstreamRes.arrayBuffer();
      const contentType = upstreamRes.headers.get('content-type') || 'audio/wav';
      return new Response(audioBuffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '本地 TTS 代理失败';
      return c.json({ error: `本地 TTS 调用失败：${msg}` }, 502);
    }
  });

  return router;
}
