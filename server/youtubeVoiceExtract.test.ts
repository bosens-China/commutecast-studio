import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { probeAudioDuration } from './audioMedia.ts';
import { loadConfig, saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { buildBindingsForSpeakers } from './directScriptParser.ts';
import type { VoiceProfile } from './types.ts';
import {
  resolveLocalCloneModel,
  resolveLocalPresetModel,
  resolveLocalVoiceContext,
} from './voiceCapabilities.ts';
import { deleteVoiceProfile, saveGeneratedVoiceClip } from './voices.ts';
import {
  clampYouTubeVoiceRange,
  isolateVocalsWithFallback,
  polishVoiceClipToWav,
} from './youtubeVoiceExtract.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;

function makeVoice(id: string, name: string): VoiceProfile {
  return {
    id,
    name,
    referenceText: '你好，这是一段参考干声。',
    persona: '沉稳自然',
    source: 'upload',
    fileName: `${id}.wav`,
    mimeType: 'audio/wav',
    byteSize: 4096,
    createdAt: Date.now(),
  };
}

function makeTestToneWav(targetPath: string, durationSec = 3.0): void {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSec}`,
      '-ar',
      '24000',
      '-ac',
      '1',
      targetPath,
    ],
    { stdio: 'ignore' }
  );
}

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-ytvoice-test-'));
  process.env.COMMUTECAST_HOME = tempHome;
  await saveConfig({ outputDir: path.join(tempHome, 'output') });
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('YouTube Vocal Extraction Helpers & Route Validation', () => {
  it('clamps startSec/durationSec and formats yt-dlp --download-sections ranges accurately', () => {
    const def = clampYouTubeVoiceRange();
    assert.equal(def.startSec, 60);
    assert.equal(def.durationSec, 8);
    assert.equal(def.sectionArg, '*00:01:00-00:01:09');
    assert.equal(def.extractedRange, '00:01:00 - 00:01:09');

    const low = clampYouTubeVoiceRange(-50, 1);
    assert.equal(low.startSec, 0);
    assert.equal(low.durationSec, 4);
    assert.equal(low.sectionArg, '*00:00:00-00:00:05');

    const high = clampYouTubeVoiceRange(99_999, 45);
    assert.equal(high.startSec, 36_000);
    assert.equal(high.durationSec, 15);
    assert.equal(high.sectionArg, '*10:00:00-10:00:16');
  });

  it('falls back cleanly to ffmpeg-filter when demucs is unavailable and polishes WAV to 24kHz mono', async () => {
    const workDir = path.join(tempHome, 'iso-fallback');
    await fs.mkdir(workDir, { recursive: true });
    const rawWav = path.join(workDir, 'raw.wav');
    makeTestToneWav(rawWav, 3.0);

    const isolated = await isolateVocalsWithFallback({
      inputPath: rawWav,
      outDir: workDir,
      isolateVocals: true,
      demucsBin: null,
    });
    assert.equal(isolated.vocalsIsolated, false);
    assert.equal(isolated.isolationMethod, 'ffmpeg-filter');
    const isoStat = await fs.stat(isolated.wavPath);
    assert.ok(isoStat.size > 16_384);

    const polished = path.join(workDir, 'polished.wav');
    await polishVoiceClipToWav(isolated.wavPath, polished, 8);
    const polStat = await fs.stat(polished);
    assert.ok(polStat.size > 16_384);
    const dur = await probeAudioDuration(polished);
    assert.ok(dur >= 2.0 && dur <= 4.0);
  });

  it('validates POST /api/voices/extract-youtube URLs & bounds, and exposes demucsAvailable on GET /api/voices', async () => {
    const { app } = createApp();

    for (const badBody of [
      { url: '' },
      { url: 'https://example.com/video.mp4' },
      { url: 'file:///etc/passwd' },
      { url: 'https://www.youtube.com/watch?v=FpC35eggY6Y', durationSec: 30 },
      { url: 'https://www.youtube.com/watch?v=FpC35eggY6Y', durationSec: 2 },
    ]) {
      const res = await app.request('/api/voices/extract-youtube', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badBody),
      });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(badBody)}`);
    }

    globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
    try {
      const voicesRes = await app.request('/api/voices');
      assert.equal(voicesRes.status, 200);
      const voicesJson = (await voicesRes.json()) as {
        localCapabilities: { demucsAvailable?: boolean };
      };
      assert.equal(typeof voicesJson.localCapabilities.demucsAvailable, 'boolean');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Fixed Channel Host Voice (defaultHostVoiceId) & CustomVoice Guard', () => {
  it('persists and clears defaultHostVoiceId via PATCH /api/config', async () => {
    const { app } = createApp();

    const setRes = await app.request('/api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultHostVoiceId: 'voice-evan-host' }),
    });
    assert.equal(setRes.status, 200);
    const setJson = (await setRes.json()) as { defaultHostVoiceId?: string };
    assert.equal(setJson.defaultHostVoiceId, 'voice-evan-host');

    const clearRes = await app.request('/api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultHostVoiceId: '' }),
    });
    assert.equal(clearRes.status, 200);
    const clearJson = (await clearRes.json()) as { defaultHostVoiceId?: string };
    assert.equal(clearJson.defaultHostVoiceId, undefined);
  });

  it('pins speaker 0 to defaultHostVoiceId on Base models while safely ignoring voice-library IDs on CustomVoice models', async () => {
    const customVoices = [makeVoice('voice-alpha', '主播甲'), makeVoice('voice-beta', '主播乙')];

    // 1. Local Base model: supports cloning -> speaker 0 gets pinned voice-beta, speaker 1 gets distinct voice-alpha
    globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
    try {
      const baseCtx = await resolveLocalVoiceContext(
        {
          ttsLocalBaseUrl: 'http://127.0.0.1:8001',
          ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit',
        },
        customVoices
      );
      const baseBindings = buildBindingsForSpeakers(
        ['主播', '搭档'],
        'local',
        baseCtx.effectiveCustomVoices,
        [],
        baseCtx.localPresetIds,
        'voice-beta'
      );
      assert.equal(baseBindings[0].source, 'voice-library');
      assert.equal(baseBindings[0].voiceId, 'voice-beta');
      assert.equal(baseBindings[1].source, 'voice-library');
      assert.equal(baseBindings[1].voiceId, 'voice-alpha');

      // 2. Local CustomVoice model: cloning unsupported -> voice-beta safely ignored, falls back to local-preset Vivian/Serena
      const cvCtx = await resolveLocalVoiceContext(
        {
          ttsLocalBaseUrl: 'http://127.0.0.1:8001',
          ttsLocalModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit',
        },
        customVoices
      );
      const cvBindings = buildBindingsForSpeakers(
        ['主播', '搭档'],
        'local',
        cvCtx.effectiveCustomVoices,
        [],
        cvCtx.localPresetIds,
        'voice-beta'
      );
      assert.equal(cvBindings[0].source, 'local-preset');
      assert.equal(cvBindings[0].voiceId, 'Serena');
      assert.equal(cvBindings[1].source, 'local-preset');
      assert.equal(cvBindings[1].voiceId, 'Ryan');

      // 3. Pinning a valid local preset on CustomVoice works cleanly
      const cvPinnedPreset = buildBindingsForSpeakers(
        ['主播', '搭档'],
        'local',
        cvCtx.effectiveCustomVoices,
        [],
        cvCtx.localPresetIds,
        'Uncle_Fu'
      );
      assert.equal(cvPinnedPreset[0].voiceId, 'Uncle_Fu');
      assert.equal(cvPinnedPreset[1].voiceId, 'Serena');

      // 3b. Dual-model host pinning: when all customVoices are provided as pinnedHostCustomVoices,
      // speaker 0 honors the explicitly pinned voice-library clip (auto-routed to Base) while
      // speaker 1 stays on fast CustomVoice preset
      const cvDualModelHost = buildBindingsForSpeakers(
        ['主播', '搭档'],
        'local',
        cvCtx.effectiveCustomVoices,
        [],
        cvCtx.localPresetIds,
        'voice-library:voice-beta',
        customVoices
      );
      assert.equal(cvDualModelHost[0].source, 'voice-library');
      assert.equal(cvDualModelHost[0].voiceId, 'voice-beta');
      assert.equal(cvDualModelHost[1].source, 'local-preset');
      assert.equal(cvDualModelHost[1].voiceId, 'Serena');
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 4. Gemini ignores local voice IDs safely and honors Gemini preset IDs
    const gemIgnored = buildBindingsForSpeakers(
      ['主播', '搭档'],
      'gemini',
      customVoices,
      [],
      [],
      'voice-beta'
    );
    assert.equal(gemIgnored[0].source, 'gemini-preset');
    assert.equal(gemIgnored[0].voiceId, 'Kore');

    const gemPinned = buildBindingsForSpeakers(
      ['主播', '搭档'],
      'gemini',
      customVoices,
      [],
      [],
      'Charon'
    );
    assert.equal(gemPinned[0].voiceId, 'Charon');
    assert.equal(gemPinned[1].voiceId, 'Kore');

    // 5. Collision guard: speaker 1 castHint matching pinned host voiceId must fall back to a distinct voice
    const gemHintCollision = buildBindingsForSpeakers(
      ['主播', '搭档'],
      'gemini',
      customVoices,
      [
        { role: '主播', voiceId: 'Charon' },
        { role: '搭档', voiceId: 'Charon' },
      ],
      [],
      'Charon'
    );
    assert.equal(gemHintCollision[0].voiceId, 'Charon');
    assert.notEqual(gemHintCollision[1].voiceId, 'Charon');

    const localHintCollision = buildBindingsForSpeakers(
      ['主播', '搭档'],
      'local',
      customVoices,
      [
        { role: '主播', voiceId: 'voice-beta' },
        { role: '搭档', voiceId: 'voice-beta' },
      ],
      [],
      'voice-beta'
    );
    assert.equal(localHintCollision[0].voiceId, 'voice-beta');
    assert.equal(localHintCollision[1].voiceId, 'voice-alpha');
  });

  it('clears defaultHostVoiceId automatically when the pinned YouTube-extracted voice is deleted', async () => {
    const wavPath = path.join(tempHome, 'yt-del-voice.wav');
    makeTestToneWav(wavPath, 2.0);
    const saved = await saveGeneratedVoiceClip({
      audioBytes: await fs.readFile(wavPath),
      mimeType: 'audio/wav',
      name: 'YouTube 提取声线',
      referenceText: '你好，这是从视频提取的人声。',
      persona: '清晰稳重',
      source: 'youtube',
    });
    assert.equal(saved.source, 'youtube');

    await saveConfig({ defaultHostVoiceId: saved.id });
    assert.equal((await loadConfig()).defaultHostVoiceId, saved.id);

    const deleted = await deleteVoiceProfile(saved.id);
    assert.equal(deleted, true);
    assert.equal((await loadConfig()).defaultHostVoiceId, undefined);
  });

  it('routes local CustomVoice vs Base models cleanly for dual-model cloning & built-in voices', async () => {
    assert.equal(
      resolveLocalCloneModel('mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'),
      'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit'
    );
    assert.equal(
      resolveLocalCloneModel('Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice'),
      'Qwen/Qwen3-TTS-12Hz-1.7B-Base'
    );
    assert.equal(
      resolveLocalPresetModel('mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit'),
      'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
    );
    assert.equal(
      resolveLocalPresetModel('Qwen/Qwen3-TTS-12Hz-1.7B-Base'),
      'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice'
    );

    const { app } = createApp();
    const enqueueRes = await app.request('/api/queue/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: ['https://www.youtube.com/watch?v=FpC35eggY6Y'],
        cloneSourceSpeaker: true,
        autoStart: false,
      }),
    });
    assert.equal(enqueueRes.status, 201);
    const enqueueJson = (await enqueueRes.json()) as {
      added: Array<{ cloneSourceSpeaker?: boolean }>;
    };
    assert.equal(enqueueJson.added[0]?.cloneSourceSpeaker, true);
  });
});
