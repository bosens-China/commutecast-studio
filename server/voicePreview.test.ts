import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from './app.ts';
import { ensureAppDirs, getVoicePreviewsRootDir } from './config.ts';
import {
  buildPreviewCacheStem,
  resolveSafeVoicePreviewPath,
  validatePreviewRequest,
  VoicePreviewValidationError,
} from './voicePreview.ts';

async function withTempHome<T>(fn: (homeDir: string) => Promise<T>): Promise<T> {
  const prevHome = process.env.COMMUTECAST_HOME;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-preview-test-'));
  process.env.COMMUTECAST_HOME = tmpDir;
  try {
    return await fn(tmpDir);
  } finally {
    if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
    else process.env.COMMUTECAST_HOME = prevHome;
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

describe('Preset Voice Audition & Local Cache', () => {
  it('validates engine/voiceId allowlists and chooses language-matched sample text', () => {
    const zh = validatePreviewRequest('mimo', '白桦');
    assert.equal(zh.voiceId, '白桦');
    assert.match(zh.sampleText, /晨途播客工坊/);

    const en = validatePreviewRequest('mimo', 'Mia');
    assert.equal(en.voiceId, 'Mia');
    assert.match(en.sampleText, /CommuteCast Studio/);

    const gem = validatePreviewRequest('gemini', 'Kore');
    assert.equal(gem.voiceId, 'Kore');

    const local = validatePreviewRequest('local', 'Vivian');
    assert.equal(local.voiceId, 'Vivian');

    assert.throws(
      () => validatePreviewRequest('mimo', 'nonexistent_voice'),
      VoicePreviewValidationError
    );
    assert.throws(
      () => validatePreviewRequest('gemini', 'InvalidSpeaker'),
      VoicePreviewValidationError
    );
    assert.throws(
      () => validatePreviewRequest('local', '../etc/passwd'),
      VoicePreviewValidationError
    );
  });

  it('guards preview audio path strictly within voice-previews directory', async () => {
    await withTempHome(async () => {
      assert.equal(resolveSafeVoicePreviewPath('../config.json'), null);
      assert.equal(resolveSafeVoicePreviewPath('mimo-1234.txt'), null);
      assert.equal(resolveSafeVoicePreviewPath('evil-0123456789abcdef.wav'), null);

      const safe = resolveSafeVoicePreviewPath('mimo-0123456789abcdef.wav');
      assert.ok(safe);
      assert.equal(safe.mimeType, 'audio/wav');
      assert.ok(safe.filePath.startsWith(path.resolve(getVoicePreviewsRootDir())));
    });
  });

  it('serves cached preset preview via POST /api/voices/preview and Range-enabled GET', async () => {
    await withTempHome(async () => {
      await ensureAppDirs();
      const { app } = createApp();

      // Reject unknown preset voice with 400
      const badRes = await app.request('/api/voices/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'mimo', voiceId: 'not-a-real-preset' }),
      });
      assert.equal(badRes.status, 400);

      // Seed a cached WAV clip for MiMo default preset (`mimo-v2.5-tts` default model)
      const stem = buildPreviewCacheStem({
        engine: 'mimo',
        voiceId: '白桦',
        modelScope: 'mimo-v2.5-tts',
      });
      const cacheKey = `${stem}.wav`;
      const fakeWav = Buffer.from(
        'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00'
      );
      await fs.writeFile(path.join(getVoicePreviewsRootDir(), cacheKey), fakeWav);

      const okRes = await app.request('/api/voices/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'mimo', voiceId: '白桦' }),
      });
      assert.equal(okRes.status, 200);
      const data = (await okRes.json()) as {
        ok: boolean;
        cached: boolean;
        cacheKey: string;
        audioUrl: string;
      };
      assert.equal(data.ok, true);
      assert.equal(data.cached, true);
      assert.equal(data.cacheKey, cacheKey);
      assert.equal(data.audioUrl, `/api/voices/preview/${cacheKey}`);

      // Stream with HTTP Range
      const audioRes = await app.request(data.audioUrl, {
        headers: { Range: 'bytes=0-11' },
      });
      assert.equal(audioRes.status, 206);
      assert.equal(audioRes.headers.get('content-type'), 'audio/wav');
      const chunk = Buffer.from(await audioRes.arrayBuffer());
      assert.equal(chunk.byteLength, 12);
      assert.equal(chunk.subarray(0, 4).toString('ascii'), 'RIFF');

      // Block invalid cacheKey
      const badAudio = await app.request('/api/voices/preview/..%2Fconfig.json');
      assert.equal(badAudio.status, 400);
    });
  });
});
