import type { Hono } from 'hono';
import { z } from 'zod';
import { loadConfig } from '../config.ts';
import { deleteProject, getProjectById, listProjects } from '../db/projectsRepo.ts';
import { ensureYouTubeProject, planProjectById } from '../longVideo/projectService.ts';
import { batchQueue } from '../queue.ts';
import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  GeminiRewriteModel,
  SpeakerBinding,
  TtsEngine,
} from '../types.ts';
import { detectLocalTtsCapabilities } from '../voiceCapabilities.ts';
import { assertSpeakerVoiceBindings, VoiceCastingBlockedError } from '../voiceCastingGuard.ts';
import { listCustomVoices } from '../voices.ts';

const TARGET_MIN_SCHEMA = z
  .union([z.literal(10), z.literal(20), z.literal(30), z.literal(45), z.literal(60)])
  .optional();
const MODEL_SCHEMA = z.enum(['gemini-3.5-flash-lite', 'gemini-helium']).optional();
const MODE_SCHEMA = z.enum(['auto', 'solo', 'dual', 'multi']).optional();
const ENGINE_SCHEMA = z.enum(['mimo', 'local', 'gemini']).optional();
const COOKIES_SCHEMA = z.enum(['none', 'chrome', 'safari', 'edge', 'firefox', 'arc']).optional();

const fromYouTubeSchema = z.object({
  url: z.string().trim().min(5),
  autoPlan: z.boolean().optional(),
  targetChapterMinutes: TARGET_MIN_SCHEMA,
  model: MODEL_SCHEMA,
  cookiesBrowser: COOKIES_SCHEMA,
});

const planProjectSchema = z.object({
  targetChapterMinutes: TARGET_MIN_SCHEMA,
  model: MODEL_SCHEMA,
  force: z.boolean().optional(),
});

const generateChaptersSchema = z.object({
  chapterIds: z.array(z.string().trim().min(1)).min(1),
  mode: MODE_SCHEMA,
  targetChapterMinutes: TARGET_MIN_SCHEMA,
  model: MODEL_SCHEMA,
  customNote: z.string().max(1200).optional(),
  ttsEngine: ENGINE_SCHEMA,
  enableSearch: z.boolean().optional(),
  allowDuplicateVoices: z.boolean().optional(),
  autoStart: z.boolean().optional(),
});

export function mountProjectRoutes(app: Hono): void {
  app.get('/api/projects', (c) => {
    return c.json({ projects: listProjects() });
  });

  app.get('/api/projects/:id', (c) => {
    const project = getProjectById(c.req.param('id'));
    if (!project) {
      return c.json({ error: '未找到对应的长视频章节本。' }, 404);
    }
    return c.json({ project });
  });

  app.post('/api/projects/from-youtube', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = fromYouTubeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: '请输入有效的 YouTube 视频链接与规划参数。', issues: parsed.error.issues },
        400
      );
    }
    try {
      const result = await ensureYouTubeProject({
        url: parsed.data.url,
        autoPlan: parsed.data.autoPlan,
        targetChapterMinutes: parsed.data.targetChapterMinutes as ChapterTargetMinutes | undefined,
        model: parsed.data.model as GeminiRewriteModel | undefined,
        cookiesBrowser: parsed.data.cookiesBrowser as CookiesBrowser | undefined,
      });
      return c.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '创建长视频章节本失败';
      return c.json({ error: msg }, 400);
    }
  });

  app.post('/api/projects/:id/plan', async (c) => {
    const id = c.req.param('id');
    const existing = getProjectById(id);
    if (!existing) {
      return c.json({ error: '未找到对应的长视频章节本。' }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = planProjectSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return c.json({ error: '章节规划参数无效。', issues: parsed.error.issues }, 400);
    }
    try {
      const project = await planProjectById(id, {
        targetChapterMinutes: parsed.data.targetChapterMinutes as ChapterTargetMinutes | undefined,
        model: parsed.data.model as GeminiRewriteModel | undefined,
        force: parsed.data.force ?? true,
      });
      return c.json({ project });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '章节规划失败';
      return c.json({ error: msg }, 500);
    }
  });

  app.post('/api/projects/:id/generate', async (c) => {
    const id = c.req.param('id');
    const project = getProjectById(id);
    if (!project) {
      return c.json({ error: '未找到对应的长视频章节本。' }, 404);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = generateChaptersSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: '请至少选择 1 个有效章节进行生成。', issues: parsed.error.issues },
        400
      );
    }

    const chapterIdSet = new Set(project.chapters.map((ch) => ch.id));
    const invalidIds = parsed.data.chapterIds.filter((cid) => !chapterIdSet.has(cid));
    if (invalidIds.length > 0) {
      return c.json({ error: `包含无效章节 ID：${invalidIds.join(', ')}` }, 400);
    }

    try {
      const effectiveEngine: TtsEngine =
        parsed.data.ttsEngine ?? (await loadConfig()).ttsEngine ?? 'mimo';
      const selectedChapters = project.chapters.filter((ch) =>
        parsed.data.chapterIds.includes(ch.id)
      );
      const needsMultiSpeaker =
        parsed.data.mode === 'dual' ||
        parsed.data.mode === 'multi' ||
        ((!parsed.data.mode || parsed.data.mode === 'auto') &&
          selectedChapters.some(
            (ch) => ch.suggestedMode === 'dual' || ch.suggestedMode === 'multi'
          ));
      if (effectiveEngine === 'local' && needsMultiSpeaker && !parsed.data.allowDuplicateVoices) {
        const customVoices = await listCustomVoices();
        const localCaps = await detectLocalTtsCapabilities({
          customVoiceCount: customVoices.length,
        });
        const localPresetIds = localCaps.presetVoices.map((v) => v.id);
        const speakers = ['主播', '搭档'];
        const localPool: Array<Pick<SpeakerBinding, 'source' | 'voiceId'>> = [
          ...customVoices.map((v) => ({ source: 'voice-library' as const, voiceId: v.id })),
          ...localPresetIds.map((id) => ({ source: 'local-preset' as const, voiceId: id })),
        ];
        const autoBindings: SpeakerBinding[] = speakers.map((speaker, idx) => {
          const picked = localPool[idx] ?? localPool[0];
          return picked
            ? { speaker, source: picked.source, voiceId: picked.voiceId }
            : { speaker, source: 'local-default', voiceId: 'default' };
        });
        assertSpeakerVoiceBindings({
          speakers,
          speakerBindings: autoBindings,
          ttsEngine: 'local',
          customVoices,
          localPresetIds,
          allowDuplicateVoices: false,
        });
      }

      const res = await batchQueue.addChapterTasks({
        project,
        chapterIds: parsed.data.chapterIds,
        mode: parsed.data.mode,
        targetChapterMinutes: parsed.data.targetChapterMinutes as ChapterTargetMinutes | undefined,
        model: parsed.data.model as GeminiRewriteModel | undefined,
        customNote: parsed.data.customNote,
        ttsEngine: parsed.data.ttsEngine,
        enableSearch: parsed.data.enableSearch,
        allowDuplicateVoices: parsed.data.allowDuplicateVoices,
        autoStart: parsed.data.autoStart ?? true,
      });
      return c.json({ queuedTasks: res.queuedTasks, project: res.project });
    } catch (err) {
      if (err instanceof VoiceCastingBlockedError) {
        return c.json({ error: err.message, code: err.code, castingCheck: err.validation }, 409);
      }
      const msg = err instanceof Error ? err.message : '加入章节生成队列失败';
      return c.json({ error: msg }, 400);
    }
  });

  app.delete('/api/projects/:id', (c) => {
    const id = c.req.param('id');
    const ok = deleteProject(id);
    if (!ok) {
      return c.json({ error: '未找到对应的长视频章节本。' }, 404);
    }
    return c.json({ ok: true, id });
  });
}
