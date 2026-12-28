import { Hono } from 'hono';
import { z } from 'zod';
import { LocalServiceTimeoutError, LocalServiceUnavailableError } from '../doctor.ts';
import { dependencyInstaller, InstallConflictError } from '../installer.ts';
import {
  InstallValidationError,
  parseInstallMirror,
  parseInstallTarget,
  resolveInstallPlan,
} from '../installPlans.ts';
import {
  deleteEpisodeRecord,
  getEpisodeById,
  getEpisodesListing,
  revealEpisodeInFileManager,
  streamAudioFileWithRange,
} from '../episodes.ts';
import { batchQueue } from '../queue.ts';
import { synthesizeEpisode } from '../synthesize.ts';
import type { VoiceSource } from '../types.ts';
import { sanitizeLocalServiceUrl } from '../urlSecurity.ts';
import { detectLocalTtsCapabilities, getVoicesPayload } from '../voiceCapabilities.ts';
import {
  designSingleVoice,
  generateStarterVoicePack,
  VoiceDesignUnavailableError,
} from '../voiceDesign.ts';
import {
  createVoiceProfile,
  deleteVoiceProfile,
  getVoiceById,
  getVoiceClipPath,
} from '../voices.ts';
import { wsHub } from '../ws.ts';

const speakerBindingSchema = z.object({
  speaker: z.string().min(1),
  source: z.enum(['voice-library', 'mimo-preset', 'gemini-preset', 'local-preset', 'local-default']),
  voiceId: z.string().min(1),
  style: z.string().optional(),
});

const synthesizeEpisodeSchema = z.object({
  title: z.string().min(1),
  sourceUrl: z.string().optional(),
  sourceAuthor: z.string().optional(),
  outline: z.array(z.string()).optional(),
  segments: z
    .array(
      z.object({
        id: z.string().optional(),
        speaker: z.string(),
        style: z.string().optional(),
        text: z.string(),
      })
    )
    .min(1),
  speakerBindings: z.array(speakerBindingSchema).optional(),
  ttsEngine: z.enum(['mimo', 'local', 'gemini']).optional(),
  allowSingleDefaultFallback: z.boolean().optional(),
  jobId: z.string().optional(),
});

const starterPackSchema = z.object({
  overwrite: z.boolean().optional(),
});

const designSingleVoiceSchema = z.object({
  name: z.string().min(1).max(40),
  voiceDesignPrompt: z.string().min(4).max(300),
  persona: z.string().max(200).optional(),
  referenceText: z.string().max(400).optional(),
});

const addQueueTasksSchema = z.object({
  urls: z.array(z.string()).optional(),
  rawText: z.string().optional(),
  priority: z.enum(['high', 'normal', 'low']).optional(),
  presetId: z.string().optional(),
  mode: z.enum(['auto', 'solo', 'dual', 'multi']).optional(),
  customNote: z.string().optional(),
  ttsEngine: z.enum(['mimo', 'local', 'gemini']).optional(),
  autoStart: z.boolean().optional(),
});

const updateQueueTaskSchema = z.object({
  priority: z.enum(['high', 'normal', 'low']).optional(),
  direction: z.enum(['up', 'down']).optional(),
  promoteToTop: z.boolean().optional(),
  presetId: z.string().optional(),
  customNote: z.string().optional(),
});

export function mountPhase2Routes(app: Hono): void {
  // --- Voice Library ---
  app.get('/api/voices', async (c) => {
    const payload = await getVoicesPayload();
    return c.json(payload);
  });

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
    const model = c.req.query('model') || undefined;
    const caps = await detectLocalTtsCapabilities({ baseUrl, model });
    return c.json(caps);
  });

  app.post('/api/voices', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: '请上传或录制有效的参考音频文件（file 字段）。' }, 400);
      }
      const getStr = (k: string): string => {
        const v = form.get(k);
        return typeof v === 'string' ? v.trim() : '';
      };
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
      const msg = err instanceof Error ? err.message : '音色创建失败';
      return c.json({ error: msg }, 400);
    }
  });

  app.get('/api/voices/:id/audio', async (c) => {
    const voice = await getVoiceById(c.req.param('id'));
    if (!voice) {
      return c.json({ error: '未找到对应的音色条目。' }, 404);
    }
    return streamAudioFileWithRange(c, getVoiceClipPath(voice), voice.mimeType);
  });

  app.delete('/api/voices/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = await deleteVoiceProfile(id);
    if (!deleted) {
      return c.json({ error: '未找到对应的音色条目。' }, 404);
    }
    return c.json({ ok: true, id });
  });

  app.post('/api/voices/generate-starter-pack', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = starterPackSchema.safeParse(body);
    try {
      const result = await generateStarterVoicePack(parsed.success ? parsed.data : {});
      return c.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VoiceDesignUnavailableError) {
        return c.json(
          { error: err.message, code: err.code, hint: err.hint },
          400
        );
      }
      const msg = err instanceof Error ? err.message : '生成默认声线包失败';
      return c.json({ error: msg }, 502);
    }
  });

  app.post('/api/voices/design-single', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = designSingleVoiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '请填写有效的声线名称与描述（voiceDesignPrompt）。' }, 400);
    }
    try {
      const result = await designSingleVoice(parsed.data);
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      if (err instanceof VoiceDesignUnavailableError) {
        return c.json({ error: err.message, code: err.code, hint: err.hint }, 400);
      }
      const msg = err instanceof Error ? err.message : '按需生成声线失败';
      return c.json({ error: msg }, 502);
    }
  });

  // --- Episodes & 3-Engine Synthesis ---
  app.get('/api/episodes', async (c) => {
    const listing = await getEpisodesListing();
    return c.json(listing);
  });

  app.post('/api/episodes/synthesize', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = synthesizeEpisodeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '语音合成参数无效', issues: parsed.error.issues }, 400);
    }
    try {
      const result = await synthesizeEpisode(parsed.data);
      return c.json(result);
    } catch (err) {
      if (err instanceof LocalServiceTimeoutError) {
        wsHub.emitError(parsed.data.jobId, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code }, 504);
      }
      if (err instanceof LocalServiceUnavailableError) {
        wsHub.emitError(parsed.data.jobId, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code }, 503);
      }
      const msg = err instanceof Error ? err.message : '播客合成失败';
      wsHub.emitError(parsed.data.jobId, { message: msg, code: 'EPISODE_SYNTHESIZE_ERROR' });
      const status = msg.startsWith('LOCAL_SINGLE_DEFAULT_CONFIRM_REQUIRED') ? 409 : 500;
      return c.json({ error: msg }, status);
    }
  });

  app.get('/api/episodes/:id/audio', async (c) => {
    const episode = await getEpisodeById(c.req.param('id'));
    if (!episode) {
      return c.json({ error: '未找到对应的播客单集。' }, 404);
    }
    const download = c.req.query('download') === '1' || c.req.query('download') === 'true';
    return streamAudioFileWithRange(
      c,
      episode.filePath,
      episode.audioMimeType,
      download ? episode.fileName : undefined
    );
  });

  app.post('/api/episodes/:id/reveal', async (c) => {
    try {
      const res = await revealEpisodeInFileManager(c.req.param('id'));
      return c.json({ ok: true, ...res });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '打开系统文件管理器失败';
      return c.json({ error: msg }, 404);
    }
  });

  app.delete('/api/episodes/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = await deleteEpisodeRecord(id);
    if (!deleted) {
      return c.json({ error: '未找到对应的播客单集。' }, 404);
    }
    return c.json({ ok: true, id });
  });

  // --- Persistent Backend Batch Queue ---
  app.get('/api/queue', async (c) => {
    return c.json(await batchQueue.getState());
  });

  app.post('/api/queue/tasks', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = addQueueTasksSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '队列任务参数无效', issues: parsed.error.issues }, 400);
    }
    const res = await batchQueue.addTasks(parsed.data);
    return c.json(res, 201);
  });

  app.post('/api/queue/start', async (c) => {
    return c.json(await batchQueue.start());
  });

  app.post('/api/queue/pause', async (c) => {
    return c.json(await batchQueue.pause());
  });

  app.post('/api/queue/cancel-running', async (c) => {
    return c.json(await batchQueue.cancelRunning());
  });

  app.post('/api/queue/clear-completed', async (c) => {
    return c.json(await batchQueue.clearCompleted());
  });

  app.patch('/api/queue/tasks/:id', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = updateQueueTaskSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: '任务更新参数无效', issues: parsed.error.issues }, 400);
    }
    try {
      return c.json(await batchQueue.updateTask(c.req.param('id'), parsed.data));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '更新失败' }, 404);
    }
  });

  app.post('/api/queue/tasks/:id/retry', async (c) => {
    try {
      return c.json(await batchQueue.retryTask(c.req.param('id')));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '重试失败' }, 404);
    }
  });

  app.post('/api/queue/tasks/:id/attach-audio', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: '请上传有效的音频文件（file 字段）。' }, 400);
      }
      return c.json(await batchQueue.attachAudio(c.req.param('id'), file));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '附加音频失败' }, 400);
    }
  });

  app.delete('/api/queue/tasks/:id', async (c) => {
    return c.json(await batchQueue.deleteTask(c.req.param('id')));
  });

  // --- Transparent Allowlisted Dependency Installer ---
  app.get('/api/doctor/install/plan', async (c) => {
    try {
      const target = parseInstallTarget(c.req.query('target'));
      const mirror = parseInstallMirror(c.req.query('mirror'));
      const { envOverrides: _ignored, ...plan } = await resolveInstallPlan(target, mirror);
      return c.json(plan);
    } catch (err) {
      if (err instanceof InstallValidationError) {
        return c.json({ error: err.message }, 400);
      }
      const msg = err instanceof Error ? err.message : '生成安装计划失败';
      return c.json({ error: msg }, 400);
    }
  });

  app.get('/api/doctor/install/status', (c) => {
    return c.json(dependencyInstaller.getStatus());
  });

  app.post('/api/doctor/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      target?: string;
      mirror?: string;
    };
    try {
      const target = parseInstallTarget(body.target);
      const mirror = parseInstallMirror(body.mirror);
      const result = await dependencyInstaller.startInstall(target, mirror);
      return c.json(result, 202);
    } catch (err) {
      if (err instanceof InstallValidationError) {
        return c.json({ error: err.message }, 400);
      }
      if (err instanceof InstallConflictError) {
        return c.json({ error: err.message }, 409);
      }
      const msg = err instanceof Error ? err.message : '启动依赖安装失败';
      return c.json({ error: msg }, 500);
    }
  });

  app.post('/api/doctor/install/cancel', (c) => {
    return c.json(dependencyInstaller.cancelInstall());
  });
}
