import type { Hono } from 'hono';
import { z } from 'zod';
import { streamCoverImage } from '../covers.ts';
import { LocalServiceTimeoutError, LocalServiceUnavailableError } from '../doctor.ts';
import {
  deleteEpisodeRecord,
  getEpisodeById,
  getEpisodesListing,
  revealEpisodeInFileManager,
  streamAudioFileWithRange,
  updateEpisodeRecord,
} from '../episodes.ts';
import { synthesizeEpisode } from '../synthesize.ts';
import { VoiceCastingBlockedError } from '../voiceCastingGuard.ts';
import { wsHub } from '../ws.ts';
import {
  chapterMinutesSchema,
  pronunciationHintSchema,
  segmentItemSchema,
  speakerBindingSchema,
} from './phase2Schemas.ts';

const synthesizeEpisodeSchema = z.object({
  title: z.string().trim().min(1),
  originalTitle: z.string().optional(),
  coverPath: z.string().optional(),
  coverUrl: z.string().optional(),
  groupId: z.string().optional(),
  branchLabel: z.string().optional(),
  parentEpisodeId: z.string().optional(),
  sourceJobId: z.string().optional(),
  targetChapterMinutes: chapterMinutesSchema.optional(),
  sourceUrl: z.string().optional(),
  sourceAuthor: z.string().optional(),
  outline: z.array(z.string()).optional(),
  segments: z.array(segmentItemSchema).min(1),
  speakerBindings: z.array(speakerBindingSchema).optional(),
  ttsEngine: z.enum(['local', 'gemini']).optional(),
  allowDuplicateVoices: z.boolean().optional(),
  allowSingleDefaultFallback: z.boolean().optional(),
  pronunciationHints: z.array(pronunciationHintSchema).max(24).optional(),
  jobId: z.string().optional(),
});

const updateEpisodeSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  branchLabel: z.string().trim().max(60).optional(),
});

export function mountEpisodeRoutes(app: Hono): void {
  app.get('/api/episodes', async (c) => c.json(await getEpisodesListing()));

  app.post('/api/episodes/synthesize', async (c) => {
    const parsed = synthesizeEpisodeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '语音合成参数无效', issues: parsed.error.issues }, 400);
    try {
      return c.json(await synthesizeEpisode(parsed.data));
    } catch (err) {
      if (err instanceof VoiceCastingBlockedError) {
        wsHub.emitError(parsed.data.jobId, { message: err.message, code: err.code });
        return c.json({ error: err.message, code: err.code, castingCheck: err.validation }, 409);
      }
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
      return c.json(
        { error: msg },
        msg.startsWith('LOCAL_SINGLE_DEFAULT_CONFIRM_REQUIRED') ? 409 : 500
      );
    }
  });

  app.get('/api/episodes/:id/audio', async (c) => {
    const episode = await getEpisodeById(c.req.param('id'));
    if (!episode) return c.json({ error: '未找到对应的播客单集。' }, 404);
    const download = c.req.query('download') === '1' || c.req.query('download') === 'true';
    return streamAudioFileWithRange(
      c,
      episode.filePath,
      episode.audioMimeType,
      download ? episode.fileName : undefined
    );
  });

  app.get('/api/episodes/:id/cover', async (c) => {
    const episode = await getEpisodeById(c.req.param('id'));
    if (!episode?.coverPath) return c.json({ error: '未找到对应的封面图。' }, 404);
    return streamCoverImage(c, episode.coverPath);
  });

  app.post('/api/episodes/:id/reveal', async (c) => {
    try {
      return c.json({ ok: true, ...(await revealEpisodeInFileManager(c.req.param('id'))) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '打开系统文件管理器失败' }, 404);
    }
  });

  app.patch('/api/episodes/:id', async (c) => {
    const parsed = updateEpisodeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: '播客单集更新参数无效', issues: parsed.error.issues }, 400);
    const updated = await updateEpisodeRecord(c.req.param('id'), parsed.data);
    if (!updated) return c.json({ error: '未找到对应的播客单集。' }, 404);
    wsHub.emitEpisodeCreated(updated);
    return c.json({ episode: updated });
  });

  app.delete('/api/episodes/:id', async (c) => {
    const id = c.req.param('id');
    if (!(await deleteEpisodeRecord(id))) return c.json({ error: '未找到对应的播客单集。' }, 404);
    return c.json({ ok: true, id });
  });
}
