import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { saveConfig } from './config.ts';
import { closeDb, getDb } from './db/database.ts';
import { parseConciseCliVersion, runDoctor } from './doctor.ts';
import { appendEpisodeRecord, deleteEpisodeRecord, listEpisodes } from './episodes.ts';
import { batchQueue, pickNextQueuedTask } from './queue.ts';
import type { QueueTask } from './types.ts';
import { buildLocalTtsSpeechPayload, detectLocalTtsCapabilities } from './voiceCapabilities.ts';
import { listCustomVoices } from './voices.ts';

let tempHome = '';
let tempOutput = '';
let tempClipsDir = '';
const originalHome = process.env.COMMUTECAST_HOME;

function makeToneWav(filePath: string, freq: number, durationSec: number): void {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${freq}:duration=${durationSec}`,
      '-ar',
      '24000',
      '-ac',
      '1',
      filePath,
    ],
    { stdio: 'ignore' }
  );
}

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-p2-home-'));
  tempOutput = path.join(tempHome, 'MusicOutput');
  tempClipsDir = path.join(tempHome, 'clips');
  await fs.mkdir(tempOutput, { recursive: true });
  await fs.mkdir(tempClipsDir, { recursive: true });
  process.env.COMMUTECAST_HOME = tempHome;
  await saveConfig({ outputDir: tempOutput, ttsEngine: 'gemini' });
});

after(async () => {
  closeDb(tempHome);
  batchQueue.resetLoadedCache();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;

  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('Phase 2: Voice Library & 3-level local fallback', () => {
  it('uploads, streams (with Range), persists, and deletes custom voices', async () => {
    const { app } = createApp();
    const clipPath = path.join(tempClipsDir, 'my-voice.wav');
    makeToneWav(clipPath, 330, 1.5);
    const bytes = await fs.readFile(clipPath);

    // 0 custom voices + offline local TTS -> level 3 single-default
    const caps0 = await detectLocalTtsCapabilities({
      baseUrl: 'http://127.0.0.1:19999',
      model: 'FishSpeech-1.5',
      customVoiceCount: 0,
    });
    assert.equal(caps0.fallbackLevel, 'single-default');

    // Known preset model -> level 1 presets (exact Qwen3-TTS CustomVoice speakers)
    const capsPreset = await detectLocalTtsCapabilities({
      baseUrl: 'http://127.0.0.1:19999',
      model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
      customVoiceCount: 0,
    });
    assert.equal(capsPreset.fallbackLevel, 'presets');
    const presetIds = capsPreset.presetVoices.map((v) => v.id);
    for (const expected of ['Vivian', 'Serena', 'Uncle_Fu', 'Dylan', 'Eric', 'Ryan']) {
      assert.ok(presetIds.includes(expected), `missing preset ${expected}`);
    }

    // Verify mlx-audio SpeechRequest payload rules:
    // 1. Cloning with ref_audio/ref_text MUST omit voice & instruct
    const clonePayload = buildLocalTtsSpeechPayload({
      model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit',
      input: '早上好，欢迎收听晨途播客。',
      voice: 'Vivian',
      style: '沉稳开场',
      referenceAudioBase64: 'UklGRg==',
      referenceMimeType: 'audio/wav',
      referenceText: '参考文本',
    });
    assert.equal(clonePayload.ref_audio, 'data:audio/wav;base64,UklGRg==');
    assert.equal(clonePayload.ref_text, '参考文本');
    assert.equal('voice' in clonePayload, false);
    assert.equal('instruct' in clonePayload, false);

    // 2. CustomVoice default voice maps to Serena + passes tuned instruct, sampling, & lang_code 'chinese'
    const customPayload = buildLocalTtsSpeechPayload({
      model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
      input: '早上好，今天我们聊聊 ViteConf。',
      voice: 'default',
      style: '轻松开场',
    });
    assert.equal(customPayload.voice, 'Serena');
    assert.match(String(customPayload.instruct), /轻松开场/);
    assert.equal(customPayload.lang_code, 'chinese');
    assert.equal(customPayload.temperature, 0.65);
    assert.equal(customPayload.repetition_penalty, 1.08);
    assert.equal('speed' in customPayload, false);

    // Starter pack without MiMo key or local VoiceDesign -> clear 400 error (no fake clips)
    const starterRes = await app.request('/api/voices/generate-starter-pack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(starterRes.status, 400);
    const starterJson = (await starterRes.json()) as { code?: string };
    assert.equal(starterJson.code, 'VOICE_DESIGN_UNAVAILABLE');

    // Upload 2 custom voices via POST /api/voices
    const uploadedIds: string[] = [];
    for (const name of ['我的声音', '搭档声线']) {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'audio/wav' }), `${name}.wav`);
      form.append('name', name);
      form.append('referenceText', '早上好，欢迎收听晨途播客。');
      form.append('persona', '清晰沉稳的通勤播客声线');
      form.append('source', 'upload');

      const uploadRes = await app.request('/api/voices', { method: 'POST', body: form });
      assert.equal(uploadRes.status, 201);
      const body = (await uploadRes.json()) as { voice: { id: string; name: string } };
      assert.equal(body.voice.name, name);
      uploadedIds.push(body.voice.id);
    }

    // With 2 custom voices + no local presets -> level 2 voice-library
    const caps2 = await detectLocalTtsCapabilities({
      baseUrl: 'http://127.0.0.1:19999',
      model: 'FishSpeech-1.5',
    });
    assert.equal(caps2.fallbackLevel, 'voice-library');
    assert.equal(caps2.customVoiceCount, 2);

    // Stream uploaded voice audio with Range header
    const audioRes = await app.request(`/api/voices/${uploadedIds[0]}/audio`, {
      headers: { Range: 'bytes=0-255' },
    });
    assert.equal(audioRes.status, 206);
    assert.equal((await audioRes.arrayBuffer()).byteLength, 256);

    // Delete both voices cleanly
    for (const id of uploadedIds) {
      const delRes = await app.request(`/api/voices/${id}`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
    }
    assert.equal((await listCustomVoices()).length, 0);
  });
});

describe('Phase 2: FFmpeg Stitcher & HTTP Range Episode Streaming', () => {
  it('stitches multi-speaker clips with pauses + loudnorm to MP3 and serves HTTP 206 Range', async () => {
    const segA = path.join(tempClipsDir, 'seg-a.wav');
    const segB = path.join(tempClipsDir, 'seg-b.wav');
    const segC = path.join(tempClipsDir, 'seg-c.wav');
    makeToneWav(segA, 440, 1.0);
    makeToneWav(segB, 550, 1.0);
    makeToneWav(segC, 660, 1.0);

    const outMp3 = path.join(tempOutput, 'stitched-test.mp3');
    const stitched = await stitchEpisodeAudio({
      segments: [
        { filePath: segA, speaker: '主播' },
        { filePath: segB, speaker: '搭档' },
        { filePath: segC, speaker: '搭档' },
      ],
      outputPath: outMp3,
      speakerChangePauseMs: 300,
      sameSpeakerPauseMs: 140,
      tempDir: tempClipsDir,
    });

    assert.equal(stitched.mimeType, 'audio/mpeg');
    assert.ok(stitched.byteSize > 2000, `expected >2KB MP3, got ${stitched.byteSize}`);
    // 1.0 + 0.30 + 1.0 + 0.14 + 1.0 = ~3.44s
    assert.ok(
      stitched.durationSec >= 3.2 && stitched.durationSec <= 3.9,
      `expected ~3.44s duration, got ${stitched.durationSec}`
    );

    await appendEpisodeRecord({
      id: 'ep-testrange01',
      title: '测试拼接播客',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceAuthor: 'ViteConf',
      createdAt: Date.now(),
      durationSec: stitched.durationSec,
      engineLabel: 'Test Stitcher',
      ttsEngine: 'gemini',
      speakers: ['主播', '搭档'],
      outline: ['要点 1'],
      segments: [{ id: 'seg-1', speaker: '主播', style: '沉稳', text: '测试' }],
      fileName: 'stitched-test.mp3',
      filePath: stitched.filePath,
      audioMimeType: stitched.mimeType,
      byteSize: stitched.byteSize,
      audioUrl: '/api/episodes/ep-testrange01/audio',
    });

    const { app } = createApp();
    const listRes = await app.request('/api/episodes');
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { episodes: Array<{ id: string }> };
    assert.ok(listJson.episodes.some((e) => e.id === 'ep-testrange01'));

    const rangeRes = await app.request('/api/episodes/ep-testrange01/audio', {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.ok(rangeRes.headers.get('content-range')?.startsWith('bytes 0-1023/'));
    const chunk = await rangeRes.arrayBuffer();
    assert.equal(chunk.byteLength, 1024);

    assert.equal(await deleteEpisodeRecord('ep-testrange01'), true);
    assert.equal((await listEpisodes()).length, 0);
  });
});

describe('Phase 2: Persistent Backend Batch Queue', () => {
  it('persists tasks to disk, prioritizes high > normal > low, and recovers running tasks on reload', async () => {
    const { app } = createApp();

    const addRes = await app.request('/api/queue/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: ['https://www.youtube.com/watch?v=PfyIEgLzNYI', 'https://youtu.be/dQw4w9WgXcQ'],
        priority: 'normal',
        autoStart: false,
      }),
    });
    assert.equal(addRes.status, 201);
    const added = (await addRes.json()) as { added: QueueTask[]; state: { tasks: QueueTask[] } };
    assert.equal(added.added.length, 2);

    const secondId = added.added[1].id;
    const patchRes = await app.request(`/api/queue/tasks/${secondId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'high' }),
    });
    assert.equal(patchRes.status, 200);
    const patchedState = (await patchRes.json()) as { tasks: QueueTask[] };
    const next = pickNextQueuedTask(patchedState.tasks);
    assert.equal(next?.id, secondId);

    // Verify queue_tasks was persisted in SQLite and recovers interrupted running tasks on reload
    const db = getDb();
    const savedRows = db
      .prepare('SELECT id, priority, status FROM queue_tasks ORDER BY sort_order ASC')
      .all() as unknown as Array<{ id: string; priority: string; status: string }>;
    assert.equal(savedRows.length, 2);
    assert.equal(savedRows.find((t) => t.id === secondId)?.priority, 'high');

    // Simulate interrupted running task persisted before restart
    db.prepare("UPDATE queue_tasks SET status = 'running' WHERE id = ?").run(savedRows[0].id);
    batchQueue.resetLoadedCache();
    const reloaded = await batchQueue.getState();
    assert.equal(reloaded.tasks.length, 2);
    assert.equal(reloaded.tasks[0].status, 'queued');

    // Cleanup
    for (const t of added.added) {
      await batchQueue.deleteTask(t.id);
    }
    const finalState = await batchQueue.getState();
    assert.equal(finalState.tasks.length, 0);
  });
});

describe('Phase 2 QA Polish: Actionable 503 Local Errors & Concise Doctor Versions', () => {
  it('returns HTTP 503 with actionable Chinese guidance when local TTS/ASR is unreachable', async () => {
    await saveConfig({
      ttsEngine: 'local',
      ttsLocalBaseUrl: 'http://127.0.0.1:19991',
      asrLocalBaseUrl: 'http://127.0.0.1:19992',
    });
    const { app } = createApp();

    // POST /api/local/tts -> 503
    const localTtsRes = await app.request('/api/local/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '测试语音合成' }),
    });
    assert.equal(localTtsRes.status, 503);
    const localTtsJson = (await localTtsRes.json()) as { error: string; code?: string };
    assert.equal(localTtsJson.code, 'LOCAL_SERVICE_UNAVAILABLE');
    assert.ok(localTtsJson.error.includes('http://127.0.0.1:19991'));
    assert.ok(localTtsJson.error.includes('mlx_audio.server'));
    assert.ok(!/fetch failed/i.test(localTtsJson.error));

    // POST /api/episodes/synthesize (local engine) -> 503
    const epSynthRes = await app.request('/api/episodes/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '离线测试',
        ttsEngine: 'local',
        segments: [{ speaker: '主播', text: '早上好，测试离线本地合成提示。' }],
        allowSingleDefaultFallback: true,
      }),
    });
    assert.equal(epSynthRes.status, 503);
    const epSynthJson = (await epSynthRes.json()) as { error: string; code?: string };
    assert.equal(epSynthJson.code, 'LOCAL_SERVICE_UNAVAILABLE');
    assert.ok(epSynthJson.error.includes('mlx_audio.server'));
    assert.ok(epSynthJson.error.includes('Gemini'));

    // POST /api/local/asr -> 503
    const asrForm = new FormData();
    asrForm.append('file', new Blob([new Uint8Array([0, 1, 2])], { type: 'audio/wav' }), 'a.wav');
    const localAsrRes = await app.request('/api/local/asr', {
      method: 'POST',
      body: asrForm,
    });
    assert.equal(localAsrRes.status, 503);
    const localAsrJson = (await localAsrRes.json()) as { error: string; code?: string };
    assert.equal(localAsrJson.code, 'LOCAL_SERVICE_UNAVAILABLE');
    assert.ok(localAsrJson.error.includes('http://127.0.0.1:19992'));
    assert.ok(localAsrJson.error.includes('mlx_audio.server'));
  });

  it('parses concise CLI versions without duplicating them in doctor detail', async () => {
    assert.equal(
      parseConciseCliVersion(
        'ffmpeg',
        'ffmpeg version 9.0.2 Copyright (c) 2000-2026 the FFmpeg developers'
      ),
      '9.0.2'
    );
    assert.equal(parseConciseCliVersion('python3', 'Python 3.12.9'), '3.12.9');
    assert.equal(parseConciseCliVersion('yt-dlp', '2025.03.31'), '2025.03.31');

    const report = await runDoctor();
    const ffmpeg = report.checks.find((c) => c.id === 'ffmpeg');
    if (ffmpeg?.status === 'ok' && ffmpeg.version) {
      assert.ok(
        !ffmpeg.version.includes('Copyright'),
        `unexpected verbose version: ${ffmpeg.version}`
      );
      assert.ok(!ffmpeg.detail.includes(ffmpeg.version), 'detail should not duplicate version');
    }
    const py = report.checks.find((c) => c.id === 'python3');
    if (py?.status === 'ok' && py.version) {
      assert.ok(!py.version.startsWith('Python '), `unexpected verbose version: ${py.version}`);
      assert.ok(!py.detail.includes(py.version), 'detail should not duplicate version');
    }
  });
});
