import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { closeDb } from './db/database.ts';
import {
  getChapterById,
  replaceProjectChapters,
  updateChapterState,
  upsertSourceProject,
} from './db/projectsRepo.ts';
import {
  type PlanChaptersResult,
  type PlannerModelCaller,
  planVideoChapters,
} from './longVideo/chapterPlanner.ts';
import { syncChapterOnTaskCancel } from './longVideo/chapterQueue.ts';
import {
  type ChapterOutlineEntry,
  type ChapterWriterCaller,
  writeChapterScript,
} from './longVideo/chapterWriter.ts';
import { normalizeChapters } from './longVideo/plannerNormalize.ts';
import { generateSingleChapterSync } from './longVideo/projectService.ts';
import {
  buildTimestampedTranscript,
  formatTimeRange,
  sliceTranscriptByTimeRange,
  splitLinesIntoPlanChunks,
} from './longVideo/transcriptSlice.ts';
import { batchQueue } from './queue.ts';
import type { RewriteDraft } from './scriptValidator.ts';
import type { SourceProjectDetail, TranscriptLine } from './types.ts';
import { getUsageSummary } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-longvideo-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  closeDb(tempHome);
  batchQueue.resetLoadedCache();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  await fs.rm(tempHome, { recursive: true, force: true });
});

function makeLongConferenceLines(totalMinutes = 600, stepSec = 15): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const totalSec = totalMinutes * 60;
  for (let sec = 0; sec <= totalSec; sec += stepSec) {
    const hour = Math.floor(sec / 3600);
    const text =
      sec % 900 === 0
        ? `[music] Heat. Intermission music at hour ${hour} minute ${Math.floor((sec % 3600) / 60)}`
        : `Talk segment at hour ${hour} second ${sec}: Rolldown and Oxc improve Vite build speed dramatically across large monorepos.`;
    lines.push({ startSec: sec, text });
  }
  return lines;
}

function makeValidChapterDraft(index: number, title: string, timeRange: string): RewriteDraft {
  const body =
    '今天咱们结合 ViteConf 2026 现场分享，把这一段硬核技术架构彻底用大白话拆清楚。无论是前端构建工具还是 Rust 底层编译器，核心目标都是把等待反馈的时间从几秒压缩到眨眼之间。'.repeat(
      2
    );
  return {
    title: `ViteConf 2026 第${index}章：${title}`,
    mode: 'dual',
    modeReason: '技术演讲概念密集，采用双人对谈一问一答更适合通勤收听',
    cast: [
      { role: '主播', voiceId: '白桦', persona: '沉稳清晰，擅长搭结构' },
      { role: '搭档', voiceId: '冰糖', persona: '轻快好奇，擅长替听众追问' },
    ],
    chapters: [
      {
        id: `chapter-${index}`,
        index,
        title,
        timeRange,
        format: '双人晨间对谈',
        outline: ['Rolldown 统一构建链路', 'Oxc 极速语法解析与检查'],
        segments: [
          { id: 's1', speaker: '主播', style: '沉稳开场', text: body },
          { id: 's2', speaker: '搭档', style: '明快追问', text: body },
          { id: 's3', speaker: '主播', style: '干货拆解', text: body },
          { id: 's4', speaker: '搭档', style: '生活类比', text: body },
          { id: 's5', speaker: '主播', style: '深入案例', text: body },
          { id: 's6', speaker: '搭档', style: '听觉回顾', text: body },
        ],
      },
    ],
  };
}

describe('Lossless Timestamped Transcript Slicing & Chunking', () => {
  it('preserves 100% of spoken words without destructive regex cleaning (including [music] / Heat.)', () => {
    const lines: TranscriptLine[] = [
      { startSec: 0, text: '[music] Heat. Welcome to ViteConf 2026!' },
      { startSec: 5, text: 'Evan You takes the stage to introduce Vite+.' },
      { startSec: 20, text: 'Rolldown unifies dev and production bundling.' },
      { startSec: 45, text: 'Oxc brings Rust-speed linting and formatting.' },
    ];

    const anchored = buildTimestampedTranscript(lines, { anchorIntervalSec: 15 });
    for (const line of lines) {
      assert.ok(anchored.includes(line.text), `Transcript must losslessly preserve: ${line.text}`);
    }
    assert.ok(anchored.includes('[00:00:00]'));
    assert.ok(anchored.includes('[00:00:20]'));
    assert.ok(anchored.includes('[00:00:45]'));
  });

  it('slices exact [startSec - paddingSec, endSec + paddingSec] with fallback when sparse', () => {
    const lines: TranscriptLine[] = [
      { startSec: 0, text: 'Opening intro at zero.' },
      { startSec: 100, text: 'Before chapter at 100s.' },
      { startSec: 280, text: 'Padding lead-in at 280s.' },
      { startSec: 320, text: 'Core chapter content at 320s.' },
      { startSec: 615, text: 'Padding tail at 615s.' },
      { startSec: 900, text: 'Far later talk at 900s.' },
    ];

    const slice = sliceTranscriptByTimeRange(lines, 300, 600, 30);
    assert.ok(slice.timestampedText.includes('Padding lead-in at 280s.'));
    assert.ok(slice.timestampedText.includes('Core chapter content at 320s.'));
    assert.ok(slice.timestampedText.includes('Padding tail at 615s.'));
    assert.ok(!slice.timestampedText.includes('Opening intro at zero.'));
    assert.ok(!slice.timestampedText.includes('Far later talk at 900s.'));

    // Sparse gap fallback
    const sparse = sliceTranscriptByTimeRange(lines, 1500, 1600, 30);
    assert.ok(sparse.lines.length > 0, 'Empty range must fall back to nearest transcript lines');
  });

  it('splits 10h transcript into time-ordered overlapping chunks covering all 10 hours', () => {
    const lines = makeLongConferenceLines(600, 15);
    const chunks = splitLinesIntoPlanChunks(lines, 60_000, 60);

    assert.ok(chunks.length >= 4, `Expected >= 4 chunks for 10h video, got ${chunks.length}`);
    assert.equal(chunks[0].startSec, 0);
    assert.equal(chunks[chunks.length - 1].endSec, 600 * 60);

    for (let i = 1; i < chunks.length; i++) {
      assert.ok(
        chunks[i].startSec <= chunks[i - 1].endSec,
        'Adjacent plan chunks must overlap so boundary talks are not split blind'
      );
      assert.ok(
        chunks[i].endSec > chunks[i - 1].endSec,
        'Plan chunks must advance monotonically through the timeline'
      );
    }
  });
});

describe('Multi-Stage Map-Reduce Chapter Planner Agent', () => {
  it('runs Map-Reduce on ultra-long transcripts, deduplicates boundaries, and records real usage', async () => {
    const lines = makeLongConferenceLines(600, 30);
    const stagesSeen: string[] = [];

    const mockCaller: PlannerModelCaller = async ({ stage, chunkIndex }) => {
      stagesSeen.push(stage);
      if (stage === 'map') {
        const idx = chunkIndex ?? 0;
        const start = idx * 12_000;
        const mid = start + 6_000;
        const end = Math.min(36_000, start + 12_200); // intentional overlap with next chunk
        return {
          rawJson: JSON.stringify({
            chapters: [
              {
                title: `第 ${idx + 1} 阶段主题 A`,
                startSec: start,
                endSec: Math.min(36_000, mid),
                summary: `覆盖 ${formatTimeRange(start, mid)}`,
                outline: ['核心议题 A'],
                suggestedMode: 'dual',
                estimatedMinutes: 20,
              },
              {
                title: `跨段演讲 #${idx + 1}`,
                startSec: Math.min(35_900, mid),
                endSec: end,
                summary: `跨分段演讲 ${formatTimeRange(mid, end)}`,
                outline: ['边界演讲要点'],
                suggestedMode: 'solo',
                estimatedMinutes: 20,
              },
            ],
          }),
          keyTier: 'free',
          failoverFromFree: false,
          inputTokens: 15_000,
          outputTokens: 600,
          cachedTokens: 4_000,
        };
      }

      // Reduce stage returns overlapping boundary entries to test deterministic dedup + monotonic guard
      return {
        rawJson: JSON.stringify({
          chapters: [
            {
              title: '开场：Agent 时代的开发工具',
              startSec: 0,
              endSec: 7200,
              summary: '尤雨溪开场分享',
              outline: ['Vite+', '统一工具链'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '开场重复边界项',
              startSec: 600,
              endSec: 7000,
              summary: '高度重叠边界项应被合并去重',
              outline: ['重复边界要点'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '中场：Rolldown 与 Oxc 深度演进',
              startSec: 7180,
              endSec: 21600,
              summary: '中场深度技术剖析',
              outline: ['Rolldown 架构', 'Oxc 生态'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '收官：社区框架与全栈生态',
              startSec: 21600,
              endSec: 36000,
              summary: '尾声与全栈框架进展',
              outline: ['Nuxt / Remix / Astro'],
              suggestedMode: 'solo',
              estimatedMinutes: 20,
            },
          ],
        }),
        keyTier: 'free',
        failoverFromFree: false,
        inputTokens: 8_000,
        outputTokens: 900,
        cachedTokens: 2_500,
      };
    };

    const result: PlanChaptersResult = await planVideoChapters(
      {
        lines,
        videoTitle: 'ViteConf 2026 Live',
        durationSec: 36_000,
        targetChapterMinutes: 20,
        maxSinglePassChars: 40_000,
        maxCharsPerChunk: 35_000,
        recordUsageEnabled: true,
      },
      mockCaller
    );

    assert.equal(result.strategy, 'map-reduce');
    assert.ok(result.chunkCount >= 3);
    assert.equal(stagesSeen[stagesSeen.length - 1], 'reduce');
    assert.equal(result.chapters.length, 3, 'Highly overlapping duplicate chapter must be merged');

    // Verify full 0..36000 coverage and strict monotonicity
    assert.equal(result.chapters[0].startSec, 0);
    assert.equal(result.chapters[result.chapters.length - 1].endSec, 36_000);
    for (let i = 1; i < result.chapters.length; i++) {
      assert.ok(
        result.chapters[i].startSec >= result.chapters[i - 1].endSec,
        'Final chapters must be strictly monotonic and non-overlapping'
      );
      assert.ok(result.chapters[i].endSec > result.chapters[i].startSec);
    }

    // Verify real cachedTokens aggregated
    assert.ok(result.usage.cachedTokens >= 6_500);
    assert.ok(result.usage.inputTokens >= 30_000);
    const usageSummary = await getUsageSummary('all');
    assert.ok(usageSummary.totalCalls >= result.chunkCount + 1);
  });
});

describe('Chapter Writer Agent (Gemini Implicit KV Cache & Self-Healing)', () => {
  it('keeps static prefix byte-for-byte identical across chapters & repair turns, and captures real cachedTokens', async () => {
    const lines = makeLongConferenceLines(180, 15);
    const allChapters: ChapterOutlineEntry[] = [
      {
        index: 1,
        title: '开场：Vite+ 与 Agent 工具链',
        startSec: 0,
        endSec: 1800,
        timeRange: '00:00:00 - 00:30:00',
        summary: '开场主题演讲',
        outline: ['Vite 周下载量突破', '统一工具链'],
        suggestedMode: 'dual',
      },
      {
        index: 2,
        title: 'Rolldown 底层架构拆解',
        startSec: 1800,
        endSec: 3600,
        timeRange: '00:30:00 - 01:00:00',
        summary: 'Rust 构建器深度剖析',
        outline: ['兼容 Rollup 插件', '极速打包'],
        suggestedMode: 'dual',
      },
    ];

    const capturedSystem: string[] = [];
    const capturedInputs: string[] = [];
    let ch2Calls = 0;

    const ch1Caller: ChapterWriterCaller = async ({ systemInstruction, input }) => {
      capturedSystem.push(systemInstruction);
      capturedInputs.push(input);
      return {
        rawJson: JSON.stringify(
          makeValidChapterDraft(1, allChapters[0].title, allChapters[0].timeRange)
        ),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 18_500,
        outputTokens: 2_400,
        cachedTokens: 0,
      };
    };

    const ch2Caller: ChapterWriterCaller = async ({ systemInstruction, input }) => {
      ch2Calls += 1;
      capturedSystem.push(systemInstruction);
      capturedInputs.push(input);
      if (ch2Calls === 1) {
        const dirty = makeValidChapterDraft(2, allChapters[1].title, allChapters[1].timeRange);
        dirty.chapters[0].segments[0].text = '看屏幕左边，这是 **加粗** 演示。';
        return {
          rawJson: JSON.stringify(dirty),
          keyTier: 'paid',
          failoverFromFree: false,
          inputTokens: 19_200,
          outputTokens: 2_100,
          cachedTokens: 11_800,
        };
      }
      return {
        rawJson: JSON.stringify(
          makeValidChapterDraft(2, allChapters[1].title, allChapters[1].timeRange)
        ),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 21_500,
        outputTokens: 2_300,
        cachedTokens: 18_900,
      };
    };

    const res1 = await writeChapterScript(
      {
        lines,
        videoTitle: 'ViteConf 2026',
        videoDescription: 'Official ViteConf 2026 full conference stream.',
        allChapters,
        targetChapter: allChapters[0],
        targetChapterMinutes: 10,
        ttsEngine: 'mimo',
        recordUsageEnabled: true,
      },
      ch1Caller
    );

    const res2 = await writeChapterScript(
      {
        lines,
        videoTitle: 'ViteConf 2026',
        videoDescription: 'Official ViteConf 2026 full conference stream.',
        allChapters,
        targetChapter: allChapters[1],
        targetChapterMinutes: 10,
        ttsEngine: 'mimo',
        recordUsageEnabled: true,
      },
      ch2Caller
    );

    assert.equal(res1.qualityReport.passed, true);
    assert.equal(res2.qualityReport.passed, true);
    assert.equal(res2.qualityReport.attempts, 2);
    assert.equal(res2.usage.cachedTokens, 11_800 + 18_900);

    // 1. systemInstruction must be 100% byte-for-byte identical across Ch1, Ch2 Turn 1, and Ch2 Turn 2
    assert.equal(capturedSystem[0], capturedSystem[1]);
    assert.equal(capturedSystem[1], capturedSystem[2]);

    // 2. Static project prefix at the very top of `input` must be byte-for-byte identical across Ch1 & Ch2
    const marker = '## 当前目标章节任务（仅本段随章节变化）';
    const prefix1 = capturedInputs[0].slice(0, capturedInputs[0].indexOf(marker));
    const prefix2 = capturedInputs[1].slice(0, capturedInputs[1].indexOf(marker));
    assert.ok(prefix1.length > 200, 'Static prefix must be non-empty');
    assert.equal(prefix1, prefix2, 'Static project prefix must match byte-for-byte for KV Cache');

    // 3. On repair turn (Ch2 Turn 2), Turn 1's ENTIRE input must remain an exact prefix so slice hits KV Cache!
    assert.ok(
      capturedInputs[2].startsWith(capturedInputs[1]),
      'Repair turn must strictly append after Turn 1 input so prefix + chapter slice hit KV Cache'
    );

    // 4. Each chapter only receives its own time slice (Ch1 does NOT get hour 2, Ch2 does NOT get hour 0)
    assert.ok(capturedInputs[0].includes('hour 0 second 300:'));
    assert.ok(!capturedInputs[0].includes('hour 1 second 3600:'));
    assert.ok(capturedInputs[1].includes('hour 0 second 2100:'));
    assert.ok(!capturedInputs[1].includes('hour 0 second 300:'));

    // 5. Real cachedTokens are persisted to SQLite usage_logs and reflected in UsageSummary
    const summary = await getUsageSummary('all');
    assert.ok(
      summary.totalCachedTokens >= 30_700,
      `Expected cachedTokens >= 30700, got ${summary.totalCachedTokens}`
    );
    assert.ok(summary.cacheSavedCostCny > 0, 'Expected non-zero KV Cache savings in CNY');
  });
});

describe('Projects HTTP API & Chapter Queue Integration', () => {
  it('lists, fetches, queues selected chapters (deduped), and deletes a project via /api/projects', async () => {
    const { app } = createApp();
    batchQueue.resetLoadedCache();
    await batchQueue.pause();

    const created = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'PfyIEgLzNYI',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceJobId: 'yt-PfyIEgLzNYI-test01',
      title: 'ViteConf 2026 全场实录',
      author: 'ViteConf',
      durationSec: 36900,
      charCount: 423000,
      status: 'ready',
      targetChapterMinutes: 20,
    });
    const chapters = replaceProjectChapters(created.id, [
      {
        chapterIndex: 1,
        title: '尤雨溪：Agent 时代的开发工具',
        startSec: 0,
        endSec: 2500,
        timeRange: '00:00:00 - 00:41:40',
        summary: '开场分享',
        outline: ['Vite+ 统一工具链'],
        suggestedMode: 'dual',
      },
      {
        chapterIndex: 2,
        title: 'Rolldown 与 Oxc 深度演进',
        startSec: 2500,
        endSec: 5400,
        timeRange: '00:41:40 - 01:30:00',
        summary: '底层工具链升级',
        outline: ['Rust 打包性能对比'],
        suggestedMode: 'dual',
      },
    ]);

    const listRes = await app.request('/api/projects');
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      projects: Array<{ id: string; chapterCount: number }>;
    };
    assert.ok(listJson.projects.some((p) => p.id === created.id && p.chapterCount === 2));

    const detailRes = await app.request(`/api/projects/${created.id}`);
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as { project: SourceProjectDetail };
    assert.equal(detailJson.project.chapters.length, 2);

    // Enqueue chapter 1 via batchQueue.addChapterTasks with autoStart: false (no live network)
    const enqueue1 = await batchQueue.addChapterTasks({
      project: detailJson.project,
      chapterIds: [chapters[0].id],
      mode: 'dual',
      targetChapterMinutes: 20,
      autoStart: false,
    });
    assert.equal(enqueue1.queuedTasks.length, 1);
    assert.equal(enqueue1.queuedTasks[0].kind, 'chapter');
    assert.equal(enqueue1.queuedTasks[0].chapterPayload?.chapterId, chapters[0].id);
    assert.equal(enqueue1.project.chapters[0].status, 'queued');
    assert.equal(enqueue1.project.queuedChapterCount, 1);

    // Re-enqueuing same active chapter deduplicates cleanly
    const enqueueDup = await batchQueue.addChapterTasks({
      project: enqueue1.project,
      chapterIds: [chapters[0].id],
      autoStart: false,
    });
    assert.equal(enqueueDup.queuedTasks[0].id, enqueue1.queuedTasks[0].id);

    // Invalid chapter ID returns 400
    const badGen = await app.request(`/api/projects/${created.id}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterIds: ['nonexistent-ch'] }),
    });
    assert.equal(badGen.status, 400);

    // Delete project
    const delRes = await app.request(`/api/projects/${created.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const notFound = await app.request(`/api/projects/${created.id}`);
    assert.equal(notFound.status, 404);
  });

  it('honors minSec lower bound in Map-Reduce chapter normalizer and drops stale pre-chunk entries', () => {
    const normalized = normalizeChapters(
      [
        {
          title: '错误相对时间（应被过滤）',
          startSec: 0,
          endSec: 1200,
          summary: '早于当前分段',
          outline: ['误报'],
          suggestedMode: 'solo',
        },
        {
          title: '跨边界衔接章节（应钳制到 minSec - 60）',
          startSec: 6900,
          endSec: 8400,
          summary: '起始略早于分段边界',
          outline: ['边界衔接'],
          suggestedMode: 'dual',
        },
        {
          title: '正常分段内章节',
          startSec: 8400,
          endSec: 10200,
          summary: '分段内核心主题',
          outline: ['核心内容'],
          suggestedMode: 'dual',
        },
      ],
      7200,
      10800,
      20
    );

    assert.equal(normalized.length, 2, 'Entries ending before minSec - 60 must be dropped');
    assert.equal(normalized[0].startSec, 7140, 'startSec must be clamped to minSec - 60');
    assert.equal(normalized[0].endSec, 8400);
    assert.equal(normalized[1].startSec, 8400);
    assert.equal(normalized[1].endSec, 10200);
  });

  it('syncs project_chapters status on queue delete, cancel, retry, and missing-job failure', async () => {
    batchQueue.resetLoadedCache();
    await batchQueue.pause();

    const proj = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'SyncTest001',
      sourceUrl: 'https://www.youtube.com/watch?v=SyncTest001',
      sourceJobId: 'yt-SyncTest001-missing',
      title: '状态同步测试长视频',
      author: 'Tester',
      durationSec: 12000,
      charCount: 150000,
      status: 'ready',
      targetChapterMinutes: 20,
    });
    const [ch1, ch2] = replaceProjectChapters(proj.id, [
      {
        chapterIndex: 1,
        title: '第一章（无已有单集）',
        startSec: 0,
        endSec: 1800,
        timeRange: '00:00:00 - 00:30:00',
        summary: '第一章',
        outline: ['要点 1'],
        suggestedMode: 'dual',
      },
      {
        chapterIndex: 2,
        title: '第二章（已有单集重跑）',
        startSec: 1800,
        endSec: 3600,
        timeRange: '00:30:00 - 01:00:00',
        summary: '第二章',
        outline: ['要点 2'],
        suggestedMode: 'solo',
      },
    ]);

    // 1. Delete queued chapter task without episodeId -> resets chapter to pending & clears queueTaskId
    const q1 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [ch1, ch2] },
      chapterIds: [ch1.id],
      autoStart: false,
    });
    assert.equal(getChapterById(ch1.id)?.status, 'queued');
    await batchQueue.deleteTask(q1.queuedTasks[0].id);
    const ch1AfterDel = getChapterById(ch1.id);
    assert.equal(ch1AfterDel?.status, 'pending');
    assert.equal(ch1AfterDel?.queueTaskId, undefined);

    // 2. Delete queued chapter task that already had an episodeId -> restores completed & clears queueTaskId
    updateChapterState(ch2.id, { status: 'completed', episodeId: 'ep-existing-01' });
    const q2 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [ch1, getChapterById(ch2.id)!] },
      chapterIds: [ch2.id],
      autoStart: false,
    });
    assert.equal(getChapterById(ch2.id)?.status, 'queued');
    await batchQueue.deleteTask(q2.queuedTasks[0].id);
    const ch2AfterDel = getChapterById(ch2.id);
    assert.equal(ch2AfterDel?.status, 'completed');
    assert.equal(ch2AfterDel?.episodeId, 'ep-existing-01');
    assert.equal(ch2AfterDel?.queueTaskId, undefined);

    // 3. Cancel & retry sync
    const q3 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [getChapterById(ch1.id)!, getChapterById(ch2.id)!] },
      chapterIds: [ch1.id],
      autoStart: false,
    });
    const task3 = q3.queuedTasks[0];
    syncChapterOnTaskCancel(task3);
    const ch1Cancelled = getChapterById(ch1.id);
    assert.equal(ch1Cancelled?.status, 'failed');
    assert.equal(ch1Cancelled?.errorMessage, '任务已手动取消');
    assert.equal(ch1Cancelled?.queueTaskId, undefined);

    await batchQueue.retryTask(task3.id);
    const ch1Retried = getChapterById(ch1.id);
    assert.equal(ch1Retried?.status, 'queued');
    assert.equal(ch1Retried?.queueTaskId, task3.id);

    // 4. generateSingleChapterSync with missing sourceJobId marks chapter failed (never stranded in queued/running)
    await assert.rejects(
      () => generateSingleChapterSync({ projectId: proj.id, chapterId: ch1.id }),
      /原始字幕文件不存在/
    );
    const ch1Failed = getChapterById(ch1.id);
    assert.equal(ch1Failed?.status, 'failed');
    assert.equal(ch1Failed?.queueTaskId, undefined);
    assert.ok(ch1Failed?.errorMessage?.includes('原始字幕文件不存在'));

    await batchQueue.deleteTask(task3.id);
  });
});
