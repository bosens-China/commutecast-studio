import type { Hono } from 'hono';
import { z } from 'zod';
import { batchQueue } from '../queue.ts';
import type { ChapterTargetMinutes, PodcastMode, QueuePriority, TtsEngine } from '../types.ts';
import { VoiceCastingBlockedError } from '../voiceCastingGuard.ts';
import {
  chapterMinutesSchema,
  pronunciationHintSchema,
  segmentItemSchema,
  speakerBindingSchema,
} from './phase2Schemas.ts';

const addQueueTasksSchema = z.object({
  urls: z.array(z.string()).optional(),
  rawText: z.string().optional(),
  priority: z.enum(['high', 'normal', 'low']).optional(),
  presetId: z.string().optional(),
  mode: z.enum(['auto', 'solo', 'dual', 'multi']).optional(),
  targetChapterMinutes: chapterMinutesSchema.optional(),
  customNote: z.string().optional(),
  ttsEngine: z.enum(['local', 'gemini']).optional(),
  dualTtsCompare: z.boolean().optional(),
  cloneSourceSpeaker: z.boolean().optional(),
  autoStart: z.boolean().optional(),
});

const addTextTaskSchema = z.object({
  title: z.string().optional(),
  rawText: z.string().min(1),
  skipRewrite: z.boolean().optional(),
  priority: z.enum(['high', 'normal', 'low']).optional(),
  presetId: z.string().optional(),
  mode: z.enum(['auto', 'solo', 'dual', 'multi']).optional(),
  targetChapterMinutes: chapterMinutesSchema.optional(),
  customNote: z.string().optional(),
  ttsEngine: z.enum(['local', 'gemini']).optional(),
  dualTtsCompare: z.boolean().optional(),
  autoStart: z.boolean().optional(),
});

const addBranchTaskSchema = z.object({
  parentEpisodeId: z.string().optional(),
  groupId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  originalTitle: z.string().optional(),
  sourceUrl: z.string().optional(),
  sourceAuthor: z.string().optional(),
  coverPath: z.string().optional(),
  coverUrl: z.string().optional(),
  outline: z.array(z.string()).optional(),
  segments: z.array(segmentItemSchema).min(1),
  speakerBindings: z.array(speakerBindingSchema),
  ttsEngine: z.enum(['local', 'gemini']).optional(),
  branchLabel: z.string().optional(),
  allowDuplicateVoices: z.boolean().optional(),
  pronunciationHints: z.array(pronunciationHintSchema).max(24).optional(),
  autoStart: z.boolean().optional(),
});

const updateQueueTaskSchema = z.object({
  priority: z.enum(['high', 'normal', 'low']).optional(),
  direction: z.enum(['up', 'down']).optional(),
  promoteToTop: z.boolean().optional(),
  presetId: z.string().optional(),
  customNote: z.string().optional(),
});

export function mountQueueRoutes(app: Hono): void {
  app.get('/api/queue', async (c) => c.json(await batchQueue.getState()));

  app.post('/api/queue/tasks', async (c) => {
    const parsed = addQueueTasksSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '队列任务参数无效', issues: parsed.error.issues }, 400);
    return c.json(await batchQueue.addTasks(parsed.data), 201);
  });

  app.post('/api/queue/audio-task', async (c) => {
    try {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File))
        return c.json({ error: '请上传有效的音频或视频文件（file 字段）。' }, 400);
      const getStr = (k: string): string | undefined => {
        const v = form.get(k);
        return typeof v === 'string' && v.trim() ? v.trim() : undefined;
      };
      const rawPri = getStr('priority');
      const rawMode = getStr('mode');
      const rawEngine = getStr('ttsEngine');
      const rawMin = Number.parseInt(getStr('targetChapterMinutes') || '', 10);
      const rawDualTts = getStr('dualTtsCompare');
      const rawAutoStart = getStr('autoStart');
      const res = await batchQueue.addAudioTask(file, {
        title: getStr('title'),
        priority:
          rawPri === 'high' || rawPri === 'normal' || rawPri === 'low'
            ? (rawPri as QueuePriority)
            : undefined,
        presetId: getStr('presetId'),
        mode:
          rawMode === 'auto' || rawMode === 'solo' || rawMode === 'dual' || rawMode === 'multi'
            ? (rawMode as PodcastMode)
            : undefined,
        targetChapterMinutes:
          rawMin === 10 || rawMin === 20 || rawMin === 30 || rawMin === 45 || rawMin === 60
            ? (rawMin as ChapterTargetMinutes)
            : undefined,
        customNote: getStr('customNote'),
        ttsEngine:
          rawEngine === 'local' || rawEngine === 'gemini' ? (rawEngine as TtsEngine) : undefined,
        dualTtsCompare: rawDualTts === 'true' || rawDualTts === '1',
        autoStart: rawAutoStart === 'true' || rawAutoStart === '1',
      });
      return c.json(res, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '音频入队失败' }, 400);
    }
  });

  app.post('/api/queue/text-task', async (c) => {
    const parsed = addTextTaskSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '文本任务参数无效', issues: parsed.error.issues }, 400);
    try {
      return c.json(await batchQueue.addTextTask(parsed.data), 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '文本任务入队失败' }, 400);
    }
  });

  app.post('/api/queue/branch-task', async (c) => {
    const parsed = addBranchTaskSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '分支任务参数无效', issues: parsed.error.issues }, 400);
    try {
      const normalizedSegments = parsed.data.segments.map((s, idx) => ({
        id: s.id || `seg-${idx + 1}`,
        speaker: s.speaker,
        style: s.style || '自然清晰',
        text: s.text,
      }));
      return c.json(
        await batchQueue.addBranchTask({ ...parsed.data, segments: normalizedSegments }),
        201
      );
    } catch (err) {
      if (err instanceof VoiceCastingBlockedError) {
        return c.json({ error: err.message, code: err.code, castingCheck: err.validation }, 409);
      }
      return c.json({ error: err instanceof Error ? err.message : '分支任务入队失败' }, 400);
    }
  });

  app.post('/api/queue/start', async (c) => c.json(await batchQueue.start()));
  app.post('/api/queue/pause', async (c) => c.json(await batchQueue.pause()));
  app.post('/api/queue/cancel-running', async (c) => c.json(await batchQueue.cancelRunning()));
  app.post('/api/queue/clear-completed', async (c) => c.json(await batchQueue.clearCompleted()));

  app.patch('/api/queue/tasks/:id', async (c) => {
    const parsed = updateQueueTaskSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '任务更新参数无效', issues: parsed.error.issues }, 400);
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
      if (!(file instanceof File))
        return c.json({ error: '请上传有效的音频文件（file 字段）。' }, 400);
      return c.json(await batchQueue.attachAudio(c.req.param('id'), file));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '附加音频失败' }, 400);
    }
  });

  app.delete('/api/queue/tasks/:id', async (c) =>
    c.json(await batchQueue.deleteTask(c.req.param('id')))
  );
}
