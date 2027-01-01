import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { closeDb, getDb } from './db/database.ts';
import {
  deleteProject,
  getChapterById,
  getProjectById,
  getProjectByVideoId,
  getProtectedJobIds,
  listProjects,
  replaceProjectChapters,
  updateChapterState,
  updateProjectStatus,
  upsertSourceProject,
} from './db/projectsRepo.ts';
import {
  appendEpisodeRecord,
  deleteEpisodeRecord,
  getEpisodeById,
  listEpisodes,
} from './episodes.ts';
import { cleanupJobCache, loadJobData, writeJobArtifacts } from './jobStorage.ts';
import { loadQueueTasksFromDisk, persistQueueTasks } from './queueStore.ts';
import { loadRadarCache, loadRadarSources } from './radarStore.ts';
import type { EpisodeRecord, QueueTask, UsageRecord, VoiceProfile } from './types.ts';
import { calculateUsageCost, getUsageSummary, recordUsage, resetUsageLedger } from './usage.ts';
import { listCustomVoices } from './voices.ts';

const originalHome = process.env.COMMUTECAST_HOME;
const tempDirs: string[] = [];

async function makeTempHome(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

before(() => {
  closeDb();
});

after(async () => {
  closeDb();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('SQLite schema initialization & isolation', () => {
  it('creates all v4 tables with WAL + foreign_keys and isolates DBs by COMMUTECAST_HOME', async () => {
    const homeA = await makeTempHome('commutecast-db-a-');
    const homeB = await makeTempHome('commutecast-db-b-');

    process.env.COMMUTECAST_HOME = homeA;
    const dbA = getDb();

    const journalMode = dbA.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    const foreignKeys = dbA.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    assert.equal(journalMode.journal_mode.toLowerCase(), 'wal');
    assert.equal(foreignKeys.foreign_keys, 1);

    const tables = (
      dbA
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as unknown as Array<{ name: string }>
    ).map((r) => r.name);

    for (const required of [
      'schema_migrations',
      'source_projects',
      'project_chapters',
      'episodes',
      'voices',
      'queue_tasks',
      'radar_sources',
      'radar_items',
      'radar_meta',
      'usage_logs',
    ]) {
      assert.ok(tables.includes(required), `missing table: ${required}`);
    }

    upsertSourceProject({
      videoId: 'vidOnlyInA1',
      sourceUrl: 'https://www.youtube.com/watch?v=vidOnlyInA1',
      sourceJobId: 'job-a-1',
      title: 'Project A',
      durationSec: 7200,
      charCount: 50000,
    });
    assert.equal(listProjects().length, 1);

    // Switching COMMUTECAST_HOME yields an isolated empty DB
    process.env.COMMUTECAST_HOME = homeB;
    assert.equal(listProjects().length, 0);

    closeDb(homeA);
    closeDb(homeB);
  });
});

describe('Legacy JSON one-time lossless migration & backup', () => {
  it('imports all legacy JSON stores into SQLite, moves them to backup, and never touches config.json', async () => {
    const legacyHome = await makeTempHome('commutecast-legacy-');
    await fs.mkdir(path.join(legacyHome, 'voices'), { recursive: true });

    const configPayload = { host: '127.0.0.1', port: 3000, geminiApiKey: 'secret-untouched' };
    await fs.writeFile(
      path.join(legacyHome, 'config.json'),
      JSON.stringify(configPayload, null, 2),
      'utf8'
    );

    const legacyEpisodes: EpisodeRecord[] = [
      {
        id: 'ep-legacy01',
        title: '旧版单集',
        sourceUrl: 'https://www.youtube.com/watch?v=abc12345678',
        sourceAuthor: 'Legacy Author',
        createdAt: 1700000000000,
        durationSec: 120,
        engineLabel: 'Gemini',
        ttsEngine: 'gemini',
        speakers: ['主播'],
        outline: ['要点一'],
        segments: [{ id: 's1', speaker: '主播', style: '自然', text: '测试台词' }],
        fileName: 'legacy.mp3',
        filePath: path.join(legacyHome, 'legacy.mp3'),
        audioMimeType: 'audio/mpeg',
        byteSize: 4096,
        audioUrl: '/api/episodes/ep-legacy01/audio',
      },
    ];
    await fs.writeFile(
      path.join(legacyHome, 'episodes.json'),
      JSON.stringify(legacyEpisodes, null, 2),
      'utf8'
    );

    const legacyVoices: VoiceProfile[] = [
      {
        id: 'voice-leg01',
        name: '旧版音色',
        referenceText: '参考句',
        persona: '沉稳',
        source: 'upload',
        fileName: 'voice-leg01.wav',
        mimeType: 'audio/wav',
        byteSize: 2048,
        durationSec: 4.5,
        createdAt: 1700000001000,
      },
    ];
    await fs.writeFile(
      path.join(legacyHome, 'voices', 'voices.json'),
      JSON.stringify(legacyVoices, null, 2),
      'utf8'
    );

    const legacyQueue: QueueTask[] = [
      {
        id: 'q-legacy01',
        kind: 'youtube',
        url: 'https://www.youtube.com/watch?v=abc12345678',
        videoId: 'abc12345678',
        title: '旧队列任务',
        priority: 'high',
        order: 1,
        presetId: 'multi-commute-refined',
        customNote: '',
        status: 'queued',
        stage: 'idle',
        stageMessage: '排队中',
        progressPct: 0,
        attempts: 0,
        createdAt: 1700000002000,
      },
    ];
    await fs.writeFile(
      path.join(legacyHome, 'queue.json'),
      JSON.stringify(legacyQueue, null, 2),
      'utf8'
    );

    await fs.writeFile(
      path.join(legacyHome, 'radar.json'),
      JSON.stringify([
        {
          id: 'ch_legacy1',
          kind: 'channel',
          channelId: 'UClegacy1',
          name: 'Legacy Channel',
          group: 'ai-frontier',
          enabled: true,
          builtin: false,
          addedAt: 1700000003000,
        },
      ]),
      'utf8'
    );

    await fs.writeFile(
      path.join(legacyHome, 'radar-cache.json'),
      JSON.stringify({
        lastRefreshedAt: 1700000004000,
        items: [
          {
            videoId: 'vidLegacy01',
            url: 'https://www.youtube.com/watch?v=vidLegacy01',
            sourceId: 'ch_legacy1',
            sourceName: 'Legacy Channel',
            group: 'ai-frontier',
            title: 'Legacy Video',
            publishedAt: 1700000003500,
            thumbnailUrl: 'https://i.ytimg.com/vi/vidLegacy01/hqdefault.jpg',
            isShort: false,
            fetchedAt: 1700000004000,
          },
        ],
        errors: [],
        aiPicks: [{ videoId: 'vidLegacy01', title: 'Legacy Video', reason: '推荐' }],
        aiPicksAt: 1700000004100,
      }),
      'utf8'
    );

    const legacyUsage: UsageRecord[] = [
      {
        id: 'usg-leg01',
        timestamp: Date.now() - 1000,
        provider: 'gemini',
        keyTier: 'free',
        operation: 'rewrite',
        model: 'gemini-3.5-flash-lite',
        inputTokens: 10000,
        outputTokens: 2000,
        estimatedCostUsd: 0,
        estimatedCostCny: 0,
        savedCostCny: 0.058,
        status: 'ok',
      },
    ];
    await fs.writeFile(
      path.join(legacyHome, 'usage.json'),
      JSON.stringify(legacyUsage, null, 2),
      'utf8'
    );

    // Trigger DB init + one-time import
    process.env.COMMUTECAST_HOME = legacyHome;
    getDb();

    const episodes = await listEpisodes();
    assert.equal(episodes.length, 1);
    assert.equal(episodes[0].id, 'ep-legacy01');

    const voices = await listCustomVoices();
    assert.equal(voices.length, 1);
    assert.equal(voices[0].id, 'voice-leg01');

    const { tasks } = await loadQueueTasksFromDisk('');
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].id, 'q-legacy01');

    const radarSources = await loadRadarSources();
    assert.equal(radarSources.length, 1);
    assert.equal(radarSources[0].id, 'ch_legacy1');

    const radarCache = await loadRadarCache();
    assert.equal(radarCache.items.length, 1);
    assert.equal(radarCache.items[0].videoId, 'vidLegacy01');

    const usageSummary = await getUsageSummary('all');
    assert.equal(usageSummary.totalCalls, 1);

    // Verify all 6 JSON files moved to legacy-json-backup/ and config.json untouched
    const backupDir = path.join(legacyHome, 'legacy-json-backup');
    for (const file of [
      'episodes.json',
      'queue.json',
      'radar.json',
      'radar-cache.json',
      'usage.json',
      'voices.json',
    ]) {
      await fs.access(path.join(backupDir, file));
    }
    await assert.rejects(() => fs.access(path.join(legacyHome, 'episodes.json')));
    await assert.rejects(() => fs.access(path.join(legacyHome, 'voices', 'voices.json')));
    const untouchedConfig = JSON.parse(
      await fs.readFile(path.join(legacyHome, 'config.json'), 'utf8')
    ) as { geminiApiKey: string };
    assert.equal(untouchedConfig.geminiApiKey, 'secret-untouched');

    closeDb(legacyHome);
  });
});

describe('Source Projects, Chapters CRUD, Queue & Episode Linking', () => {
  it('supports project upsert/dedup by videoId, chapter lifecycle, replanning, and cascade delete', async () => {
    const home = await makeTempHome('commutecast-proj-');
    process.env.COMMUTECAST_HOME = home;

    const created = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'PfyIEgLzNYI',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceJobId: 'yt-viteconf-001',
      title: 'ViteConf 2026',
      originalTitle: 'ViteConf 2026 Full Stream',
      author: 'Vite',
      durationSec: 36900,
      charCount: 423000,
      language: 'en',
      status: 'planning',
      targetChapterMinutes: 20,
    });
    assert.equal(created.videoId, 'PfyIEgLzNYI');
    assert.equal(created.chapterCount, 0);

    // Upsert by same videoId reuses project ID
    const updated = upsertSourceProject({
      videoId: 'PfyIEgLzNYI',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceJobId: 'yt-viteconf-001',
      title: 'ViteConf 2026 全景精华',
      durationSec: 36900,
      charCount: 423000,
      status: 'ready',
    });
    assert.equal(updated.id, created.id);
    assert.equal(updated.title, 'ViteConf 2026 全景精华');
    assert.equal(getProjectByVideoId('PfyIEgLzNYI')?.id, created.id);

    const chapters = replaceProjectChapters(created.id, [
      {
        chapterIndex: 1,
        title: '开幕主题演讲：Vite 7 与 Rolldown',
        startSec: 0,
        endSec: 1800,
        timeRange: '00:00:00 - 00:30:00',
        summary: '尤雨溪分享 Vite 生态进展',
        outline: ['Rolldown 里程碑', 'Oxc 工具链'],
        suggestedMode: 'dual',
        estimatedMinutes: 20,
      },
      {
        chapterIndex: 2,
        title: 'Vitest 与全栈测试提速',
        startSec: 1800,
        endSec: 3600,
        timeRange: '00:30:00 - 01:00:00',
        summary: '浏览器模式与并发测试实践',
        outline: ['Browser Mode'],
        suggestedMode: 'solo',
        estimatedMinutes: 15,
      },
    ]);
    assert.equal(chapters.length, 2);
    assert.equal(getChapterById(chapters[0].id)?.title, '开幕主题演讲：Vite 7 与 Rolldown');

    // Transition chapter 1 queued -> completed and chapter 2 queued
    updateChapterState(chapters[0].id, { status: 'queued', queueTaskId: 'q-ch-1' });
    updateChapterState(chapters[1].id, { status: 'queued', queueTaskId: 'q-ch-2' });
    assert.equal(getProjectById(created.id)?.queuedChapterCount, 2);

    updateChapterState(chapters[0].id, {
      status: 'completed',
      episodeId: 'ep-ch-01',
      draftScriptJson: JSON.stringify({ title: 'draft' }),
    });
    const detail = getProjectById(created.id)!;
    assert.equal(detail.chapterCount, 2);
    assert.equal(detail.completedChapterCount, 1);
    assert.equal(detail.queuedChapterCount, 1);

    // Replan with preserveCompleted keeps completed chapter 1
    const replanned = replaceProjectChapters(
      created.id,
      [
        {
          chapterIndex: 1,
          title: '开幕主题演讲（重排）',
          startSec: 0,
          endSec: 1850,
          timeRange: '00:00:00 - 00:30:50',
          outline: ['Rolldown'],
        },
        {
          chapterIndex: 2,
          title: '测试与部署',
          startSec: 1850,
          endSec: 3600,
          timeRange: '00:30:50 - 01:00:00',
          outline: ['Vitest'],
        },
      ],
      { preserveCompleted: true }
    );
    assert.equal(replanned[0].status, 'completed');
    assert.equal(replanned[0].episodeId, 'ep-ch-01');
    assert.equal(replanned[1].status, 'pending');

    // Episode & Queue chapter payloads persist cleanly
    await appendEpisodeRecord({
      id: 'ep-ch-01',
      title: '第 1 章：Vite 7',
      projectId: created.id,
      chapterId: replanned[0].id,
      sourceUrl: created.sourceUrl,
      sourceAuthor: 'Vite',
      createdAt: Date.now(),
      durationSec: 900,
      engineLabel: 'Gemini',
      ttsEngine: 'gemini',
      speakers: ['主播', '搭档'],
      outline: ['Rolldown'],
      segments: [],
      fileName: 'ch1.mp3',
      filePath: path.join(home, 'ch1.mp3'),
      audioMimeType: 'audio/mpeg',
      byteSize: 1024,
      audioUrl: '/api/episodes/ep-ch-01/audio',
    });
    const fetchedEp = await getEpisodeById('ep-ch-01');
    assert.equal(fetchedEp?.projectId, created.id);
    assert.equal(fetchedEp?.chapterId, replanned[0].id);
    assert.equal(fetchedEp?.chapterIndex, 1);

    // Standalone episode omits chapterIndex while project-linked episode populates it in listEpisodes & getEpisodeById
    await appendEpisodeRecord({
      id: 'ep-standalone-01',
      title: '独立单集',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      sourceAuthor: 'Solo Author',
      createdAt: Date.now() + 1,
      durationSec: 300,
      engineLabel: 'Gemini',
      ttsEngine: 'gemini',
      speakers: ['主播'],
      outline: [],
      segments: [],
      fileName: 'solo.mp3',
      filePath: path.join(home, 'solo.mp3'),
      audioMimeType: 'audio/mpeg',
      byteSize: 512,
      audioUrl: '/api/episodes/ep-standalone-01/audio',
    });
    const standaloneEp = await getEpisodeById('ep-standalone-01');
    assert.equal(standaloneEp?.chapterIndex, undefined);
    assert.equal('chapterIndex' in standaloneEp!, false);

    const listedEps = await listEpisodes();
    const listedLinked = listedEps.find((e) => e.id === 'ep-ch-01');
    const listedStandalone = listedEps.find((e) => e.id === 'ep-standalone-01');
    assert.equal(listedLinked?.chapterIndex, 1);
    assert.equal(listedStandalone?.chapterIndex, undefined);
    assert.equal('chapterIndex' in listedStandalone!, false);

    // Deleting a chapter-linked episode resets project_chapters status -> pending and clears episode_id
    assert.equal(await deleteEpisodeRecord('ep-ch-01'), true);
    const resetChapter = getChapterById(replanned[0].id);
    assert.equal(resetChapter?.status, 'pending');
    assert.equal(resetChapter?.episodeId, undefined);
    assert.equal(resetChapter?.queueTaskId, undefined);
    assert.equal(getProjectById(created.id)?.completedChapterCount, 0);

    // Re-insert ep-ch-01 to verify cascade project delete preserves episodes
    await appendEpisodeRecord({
      id: 'ep-ch-01',
      title: '第 1 章：Vite 7',
      projectId: created.id,
      chapterId: replanned[0].id,
      sourceUrl: created.sourceUrl,
      sourceAuthor: 'Vite',
      createdAt: Date.now(),
      durationSec: 900,
      engineLabel: 'Gemini',
      ttsEngine: 'gemini',
      speakers: ['主播', '搭档'],
      outline: ['Rolldown'],
      segments: [],
      fileName: 'ch1.mp3',
      filePath: path.join(home, 'ch1.mp3'),
      audioMimeType: 'audio/mpeg',
      byteSize: 1024,
      audioUrl: '/api/episodes/ep-ch-01/audio',
    });

    // Interrupted running chapter task recovery syncs project_chapters status running -> queued
    updateChapterState(replanned[1].id, { status: 'running', queueTaskId: 'q-chapter-01' });
    await persistQueueTasks([
      {
        id: 'q-chapter-01',
        kind: 'chapter',
        projectId: created.id,
        url: created.sourceUrl,
        videoId: 'PfyIEgLzNYI',
        title: '第 2 章：测试与部署',
        priority: 'normal',
        order: 1,
        presetId: 'multi-commute-refined',
        customNote: '',
        status: 'running',
        stage: 'rewriting',
        stageMessage: '改写中',
        progressPct: 30,
        attempts: 1,
        createdAt: Date.now(),
        chapterPayload: {
          projectId: created.id,
          chapterId: replanned[1].id,
          chapterIndex: 2,
          chapterTitle: '测试与部署',
          startSec: 1850,
          endSec: 3600,
          model: 'gemini-4-helium',
          enableSearch: false,
        },
      },
    ]);
    const recoveredQueue = await loadQueueTasksFromDisk('');
    assert.equal(recoveredQueue.recovered, true);
    assert.equal(recoveredQueue.tasks[0]?.status, 'queued');
    assert.equal(getChapterById(replanned[1].id)?.status, 'queued');
    assert.equal(getChapterById(replanned[1].id)?.queueTaskId, 'q-chapter-01');

    await persistQueueTasks([
      {
        id: 'q-chapter-01',
        kind: 'chapter',
        projectId: created.id,
        url: created.sourceUrl,
        videoId: 'PfyIEgLzNYI',
        title: '第 2 章：测试与部署',
        priority: 'normal',
        order: 1,
        presetId: 'multi-commute-refined',
        customNote: '',
        status: 'queued',
        stage: 'idle',
        stageMessage: '等待生成章节',
        progressPct: 0,
        attempts: 0,
        createdAt: Date.now(),
        chapterPayload: {
          projectId: created.id,
          chapterId: replanned[1].id,
          chapterIndex: 2,
          chapterTitle: '测试与部署',
          startSec: 1850,
          endSec: 3600,
          model: 'gemini-4-helium',
          enableSearch: false,
        },
      },
    ]);
    const loadedQueue = await loadQueueTasksFromDisk('');
    assert.equal(loadedQueue.tasks[0]?.kind, 'chapter');
    assert.equal(loadedQueue.tasks[0]?.projectId, created.id);
    assert.equal(loadedQueue.tasks[0]?.chapterPayload?.chapterId, replanned[1].id);

    // Status update & cascade delete
    const failedProj = updateProjectStatus(created.id, 'failed', '规划超时');
    assert.equal(failedProj?.status, 'failed');
    assert.equal(failedProj?.errorMessage, '规划超时');

    assert.equal(deleteProject(created.id), true);
    assert.equal(getProjectById(created.id), null);
    assert.equal(getChapterById(replanned[0].id), null);
    // Episode remains intact after deleting project
    assert.ok(await getEpisodeById('ep-ch-01'));

    closeDb(home);
  });
});

describe('Protected jobIds in 7-day job cache cleanup', () => {
  it('never deletes job directories referenced by source_projects during cleanupJobCache', async () => {
    const home = await makeTempHome('commutecast-jobs-protect-');
    process.env.COMMUTECAST_HOME = home;

    const writeDummyJob = async (jobId: string) => {
      const dir = await writeJobArtifacts({
        jobId,
        manifest: {
          jobId,
          kind: 'youtube',
          status: 'completed',
          createdAt: Date.now() - 20 * 86400_000,
          updatedAt: Date.now() - 20 * 86400_000,
          meta: {
            url: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
            videoId: 'PfyIEgLzNYI',
            title: 'Long Video',
            author: 'Author',
          },
          windowMinutes: 45,
          charCount: 100,
          lineCount: 1,
          detectedSpeakers: 1,
          windowsCount: 1,
        },
        rawText: 'hello world',
        timestampedText: '[00:00:00] hello world',
        lines: [{ startSec: 0, text: 'hello world' }],
        windows: [],
      });
      const oldDate = new Date(Date.now() - 14 * 86400_000);
      await fs.utimes(dir, oldDate, oldDate);
    };

    await writeDummyJob('job-protected-01');
    await writeDummyJob('job-ephemeral-02');

    upsertSourceProject({
      videoId: 'PfyIEgLzNYI',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceJobId: 'job-protected-01',
      title: 'Protected Project',
      durationSec: 10000,
      charCount: 100,
    });

    const protectedIds = getProtectedJobIds();
    assert.equal(protectedIds.has('job-protected-01'), true);
    assert.equal(protectedIds.has('job-ephemeral-02'), false);

    // Both 7-day cleanup and 0-day full cleanup must preserve protected project jobs
    const cleaned7 = await cleanupJobCache(7);
    assert.equal(cleaned7.removedJobs, 1);
    assert.ok(await loadJobData('job-protected-01'));
    assert.equal(await loadJobData('job-ephemeral-02'), null);

    const cleaned0 = await cleanupJobCache(0);
    assert.equal(cleaned0.removedJobs, 0);
    assert.ok(await loadJobData('job-protected-01'));

    closeDb(home);
  });
});

describe('KV Cache cachedTokens usage billing & summary', () => {
  it('bills gemini-helium cached tokens at 5% (95% saved), legacy at 10%, and exposes cache totals in getUsageSummary', async () => {
    const home = await makeTempHome('commutecast-cache-usage-');
    process.env.COMMUTECAST_HOME = home;
    await resetUsageLedger();

    // gemini-helium: $1.5 / 1M input, 0.05x cache read multiplier. 1M input with 800k cached:
    // uncached 200k => $0.30, cached 800k * 0.05 => $0.06 => total $0.36 (¥2.61)
    // cache saved: 800k * 0.95 * $1.5 / 1M = $1.14 => ¥8.265
    const cost = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-helium',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cachedTokens: 800_000,
    });
    assert.equal(cost.estimatedCostUsd, 0.36);
    assert.equal(cost.estimatedCostCny, 2.61);
    assert.equal(cost.cacheSavedCostCny, 8.265);

    // Legacy 3.8-flash keeps 0.1x cache read multiplier & pre/post-2027 pricing
    const flash2026 = calculateUsageCost({
      provider: 'gemini',
      keyTier: 'paid',
      model: 'gemini-3.8-flash',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cachedTokens: 800_000,
      timestamp: Date.UTC(2026, 11, 28),
    });
    // uncached 200k * $0.75/M = $0.15, cached 800k * 0.1 * $0.75/M = $0.06 => $0.21
    assert.equal(flash2026.estimatedCostUsd, 0.21);

    await recordUsage({
      provider: 'gemini',
      keyTier: 'paid',
      operation: 'rewrite',
      model: 'gemini-helium',
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cachedTokens: 800_000,
      status: 'ok',
    });

    const summary = await getUsageSummary('month');
    assert.equal(summary.totalCachedTokens, 800_000);
    assert.equal(summary.cacheSavedCostCny, 8.265);
    assert.equal(summary.byModel[0]?.cachedTokens, 800_000);
    assert.equal(summary.recentRecords[0]?.cachedTokens, 800_000);

    closeDb(home);
  });
});
