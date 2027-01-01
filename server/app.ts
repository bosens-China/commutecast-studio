import { createNodeWebSocket } from '@hono/node-ws';
import { type Context, Hono } from 'hono';
import { optimizeScript } from './ai.ts';
import {
  audioExtractJsonSchema,
  cacheClearSchema,
  MODE_ENUM,
  parseChapterTargetMinutes,
  parseFiniteFloat,
  parseFiniteInt,
  scriptOptimizeSchema,
  ttsSynthesizeSchema,
  youtubeExtractSchema,
} from './appSchemas.ts';
import { processAudioExtract } from './audio.ts';
import {
  cleanupJobCache,
  configPatchSchema,
  getPublicConfig,
  loadConfig,
  loadJobData,
  saveConfig,
  toPublicConfig,
} from './config.ts';
import { LocalServiceTimeoutError, LocalServiceUnavailableError, runDoctor } from './doctor.ts';
import { mountChatGptRoutes } from './routes/chatgptRoutes.ts';
import { createLocalProxyRoutes } from './routes/localProxy.ts';
import { mountKeysUsageRoutes } from './routes/keysUsageRoutes.ts';
import { mountP0P1Routes } from './routes/p0p1Routes.ts';
import { mountPhase2Routes } from './routes/phase2Routes.ts';
import { mountProjectRoutes } from './routes/projectRoutes.ts';
import { mountRadarRoutes } from './routes/radarRoutes.ts';
import { buildSkillExportMarkdown, buildSkillTemplateMarkdown } from './skillExport.ts';
import { DownloadStalledError } from './stallWatchdog.ts';
import { synthesizeCloudTts } from './tts.ts';
import type { CookiesBrowser, PodcastMode, TtsEngine } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { VoiceCastingBlockedError } from './voiceCastingGuard.ts';
import { wsHub } from './ws.ts';
import { extractYouTubeTranscript } from './youtube.ts';

const SERVER_STARTED_AT = Date.now();

export interface CreatedApp {
  app: Hono;
  injectWebSocket: ReturnType<typeof createNodeWebSocket>['injectWebSocket'];
}

export function createApp(runtimeInfo?: {
  host?: string;
  port?: number;
  version?: string;
}): CreatedApp {
  const app = new Hono();
  const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app });

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : '服务器内部错误';
    return c.json({ error: message }, 500);
  });

  app.get(
    '/ws',
    upgradeWebSocket(() => ({
      onOpen(_event, ws) {
        wsHub.addClient(ws);
      },
      onClose(_event, ws) {
        wsHub.removeClient(ws);
      },
      onError(_event, ws) {
        wsHub.removeClient(ws);
      },
      onMessage(event, ws) {
        if (String(event.data) === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        }
      },
    }))
  );

  app.get('/api/health', async (c) => {
    const config = await loadConfig();
    return c.json({
      ok: true,
      version: runtimeInfo?.version || '2.0.0',
      uptimeSec: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      host: runtimeInfo?.host || config.host,
      port: runtimeInfo?.port || config.port,
    });
  });

  app.get('/api/doctor', async (c) => {
    const rawAsr = c.req.query('asrBaseUrl') || undefined;
    const rawTts = c.req.query('ttsBaseUrl') || undefined;
    let asrBaseUrl: string | undefined;
    let ttsBaseUrl: string | undefined;
    try {
      if (rawAsr) asrBaseUrl = sanitizeLocalServiceUrl(rawAsr);
      if (rawTts) ttsBaseUrl = sanitizeLocalServiceUrl(rawTts);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '无效的本地服务地址' }, 400);
    }
    const report = await runDoctor({ asrBaseUrl, ttsBaseUrl });
    wsHub.emitDoctorStatus(report);
    return c.json(report);
  });

  app.get('/api/config', async (c) => {
    const publicCfg = await getPublicConfig();
    return c.json({
      ...publicCfg,
      host: runtimeInfo?.host || publicCfg.host,
      port: runtimeInfo?.port || publicCfg.port,
    });
  });

  const handleConfigUpdate = async (c: Context) => {
    const body = await c.req.json().catch(() => null);
    const parsed = configPatchSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const field = firstIssue?.path?.length ? `${firstIssue.path.join('.')} ` : '';
      const detail = firstIssue?.message ? `（${field}${firstIssue.message}）` : '';
      return c.json({ error: `配置参数校验失败${detail}`, issues: parsed.error.issues }, 400);
    }
    const updated = await saveConfig(parsed.data);
    const publicCfg = toPublicConfig(updated);
    return c.json({
      ...publicCfg,
      host: runtimeInfo?.host || publicCfg.host,
      port: runtimeInfo?.port || publicCfg.port,
    });
  };
  app.put('/api/config', handleConfigUpdate);
  app.patch('/api/config', handleConfigUpdate);

  app.post('/api/cache/clear', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = cacheClearSchema.safeParse(body);
    const olderThanDays = parsed.success ? (parsed.data.olderThanDays ?? 0) : 0;
    const stats = await cleanupJobCache(olderThanDays);
    return c.json({ ok: true, ...stats });
  });

  const handleYouTubeExtract = async (c: Context) => {
    const body = await c.req.json().catch(() => null);
    const parsed = youtubeExtractSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '请输入有效的 YouTube 视频链接与提取参数。' }, 400);
    }
    try {
      const result = await extractYouTubeTranscript(parsed.data);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '字幕提取失败';
      wsHub.emitError(undefined, { message: msg, code: 'YOUTUBE_EXTRACT_ERROR' });
      return c.json({ error: msg }, 400);
    }
  };

  app.post('/api/youtube/extract', handleYouTubeExtract);
  app.post('/api/youtube/captions', handleYouTubeExtract);

  app.post('/api/audio/extract', async (c) => {
    const contentType = c.req.header('content-type') || '';
    try {
      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData();
        const file = form.get('file');
        if (!(file instanceof File)) {
          return c.json({ error: '请先上传有效的音频或视频文件（file 字段）。' }, 400);
        }
        const getStr = (key: string): string | undefined => {
          const val = form.get(key);
          return typeof val === 'string' && val.trim() ? val.trim() : undefined;
        };
        const rawMode = getStr('asrMode');
        const rawLocalBase = getStr('asrLocalBaseUrl');
        let asrLocalBaseUrl: string | undefined;
        if (rawLocalBase) {
          try {
            asrLocalBaseUrl = sanitizeLocalServiceUrl(rawLocalBase);
          } catch (err) {
            return c.json(
              { error: err instanceof Error ? err.message : '无效的本地服务地址' },
              400
            );
          }
        }
        const windowMinutes = parseFiniteInt(getStr('windowMinutes'));
        const chunkTargetSec = parseFiniteFloat(getStr('chunkTargetSec'));
        const rawSplitOnly = getStr('splitOnly');

        const result = await processAudioExtract({
          uploadedFile: file,
          jobId: getStr('jobId'),
          asrMode: rawMode === 'local' || rawMode === 'cloud' ? rawMode : undefined,
          asrLocalBaseUrl,
          asrLocalModel: getStr('asrLocalModel'),
          windowMinutes,
          chunkTargetSec,
          title: getStr('title') || file.name,
          splitOnly: rawSplitOnly === 'true' || rawSplitOnly === '1',
        });
        return c.json(result);
      }

      const body = await c.req.json().catch(() => null);
      if (
        body &&
        typeof body === 'object' &&
        'filePath' in body &&
        (body as Record<string, unknown>).filePath !== undefined
      ) {
        return c.json(
          {
            error:
              'HTTP 接口不支持传入服务器本地 filePath，请通过 multipart/form-data 上传文件或使用本地 CLI。',
          },
          400
        );
      }
      const parsed = audioExtractJsonSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: '音频提取参数无效', issues: parsed.error.issues }, 400);
      }
      const result = await processAudioExtract({
        ...parsed.data,
        cookiesBrowser: parsed.data.cookiesBrowser as CookiesBrowser | undefined,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof DownloadStalledError) {
        wsHub.emitError(undefined, { message: err.message, code: err.code, recoverable: true });
        return c.json({ error: err.message, code: err.code }, 504);
      }
      if (err instanceof LocalServiceTimeoutError) {
        wsHub.emitError(undefined, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code }, 504);
      }
      if (err instanceof LocalServiceUnavailableError) {
        wsHub.emitError(undefined, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code }, 503);
      }
      const msg = err instanceof Error ? err.message : '音频提取失败';
      wsHub.emitError(undefined, { message: msg, code: 'AUDIO_EXTRACT_ERROR' });
      return c.json({ error: `音频提取失败：${msg}` }, 500);
    }
  });

  app.get('/api/jobs/:jobId', async (c) => {
    const data = await loadJobData(c.req.param('jobId'));
    if (!data) return c.json({ error: '未找到对应的任务记录。' }, 404);
    return c.json({
      ...data.manifest,
      rawText: data.rawText,
      timestampedText: data.timestampedText,
      windows: data.windows,
    });
  });

  app.get('/api/jobs/:jobId/export', async (c) => {
    const jobId = c.req.param('jobId');
    const data = await loadJobData(jobId);
    if (!data) {
      return c.json({ error: '未找到对应的任务记录。' }, 404);
    }

    const windowParam = (c.req.query('window') || 'all').trim();
    const modeRaw = (c.req.query('mode') || 'auto').trim();
    const mode: PodcastMode = MODE_ENUM.safeParse(modeRaw).success
      ? (modeRaw as PodcastMode)
      : 'auto';
    const voiceCount = parseFiniteInt(c.req.query('voiceCount'));
    const voicesRaw = c.req.query('voices');
    const voices = voicesRaw
      ? voicesRaw
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
      : undefined;
    const customNote = c.req.query('customNote') || undefined;
    const download = c.req.query('download') === '1' || c.req.query('download') === 'true';
    const config = await loadConfig();
    const targetChapterMinutes = parseChapterTargetMinutes(
      c.req.query('targetChapterMinutes'),
      config.defaultChapterTargetMinutes
    );
    const rawEngine = (c.req.query('ttsEngine') || '').trim();
    const ttsEngine: TtsEngine =
      rawEngine === 'local' || rawEngine === 'gemini' ? rawEngine : config.ttsEngine;

    let transcript = data.timestampedText || data.rawText;
    let windowLabel: string | undefined;

    if (windowParam !== 'all') {
      const idx = parseFiniteInt(windowParam);
      if (idx === undefined) {
        return c.json({ error: `无效的分窗索引 ${windowParam}` }, 400);
      }
      const found = data.windows.find((w) => w.index === idx);
      if (!found) {
        return c.json({ error: `未找到分窗索引 ${windowParam}` }, 404);
      }
      transcript = found.timestampedText || found.text;
      windowLabel = found.label;
    }

    const markdown = await buildSkillExportMarkdown({
      meta: data.manifest.meta,
      timestampedText: transcript,
      durationSec: data.manifest.durationSec,
      windowLabel,
      mode,
      targetChapterMinutes,
      ttsEngine,
      voiceCount: Number.isFinite(voiceCount) ? voiceCount : undefined,
      voices,
      customNote,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'text/markdown; charset=utf-8',
    };
    if (download) {
      const safeSlug = data.manifest.jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const suffix = windowParam === 'all' ? 'full' : `win${windowParam}`;
      headers['Content-Disposition'] = `attachment; filename="earflow-${safeSlug}-${suffix}.md"`;
    }

    return new Response(markdown, { status: 200, headers });
  });

  app.get('/api/skill/template', async (c) => {
    const config = await loadConfig();
    const rawEngine = (c.req.query('ttsEngine') || '').trim();
    const ttsEngine: TtsEngine =
      rawEngine === 'local' || rawEngine === 'gemini' ? rawEngine : config.ttsEngine;
    const modeRaw = (c.req.query('mode') || 'auto').trim();
    const mode: PodcastMode = MODE_ENUM.safeParse(modeRaw).success
      ? (modeRaw as PodcastMode)
      : 'auto';
    const targetChapterMinutes = parseChapterTargetMinutes(
      c.req.query('targetChapterMinutes'),
      config.defaultChapterTargetMinutes
    );
    const template = await buildSkillTemplateMarkdown({
      ttsEngine,
      mode,
      targetChapterMinutes,
    });
    return c.json(template);
  });

  app.post('/api/script/optimize', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = scriptOptimizeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '改写请求参数无效。', issues: parsed.error.issues }, 400);
    }
    try {
      const result = await optimizeScript(parsed.data);
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '播客改写失败';
      wsHub.emitError(parsed.data.jobId, { message: msg, code: 'SCRIPT_OPTIMIZE_ERROR' });
      return c.json({ error: `站内 AI 改写失败：${msg}` }, 500);
    }
  });

  app.post('/api/tts/synthesize', async (c) => {
    const parsed = ttsSynthesizeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '缺少待合成的播客台词片段。', issues: parsed.error.issues }, 400);
    try {
      return c.json(await synthesizeCloudTts(parsed.data));
    } catch (err) {
      if (err instanceof VoiceCastingBlockedError) {
        wsHub.emitError(parsed.data.jobId, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code, castingCheck: err.validation }, 409);
      }
      const msg = err instanceof Error ? err.message : '语音合成失败';
      wsHub.emitError(parsed.data.jobId, { message: msg, code: 'TTS_SYNTHESIZE_ERROR' });
      return c.json({ error: `云端 TTS 合成失败：${msg}` }, 500);
    }
  });

  app.route('/api/local', createLocalProxyRoutes());
  mountPhase2Routes(app);
  mountProjectRoutes(app);
  mountKeysUsageRoutes(app);
  mountChatGptRoutes(app);
  mountP0P1Routes(app);
  mountRadarRoutes(app);

  return { app, injectWebSocket };
}
