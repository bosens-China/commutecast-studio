import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { saveConfig } from './config.ts';
import { closeDb, getDb } from './db/database.ts';
import { applySchemaMigrations } from './db/schema.ts';
import { formatLocalCompareBranchLabel } from './dualTtsRunner.ts';
import { listEpisodes } from './episodes.ts';
import { batchQueue } from './queue.ts';
import { shouldUseSingleChapterWriter } from './queueRewriteHelper.ts';
import { runQueuedPodcastTask } from './queueRunner.ts';
import { loadQueueTasksFromDisk } from './queueStore.ts';
import { splitLocalTtsUtterances } from './synthesizeEngines.ts';
import { normalizeTextForTts } from './ttsHarness.ts';
import type { QueueTask } from './types.ts';
import { buildLocalTtsSpeechPayload, resolveLocalVoiceContext } from './voiceCapabilities.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;
const savedEnvs = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_FREE_API_KEY: process.env.GEMINI_FREE_API_KEY,
  GEMINI_PAID_API_KEY: process.env.GEMINI_PAID_API_KEY,
};

/** Builds a valid 16-bit mono PCM WAV buffer with an audible sine tone. */
function buildSyntheticWav(durationSec: number, freq = 440, sampleRate = 24000): Buffer {
  const totalSamples = Math.round(durationSec * sampleRate);
  const dataBytes = totalSamples * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);

  const pcm = Buffer.alloc(dataBytes);
  const amp = Math.round(0.3 * 32767);
  for (let i = 0; i < totalSamples; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp);
    pcm.writeInt16LE(val, i * 2);
  }
  return Buffer.concat([header, pcm]);
}

function makeDirectDualScript(solo = false): string {
  if (solo) {
    return [
      '---',
      'protocol: commutecast-v2',
      'title: 单人双引擎测试节目',
      '---',
      '## 章节 01｜核心架构',
      '> - 统一构建管线的演进思路',
      '〔主播〕（沉稳清晰）今天我们聊聊前端构建工具的底层架构升级与实测表现。',
    ].join('\n');
  }
  return [
    '---',
    'protocol: commutecast-v2',
    'title: ViteConf 架构对谈测试',
    '---',
    '## 章节 01｜Rolldown 与统一构建',
    '> - Rust 底层并行打包提速原理',
    '> - 插件生态的零迁移兼容方案',
    '〔主播〕（沉稳开场）今天我们聊聊前沿构建工具如何把打包速度直接提升十倍。',
    '〔搭档〕（好奇追问）听起来很强，那它和现有插件生态的兼容性到底怎么样？',
  ].join('\n');
}

function makeTextQueueTask(id: string, overrides?: Partial<QueueTask>): QueueTask {
  return {
    id,
    kind: 'text',
    url: '',
    videoId: '',
    title: '双引擎测试',
    rawInputText: makeDirectDualScript(false),
    skipRewrite: true,
    priority: 'normal',
    order: 1,
    presetId: 'multi-commute-refined',
    mode: 'dual',
    customNote: '',
    ttsEngine: 'gemini',
    dualTtsCompare: true,
    status: 'queued',
    stage: 'idle',
    stageMessage: '',
    progressPct: 0,
    attempts: 0,
    createdAt: Date.now(),
    ...overrides,
  };
}

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-dual-tts-'));
  process.env.COMMUTECAST_HOME = tempHome;
  process.env.GEMINI_FREE_API_KEY = 'test-dual-tts-gemini-key';
  delete process.env.GEMINI_PAID_API_KEY;
  delete process.env.GEMINI_API_KEY;
  batchQueue.resetLoadedCache();
  await saveConfig({
    outputDir: path.join(tempHome, 'output'),
    ttsEngine: 'gemini',
    ttsLocalBaseUrl: 'http://127.0.0.1:8001',
    ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
  });
});

after(async () => {
  globalThis.fetch = originalFetch;
  batchQueue.resetLoadedCache();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  for (const [k, v] of Object.entries(savedEnvs)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('Dual-TTS Queue Routes & SQLite Persistence', () => {
  it('accepts & persists dualTtsCompare across /tasks, /text-task, /audio-task and preserves legacy rows', async () => {
    const { app } = createApp();

    // 1. POST /api/queue/tasks (dualTtsCompare: true + default omitted)
    const ytDualRes = await app.request('/api/queue/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
        dualTtsCompare: true,
        autoStart: false,
      }),
    });
    assert.equal(ytDualRes.status, 201);
    const ytDualJson = (await ytDualRes.json()) as { added: QueueTask[] };
    assert.equal(ytDualJson.added.length, 1);
    assert.equal(ytDualJson.added[0].dualTtsCompare, true);

    const ytNormalRes = await app.request('/api/queue/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: ['https://www.youtube.com/watch?v=9bZkp7q19f0'],
        autoStart: false,
      }),
    });
    assert.equal(ytNormalRes.status, 201);
    const ytNormalJson = (await ytNormalRes.json()) as { added: QueueTask[] };
    assert.equal(ytNormalJson.added[0].dualTtsCompare, undefined);

    // 2. POST /api/queue/text-task
    const textRes = await app.request('/api/queue/text-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '文本双引擎任务',
        rawText: '这是一段用来测试双引擎对比的文稿内容。',
        dualTtsCompare: true,
        autoStart: false,
      }),
    });
    assert.equal(textRes.status, 201);
    const textJson = (await textRes.json()) as { task: QueueTask };
    assert.equal(textJson.task.dualTtsCompare, true);

    // 3. POST /api/queue/audio-task (FormData dualTtsCompare='true' and omitted)
    const wavBytes = new Uint8Array(buildSyntheticWav(0.3));
    const formDual = new FormData();
    formDual.append('file', new File([wavBytes], 'clip-dual.wav', { type: 'audio/wav' }));
    formDual.append('title', '音频双引擎任务');
    formDual.append('dualTtsCompare', 'true');
    formDual.append('autoStart', 'false');
    const audioDualRes = await app.request('/api/queue/audio-task', {
      method: 'POST',
      body: formDual,
    });
    assert.equal(audioDualRes.status, 201);
    const audioDualJson = (await audioDualRes.json()) as { task: QueueTask };
    assert.equal(audioDualJson.task.dualTtsCompare, true);

    const formNormal = new FormData();
    formNormal.append('file', new File([wavBytes], 'clip-plain.wav', { type: 'audio/wav' }));
    formNormal.append('title', '音频单引擎任务');
    formNormal.append('autoStart', 'false');
    const audioNormalRes = await app.request('/api/queue/audio-task', {
      method: 'POST',
      body: formNormal,
    });
    assert.equal(audioNormalRes.status, 201);
    const audioNormalJson = (await audioNormalRes.json()) as { task: QueueTask };
    assert.equal(audioNormalJson.task.dualTtsCompare, undefined);

    // 4. Verify SQLite persistence survives cache reset & reload
    batchQueue.resetLoadedCache();
    const stateRes = await app.request('/api/queue');
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as { tasks: QueueTask[] };
    const byId = new Map(state.tasks.map((t) => [t.id, t]));
    assert.equal(byId.get(ytDualJson.added[0].id)?.dualTtsCompare, true);
    assert.equal(byId.get(ytNormalJson.added[0].id)?.dualTtsCompare, undefined);
    assert.equal(byId.get(textJson.task.id)?.dualTtsCompare, true);
    assert.equal(byId.get(audioDualJson.task.id)?.dualTtsCompare, true);
    assert.equal(byId.get(audioNormalJson.task.id)?.dualTtsCompare, undefined);

    // Verify raw SQLite column values
    const db = getDb();
    const row = db
      .prepare('SELECT dual_tts_compare FROM queue_tasks WHERE id = ?')
      .get(textJson.task.id) as { dual_tts_compare: number };
    assert.equal(row.dual_tts_compare, 1);
  });

  it('migrates legacy v2 queue_tasks table cleanly by adding dual_tts_compare DEFAULT 0', () => {
    const legacyDb = new DatabaseSync(':memory:');
    try {
      legacyDb.exec(`
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL);
        INSERT INTO schema_migrations VALUES (1, 'v4_unified_sqlite', 1), (2, 'v5_chapter_recommended_minutes', 2);
        CREATE TABLE project_chapters (id TEXT PRIMARY KEY, recommended_minutes REAL, density_reason TEXT);
        CREATE TABLE queue_tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL);
        INSERT INTO queue_tasks (id, title) VALUES ('legacy-1', '旧任务');
      `);
      applySchemaMigrations(legacyDb);
      const row = legacyDb
        .prepare('SELECT id, dual_tts_compare, clone_source_speaker FROM queue_tasks WHERE id = ?')
        .get('legacy-1') as { id: string; dual_tts_compare: number; clone_source_speaker: number };
      assert.equal(row.dual_tts_compare, 0);
      assert.equal(row.clone_source_speaker, 0);
    } finally {
      legacyDb.close();
    }
  });
});

describe('Dual-TTS Parallel Synthesis & Partial Failure Handling', () => {
  it('synthesizes Cloud Gemini & Local Qwen3 1.7B in parallel into 2 sibling branches with shared groupId & distinct local presets', async () => {
    const geminiWav = buildSyntheticWav(11.0, 440);
    const localWav = buildSyntheticWav(5.5, 520);
    const localVoicesRequested: string[] = [];
    let geminiStart = 0;
    let geminiEnd = 0;
    let localStart = 0;
    let localEnd = 0;

    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        geminiStart = Date.now();
        await new Promise((r) => setTimeout(r, 60));
        geminiEnd = Date.now();
        return new Response(
          JSON.stringify({
            output_audio: { data: geminiWav.toString('base64'), mime_type: 'audio/wav' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/v1/audio/speech')) {
        if (!localStart) localStart = Date.now();
        const body = JSON.parse(String(init?.body || '{}')) as { voice?: string };
        if (body.voice) localVoicesRequested.push(body.voice);
        await new Promise((r) => setTimeout(r, 40));
        localEnd = Date.now();
        return new Response(new Uint8Array(localWav), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url.includes('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-both-ok');
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'completed');
      assert.equal(task.stage, 'done');
      assert.equal(task.progressPct, 100);
      assert.match(task.stageMessage, /已完成云端 \+ 本地双版本/);

      // Verify both engines overlapped in time (true parallelism)
      assert.ok(geminiStart > 0 && localStart > 0);
      assert.ok(
        Math.max(geminiStart, localStart) < Math.min(geminiEnd, localEnd) + 25,
        `expected overlapping parallel runs: gemini=[${geminiStart},${geminiEnd}] local=[${localStart},${localEnd}]`
      );

      const expectedGroupId = `grp-${task.id}`;
      const episodes = (await listEpisodes()).filter((e) => e.groupId === expectedGroupId);
      assert.equal(episodes.length, 2, 'should produce 2 sibling branches under shared groupId');

      const cloudEp = episodes.find((e) => e.ttsEngine === 'gemini');
      const localEp = episodes.find((e) => e.ttsEngine === 'local');
      assert.ok(cloudEp, 'missing Cloud Gemini episode');
      assert.ok(localEp, 'missing Local Qwen3 episode');
      assert.equal(cloudEp.branchLabel, '云端 Gemini');
      assert.equal(localEp.branchLabel, '本地 Qwen3 1.7B');
      assert.deepEqual(cloudEp.outline, localEp.outline);
      assert.equal(cloudEp.segments.length, localEp.segments.length);
      await fs.access(cloudEp.filePath);
      await fs.access(localEp.filePath);

      // Verify local multi-speaker picked 2 distinct presets (NOT 'default')
      const localVoiceIds = (localEp.speakerBindings ?? []).map((b) => b.voiceId);
      assert.equal(new Set(localVoiceIds).size, 2);
      assert.ok(!localVoiceIds.includes('default'));
      assert.equal(new Set(localVoicesRequested).size, 2);

      // Verify Gemini multi-speaker picked 2 distinct presets
      const cloudVoiceIds = (cloudEp.speakerBindings ?? []).map((b) => b.voiceId);
      assert.equal(new Set(cloudVoiceIds).size, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('saves Cloud Gemini episode and reports partial failure when Local TTS server fails', async () => {
    const geminiWav = buildSyntheticWav(11.0, 440);
    globalThis.fetch = (async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            output_audio: { data: geminiWav.toString('base64'), mime_type: 'audio/wav' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/v1/audio/speech')) {
        return new Response('local tts offline', { status: 503 });
      }
      return new Response('offline', { status: 503 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-local-fail');
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'completed');
      assert.equal(task.stage, 'done');
      assert.match(task.stageMessage, /已完成云端 Gemini/);
      assert.match(task.stageMessage, /本地 Qwen3 1\.7B合成失败/);

      const siblings = (await listEpisodes()).filter((e) => e.groupId === `grp-${task.id}`);
      assert.equal(siblings.length, 1);
      assert.equal(siblings[0].ttsEngine, 'gemini');
      assert.equal(siblings[0].branchLabel, '云端 Gemini');
      assert.equal(task.episodeId, siblings[0].id);
      await fs.access(siblings[0].filePath);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('saves Local Qwen3 episode and reports partial failure when Cloud Gemini fails', async () => {
    const localWav = buildSyntheticWav(5.5, 520);
    globalThis.fetch = (async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({ error: { code: 400, message: 'invalid request' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/audio/speech')) {
        return new Response(new Uint8Array(localWav), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url.includes('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-cloud-fail');
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'completed');
      assert.equal(task.stage, 'done');
      assert.match(task.stageMessage, /已完成本地 Qwen3 1\.7B/);
      assert.match(task.stageMessage, /云端 Gemini合成失败/);

      const siblings = (await listEpisodes()).filter((e) => e.groupId === `grp-${task.id}`);
      assert.equal(siblings.length, 1);
      assert.equal(siblings[0].ttsEngine, 'local');
      assert.equal(siblings[0].branchLabel, '本地 Qwen3 1.7B');
      assert.equal(task.episodeId, siblings[0].id);
      await fs.access(siblings[0].filePath);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('fails the task with both engine error reasons when both Cloud and Local fail', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({ error: { code: 400, message: 'cloud broken' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('local broken', { status: 500 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-both-fail');
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'failed');
      assert.match(task.errorMessage || '', /双引擎合成均失败/);
      assert.match(task.errorMessage || '', /云端 Gemini/);
      assert.match(task.errorMessage || '', /本地 Qwen3 1\.7B/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('handles single-speaker solo dual-TTS cleanly even when local model has no presets', async () => {
    await saveConfig({
      ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    });
    const wav = buildSyntheticWav(5.5, 480);
    globalThis.fetch = (async (input: unknown) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            output_audio: { data: wav.toString('base64'), mime_type: 'audio/wav' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/v1/audio/speech')) {
        return new Response(new Uint8Array(wav), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-solo-ok', {
        mode: 'solo',
        rawInputText: makeDirectDualScript(true),
      });
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'completed');
      const siblings = (await listEpisodes()).filter((e) => e.groupId === `grp-${task.id}`);
      assert.equal(siblings.length, 2);
      assert.ok(siblings.some((e) => e.branchLabel === '云端 Gemini'));
      assert.ok(siblings.some((e) => e.branchLabel === '本地 Qwen3 1.7B'));
    } finally {
      globalThis.fetch = originalFetch;
      await saveConfig({
        ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
      });
    }
  });

  it('enforces voiceCastingGuard on single-engine multi-speaker local tasks without bypassing', async () => {
    await saveConfig({
      ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
    });
    globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-single-local-guard', {
        ttsEngine: 'local',
        dualTtsCompare: undefined,
      });
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'failed');
      assert.match(task.errorMessage || '', /本地默认音色|不同声音/);
    } finally {
      globalThis.fetch = originalFetch;
      await saveConfig({
        ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
      });
    }
  });

  it('skips voice-library cloning and uses local-preset voices on CustomVoice models even when custom voices exist in DB', async () => {
    const db = getDb();
    const voiceId = 'voice-custom-skip-test';
    db.prepare(
      `INSERT OR REPLACE INTO voices
        (id, name, reference_text, persona, source, file_name, mime_type, byte_size, duration_sec, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      voiceId,
      '架构师主播',
      '参考干声台词',
      '沉稳技术主讲',
      'upload',
      `${voiceId}.wav`,
      'audio/wav',
      1024,
      3.0,
      Date.now()
    );

    const wav = buildSyntheticWav(5.5, 480);
    const localPayloads: Array<{ voice?: string; ref_audio?: string; ref_text?: string }> = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            output_audio: { data: wav.toString('base64'), mime_type: 'audio/wav' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/v1/audio/speech')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          voice?: string;
          ref_audio?: string;
          ref_text?: string;
        };
        localPayloads.push(body);
        if (body.ref_audio || body.ref_text) {
          return new Response(
            JSON.stringify({
              detail:
                "Qwen3-TTS 'custom_voice' models do not support reference voice cloning (ref_audio/ref_text).",
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(new Uint8Array(wav), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url.includes('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    try {
      const task = makeTextQueueTask('q-dual-customvoice-with-db-voice', {
        mode: 'solo',
        rawInputText: makeDirectDualScript(true),
      });
      await runQueuedPodcastTask({
        task,
        patchTask: async (_id, patch) => {
          Object.assign(task, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(task.status, 'completed');
      assert.match(task.stageMessage, /已完成云端 \+ 本地双版本/);
      assert.equal(localPayloads.length, 1);
      assert.equal(localPayloads[0].ref_audio, undefined);
      assert.equal(localPayloads[0].ref_text, undefined);
      assert.equal(localPayloads[0].voice, 'Serena');

      const siblings = (await listEpisodes()).filter((e) => e.groupId === `grp-${task.id}`);
      assert.equal(siblings.length, 2);
      const localEp = siblings.find((e) => e.ttsEngine === 'local');
      assert.ok(localEp);
      assert.equal(localEp.speakerBindings?.[0]?.source, 'local-preset');
      assert.equal(localEp.speakerBindings?.[0]?.voiceId, 'Serena');
    } finally {
      globalThis.fetch = originalFetch;
      db.prepare('DELETE FROM voices WHERE id = ?').run(voiceId);
    }
  });

  it('normalizes legacy mimo queue rows, derives dynamic local branch labels, guards IPA hints, and routes 20-60m talks to single-chapter writer', async () => {
    // Fix #5: legacy mimo tts_engine row normalizes to gemini on load
    const db = getDb();
    db.prepare(
      `INSERT OR REPLACE INTO queue_tasks
        (id, kind, url, video_id, title, priority, sort_order, preset_id, custom_note, tts_engine, status, stage, stage_message, progress_pct, attempts, created_at)
       VALUES (?, 'text', '', '', '旧版队列任务', 'normal', 999, 'default', '', 'mimo', 'queued', 'idle', '', 0, 0, ?)`
    ).run('q-legacy-mimo-row', Date.now());
    try {
      const { tasks } = await loadQueueTasksFromDisk('');
      const legacy = tasks.find((t) => t.id === 'q-legacy-mimo-row');
      assert.equal(legacy?.ttsEngine, 'gemini');
    } finally {
      db.prepare('DELETE FROM queue_tasks WHERE id = ?').run('q-legacy-mimo-row');
    }

    // Fix #12: dynamic local branch label derivation
    assert.equal(
      formatLocalCompareBranchLabel('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'),
      '本地 Qwen3 1.7B'
    );
    assert.equal(formatLocalCompareBranchLabel(''), '本地 TTS');

    // Fix #1: resolveLocalVoiceContext skips customVoices on CustomVoice, allows on Base
    const sampleCustom = [
      {
        id: 'v-1',
        name: '主播干声',
        referenceText: '你好',
        persona: '沉稳',
        source: 'upload' as const,
        fileName: 'v-1.wav',
        mimeType: 'audio/wav',
        byteSize: 100,
        createdAt: Date.now(),
      },
    ];
    globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
    try {
      const customVoiceCtx = await resolveLocalVoiceContext(
        {
          ttsLocalBaseUrl: 'http://127.0.0.1:8001',
          ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
        },
        sampleCustom
      );
      assert.equal(customVoiceCtx.allowVoiceCloning, false);
      assert.equal(customVoiceCtx.effectiveCustomVoices.length, 0);
      assert.ok(customVoiceCtx.localPresetIds.includes('Vivian'));

      const baseCtx = await resolveLocalVoiceContext(
        {
          ttsLocalBaseUrl: 'http://127.0.0.1:8001',
          ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
        },
        sampleCustom
      );
      assert.equal(baseCtx.allowVoiceCloning, true);
      assert.equal(baseCtx.effectiveCustomVoices.length, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Spoken-only pronunciationHints with IPA guardrail (applied ONLY to local TTS)
    const hints = [
      { term: 'Oxc', spoken: 'O-X-C' },
      { term: 'Vitest', spoken: 'V-Test' },
      { term: 'BadIpa', spoken: '/bæd ˈaɪpiːeɪ/' },
      { term: 'BracketIpa', spoken: '[brækɪt]' },
    ];
    const spokenLocal = normalizeTextForTts('我们用 Oxc、Vitest 以及 BadIpa 和 BracketIpa 测试。', {
      engine: 'local',
      pronunciationHints: hints,
    });
    assert.ok(spokenLocal.includes('O-X-C'));
    assert.ok(spokenLocal.includes('V-Test'));
    assert.ok(spokenLocal.includes('BadIpa'));
    assert.ok(spokenLocal.includes('BracketIpa'));
    assert.equal(spokenLocal.includes('/bæd'), false);

    const spokenCloud = normalizeTextForTts('我们用 Oxc 和 Vitest 测试。', {
      engine: 'gemini',
      pronunciationHints: hints,
    });
    assert.equal(spokenCloud, '我们用 Oxc 和 Vitest 测试。');

    // Case-sensitivity & single-pass non-chaining + C++20 + cross-domain Roman numerals
    const guarded = normalizeTextForTts(
      'WHO report says who is ready for SQLite and C++20 under Basel IV and Section IV.',
      {
        engine: 'local',
        pronunciationHints: [
          { term: 'WHO', spoken: 'W-H-O' },
          { term: 'SQLite', spoken: 'S-Q-Lite' },
          { term: 'Lite', spoken: 'Light' },
        ],
      }
    );
    assert.ok(guarded.includes('W-H-O report says who is ready'), `case mismatch: ${guarded}`);
    assert.ok(guarded.includes('S-Q-Lite'), `should not chain Lite->Light: ${guarded}`);
    assert.equal(guarded.includes('S-Q-Light'), false);
    assert.ok(guarded.includes('C plus plus 20'), `C++20 mismatch: ${guarded}`);
    assert.ok(guarded.includes('Basel IV'), `Basel IV should stay intact: ${guarded}`);
    assert.ok(guarded.includes('Section IV'), `Section IV should stay intact: ${guarded}`);
    assert.equal(guarded.includes('I V'), false);

    // Bounded max_tokens on Qwen3-TTS prevents 8192-token (~11 min) runaway when EOS is missed
    const qwenPayload = buildLocalTtsSpeechPayload({
      model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit',
      input: '大家好，欢迎回到耳畔播客，今天聊聊写代码时听什么音乐。',
      referenceAudioBase64: 'AAAA',
      referenceText: '你好',
    });
    assert.equal(typeof qwenPayload.max_tokens, 'number');
    assert.ok(
      (qwenPayload.max_tokens as number) >= 120 && (qwenPayload.max_tokens as number) <= 400,
      `unexpected max_tokens: ${qwenPayload.max_tokens}`
    );

    // Sentence chunker keeps long local ICL paragraphs under maxChars without losing text
    const longPara =
      '第一句话介绍背景，说明为什么大家写代码时容易分心。第二句话讲研究数据，对比了纯音乐和带歌词歌曲对工作记忆的影响！第三句话给出实用建议，把复杂调试和重复编码拆开处理。';
    const chunks = splitLocalTtsUtterances(longPara, 60);
    assert.ok(chunks.length >= 2);
    assert.equal(chunks.join(''), longPara);
    assert.ok(chunks.every((c) => c.length <= 60));

    // 20-60m YouTube & audio talks route to single-chapter writeChapterScript
    const sampleLines = [{ startSec: 0, text: 'hello' }];
    assert.equal(
      shouldUseSingleChapterWriter({
        kind: 'youtube',
        sourceDurationSec: 1491,
        sourceLines: sampleLines,
      }),
      true
    );
    assert.equal(
      shouldUseSingleChapterWriter({
        kind: 'audio',
        sourceDurationSec: 1800,
        sourceLines: sampleLines,
      }),
      true
    );
    assert.equal(
      shouldUseSingleChapterWriter({
        kind: 'youtube',
        sourceDurationSec: 600,
        sourceLines: sampleLines,
      }),
      false
    );
    assert.equal(
      shouldUseSingleChapterWriter({
        kind: 'youtube',
        sourceDurationSec: 7200,
        sourceLines: sampleLines,
      }),
      false
    );
    assert.equal(
      shouldUseSingleChapterWriter({
        kind: 'text',
        sourceDurationSec: 1800,
        sourceLines: sampleLines,
      }),
      false
    );
  });
});
