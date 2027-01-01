import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { parseYtDlpProgressLine } from './ytDlpAudio.ts';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { getPublicConfig } from './config.ts';
import { ModelValidationError, validateModelId } from './modelCatalog.ts';
import { resolveDefaultMirror } from './modelDownload.ts';
import { resolveSegmentPacing } from './pacing.ts';
import { StallWatchdog } from './stallWatchdog.ts';
import { buildLocalTtsSpeechPayload } from './voiceCapabilities.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-p0p1-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('P0+P1: Unsaved Draft API Key Testing', () => {
  it('tests an unsaved draft key without saving to config or leaking raw key', async () => {
    const draftSecret = 'AIzaSyDraftKeyNeverSaved9999';
    let seenHeaderKey = '';
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenHeaderKey = headers.get('x-goog-api-key') || '';
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const { app } = createApp();
      const res = await app.request('/api/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'gemini-free', apiKey: draftSecret }),
      });
      assert.equal(res.status, 200);
      const rawBody = await res.text();
      assert.ok(!rawBody.includes(draftSecret), 'draft key must never be echoed in response');

      const json = JSON.parse(rawBody) as {
        ok: boolean;
        testedDraft: boolean;
        message: string;
        latencyMs: number;
      };
      assert.equal(json.ok, true);
      assert.equal(json.testedDraft, true);
      assert.equal(seenHeaderKey, draftSecret);
      assert.ok(!/ms/i.test(json.message), 'message should not duplicate latencyMs');
      assert.equal(typeof json.latencyMs, 'number');

      // Verify /api/config reflects actual active runtime host & port overrides
      const { app: customPortApp } = createApp({ host: '0.0.0.0', port: 3100 });
      const cfgRes = await customPortApp.request('/api/config');
      assert.equal(cfgRes.status, 200);
      const cfgJson = (await cfgRes.json()) as { host: string; port: number };
      assert.equal(cfgJson.host, '0.0.0.0');
      assert.equal(cfgJson.port, 3100);

      // Verify config was NOT mutated on disk
      const pub = await getPublicConfig();
      assert.equal(pub.hasGeminiFreeKey, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('P0+P1: 30s Stall Watchdog & yt-dlp Progress Parser', () => {
  it('never triggers stall while bytes keep advancing, and fires onStall after quiet timeout', async () => {
    let stallCalls = 0;
    const watchdog = new StallWatchdog({
      stallTimeoutMs: 80,
      checkIntervalMs: 20,
      onStall: () => {
        stallCalls += 1;
      },
    });
    watchdog.start();

    // Advance bytes every 35ms for 140ms (> 80ms total) -> must NOT stall
    for (let i = 1; i <= 4; i++) {
      await new Promise((r) => setTimeout(r, 35));
      watchdog.reportProgress(i * 1024);
    }
    assert.equal(stallCalls, 0);
    assert.equal(watchdog.isStalled, false);

    // Stop advancing for > 110ms -> MUST fire onStall exactly once
    await new Promise((r) => setTimeout(r, 130));
    assert.equal(stallCalls, 1);
    assert.equal(watchdog.isStalled, true);
    watchdog.stop();
  });

  it('parses yt-dlp --newline --progress output accurately', () => {
    const parsed = parseYtDlpProgressLine(
      '[download]  42.5% of   120.00MiB at    3.50MiB/s ETA 00:19'
    );
    assert.ok(parsed);
    assert.equal(parsed.percent, 42.5);
    assert.equal(parsed.totalBytes, Math.round(120 * 1024 * 1024));
    assert.equal(parsed.speedBytesPerSec, Math.round(3.5 * 1024 * 1024));
    assert.equal(parseYtDlpProgressLine('[ExtractAudio] Destination: source.mp3'), null);
  });
});

describe('P0+P1: Model ID Strict Allowlist & Recommended Models / Runtime Routes', () => {
  it('validates HuggingFace model IDs strictly and rejects malicious inputs with 400', async () => {
    assert.equal(
      validateModelId('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'),
      'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
    );

    for (const bad of ['', 'no-slash', '../etc/passwd', 'org/repo; rm -rf /', 'org/repo && id']) {
      assert.throws(() => validateModelId(bad), ModelValidationError);
    }

    const { app } = createApp();
    const badRes = await app.request('/api/models/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'org/repo;whoami' }),
    });
    assert.equal(badRes.status, 400);

    const recRes = await app.request('/api/models/recommended');
    assert.equal(recRes.status, 200);
    const recJson = (await recRes.json()) as { models: Array<{ id: string }> };
    assert.ok(recJson.models.length >= 6);
    assert.ok(recJson.models.some((m) => m.id === 'Qwen/Qwen3-TTS-12Hz-1.7B-Base'));
    assert.ok(
      recJson.models.some((m) => m.id === 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit')
    );
    assert.ok(recJson.models.every((m) => !m.id.includes('0.6B')));

    // Mirror resolution defaults to modelscope for Qwen/China models and respects explicit choices
    assert.equal(resolveDefaultMirror('Qwen/Qwen3-TTS-12Hz-1.7B-Base'), 'modelscope');
    assert.equal(resolveDefaultMirror('Qwen/Qwen3-ASR-1.7B'), 'modelscope');
    assert.equal(
      resolveDefaultMirror('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'),
      'hf-mirror'
    );
    assert.equal(resolveDefaultMirror('Qwen/Qwen3-TTS-12Hz-1.7B-Base', 'official'), 'official');
    assert.equal(resolveDefaultMirror('Qwen/Qwen3-TTS-12Hz-1.7B-Base', 'modelscope'), 'modelscope');

    // Reject unknown download mirror with 400
    const badMirrorRes = await app.request('/api/models/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base', mirror: 'invalid-mirror' }),
    });
    assert.equal(badMirrorRes.status, 400);

    const rtRes = await app.request('/api/local/runtime/status');
    assert.equal(rtRes.status, 200);
    const rtJson = (await rtRes.json()) as {
      asr: { port: number };
      tts: { port: number };
      backend?: string;
      platform?: string;
      ttsInstalled?: boolean;
    };
    assert.equal(rtJson.asr.port, 8000);
    assert.equal(rtJson.tts.port, 8001);
    assert.ok(rtJson.backend === 'mlx-audio' || rtJson.backend === 'qwen-tts-local');
    assert.equal(typeof rtJson.ttsInstalled, 'boolean');
  });
});

describe('P0+P1: Pacing Tags, Local Speed Forwarding & Custom Stitcher Pauses', () => {
  it('resolves calm/brisk speeds and transition/speaker-change pauses accurately', () => {
    assert.deepEqual(resolveSegmentPacing('沉稳开场', true), {
      speed: 1.02,
      pauseAfterMs: 340,
      isTransition: false,
    });
    assert.deepEqual(resolveSegmentPacing('明快追问', false), {
      speed: 1.1,
      pauseAfterMs: 220,
      isTransition: false,
    });
    assert.deepEqual(resolveSegmentPacing('转折过渡', false), {
      speed: 1.06,
      pauseAfterMs: 680,
      isTransition: true,
    });
    assert.deepEqual(resolveSegmentPacing('温和收尾', true), {
      speed: 1.02,
      pauseAfterMs: 680,
      isTransition: true,
    });
    assert.deepEqual(resolveSegmentPacing('自然清晰', true), {
      speed: 1.06,
      pauseAfterMs: 340,
      isTransition: false,
    });

    // mlx-audio Qwen3-TTS omits speed (applied via ffmpeg atempo instead) while non-MLX forwards speed
    const mlxPayload = buildLocalTtsSpeechPayload({
      model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
      input: '大家好，欢迎收听耳畔播客。',
      voice: 'Dylan',
      style: '明快追问',
      speed: 0.98,
    });
    assert.equal('speed' in mlxPayload, false);
    assert.equal(mlxPayload.lang_code, 'chinese');

    const localServerPayload = buildLocalTtsSpeechPayload({
      model: 'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
      input: '大家好，欢迎收听耳畔播客。',
      voice: 'Dylan',
      style: '明快追问',
      speed: 0.98,
    });
    assert.equal(localServerPayload.speed, 0.98);
  });

  it('honors per-segment custom pauseAfterMs in stitchEpisodeAudio', async () => {
    const dir = path.join(tempHome, 'stitch-pacing');
    await fs.mkdir(dir, { recursive: true });
    const a = path.join(dir, 'a.wav');
    const b = path.join(dir, 'b.wav');
    for (const [f, freq] of [
      [a, 440],
      [b, 550],
    ] as const) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=${freq}:duration=1`,
          '-ar',
          '24000',
          '-ac',
          '1',
          f,
        ],
        { stdio: 'ignore' }
      );
    }

    const outMp3 = path.join(dir, 'paced.mp3');
    const res = await stitchEpisodeAudio({
      segments: [
        { filePath: a, speaker: '主播', pauseAfterMs: 800 },
        { filePath: b, speaker: '主播' },
      ],
      outputPath: outMp3,
      tempDir: dir,
    });
    // 1.0s + 0.8s custom pause + 1.0s = ~2.8s (well above 2.14s default same-speaker pause)
    assert.ok(
      res.durationSec >= 2.65,
      `expected >= 2.65s with 800ms custom pause, got ${res.durationSec}`
    );
  });
});
