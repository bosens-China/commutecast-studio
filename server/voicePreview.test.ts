import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from './app.ts';
import { ensureAppDirs, getVoicePreviewsRootDir, saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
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
    closeDb(tmpDir);
    if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
    else process.env.COMMUTECAST_HOME = prevHome;
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

describe('Preset Voice Audition & Local Cache', () => {
  it('validates engine/voiceId allowlists and chooses language-matched sample text', () => {
    const gem = validatePreviewRequest('gemini', 'Kore');
    assert.equal(gem.voiceId, 'Kore');
    assert.match(gem.sampleText, /耳畔播客/);

    const local = validatePreviewRequest('local', 'Vivian');
    assert.equal(local.voiceId, 'Vivian');

    const localEn = validatePreviewRequest('local', '英文女');
    assert.match(localEn.sampleText, /EarFlow/);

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
      assert.equal(resolveSafeVoicePreviewPath('gemini-1234.txt'), null);
      assert.equal(resolveSafeVoicePreviewPath('evil-0123456789abcdef.wav'), null);

      const safe = resolveSafeVoicePreviewPath('gemini-0123456789abcdef.wav');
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
        body: JSON.stringify({ engine: 'gemini', voiceId: 'not-a-real-preset' }),
      });
      assert.equal(badRes.status, 400);

      // Seed a cached WAV clip for Gemini default preset
      const stem = buildPreviewCacheStem({
        engine: 'gemini',
        voiceId: 'Kore',
        modelScope: '',
      });
      const cacheKey = `${stem}.wav`;
      const fakeWav = Buffer.from(
        'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00'
      );
      await fs.writeFile(path.join(getVoicePreviewsRootDir(), cacheKey), fakeWav);

      const okRes = await app.request('/api/voices/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'gemini', voiceId: 'Kore' }),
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

  it('routes local preset preview from Base model config to CustomVoice automatically', async () => {
    const requestedModels: string[] = [];
    const fakeWav = Buffer.from(
      'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00'
    );
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/audio/speech' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: string };
          if (parsed.model) requestedModels.push(parsed.model);
          res.writeHead(200, { 'Content-Type': 'audio/wav' });
          res.end(fakeWav);
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      await withTempHome(async () => {
        await ensureAppDirs();
        await saveConfig({
          ttsEngine: 'local',
          ttsLocalBaseUrl: `http://127.0.0.1:${port}`,
          ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-1.7B-Base',
        });
        const { app } = createApp();
        const res = await app.request('/api/voices/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ engine: 'local', voiceId: 'Vivian' }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { ok: boolean; cached: boolean; audioUrl: string };
        assert.equal(body.ok, true);
        assert.equal(body.cached, false);
        assert.deepEqual(requestedModels, ['Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice']);
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('updates saved voices via PATCH /api/voices/:id and handles 404/400 cleanly', async () => {
    await withTempHome(async () => {
      await ensureAppDirs();
      const { app } = createApp();

      const missingRes = await app.request('/api/voices/voice-missing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '不存在' }),
      });
      assert.equal(missingRes.status, 404);

      const badBodyRes = await app.request('/api/voices/voice-missing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(badBodyRes.status, 400);

      const fakeWav = Buffer.from(
        'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00'
      );
      const createForm = new FormData();
      createForm.append('file', new File([fakeWav], 'sample.wav', { type: 'audio/wav' }));
      createForm.append('name', '初始声线');
      createForm.append('persona', '轻松自然');
      const createRes = await app.request('/api/voices', { method: 'POST', body: createForm });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        voice: { id: string; name: string; persona: string; referenceText: string };
      };

      const patchRes = await app.request(`/api/voices/${encodeURIComponent(created.voice.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '通勤男主播',
          persona: '沉稳清晰，适合讲架构',
          referenceText: '大家好，欢迎收听今天的耳畔播客。',
        }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as {
        voice: { id: string; name: string; persona: string; referenceText: string };
      };
      assert.equal(patched.voice.name, '通勤男主播');
      assert.equal(patched.voice.persona, '沉稳清晰，适合讲架构');
      assert.equal(patched.voice.referenceText, '大家好，欢迎收听今天的耳畔播客。');

      const listRes = await app.request('/api/voices');
      assert.equal(listRes.status, 200);
      const listData = (await listRes.json()) as {
        voices: Array<{ id: string; name: string; referenceText: string }>;
      };
      const persisted = listData.voices.find((v) => v.id === created.voice.id);
      assert.equal(persisted?.name, '通勤男主播');
      assert.equal(persisted?.referenceText, '大家好，欢迎收听今天的耳畔播客。');
    });
  });

  it('auto-transcribes and persists referenceText via POST /api/voices/:id/transcribe-ref', async () => {
    const prevFree = process.env.GEMINI_FREE_API_KEY;
    const prevKey = process.env.GEMINI_API_KEY;
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    delete process.env.GEMINI_FREE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_PAID_API_KEY;

    const server = http.createServer((req, res) => {
      if (req.url === '/v1/audio/transcriptions' && req.method === 'POST') {
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ text: '说话人1：这是自动识别出的三秒参考干声。\n' }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      await withTempHome(async () => {
        await ensureAppDirs();
        await saveConfig({
          asrMode: 'local',
          asrLocalBaseUrl: `http://127.0.0.1:${port}`,
          asrLocalModel: 'Qwen/Qwen3-ASR-1.7B',
        });
        const { app } = createApp();

        // 404 on unknown voice id
        const missingRes = await app.request('/api/voices/voice-unknown/transcribe-ref', {
          method: 'POST',
        });
        assert.equal(missingRes.status, 404);

        const fakeWav = Buffer.from(
          'RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00'
        );
        const createForm = new FormData();
        createForm.append('file', new File([fakeWav], 'clip.wav', { type: 'audio/wav' }));
        createForm.append('name', '我的录制声音');
        const createRes = await app.request('/api/voices', { method: 'POST', body: createForm });
        assert.equal(createRes.status, 201);
        const created = (await createRes.json()) as {
          voice: { id: string; referenceText: string };
        };
        assert.equal(created.voice.referenceText, '');

        // save: false returns text without overwriting DB
        const previewOnlyRes = await app.request(
          `/api/voices/${encodeURIComponent(created.voice.id)}/transcribe-ref`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ save: false }),
          }
        );
        assert.equal(previewOnlyRes.status, 200);
        const previewOnly = (await previewOnlyRes.json()) as {
          text: string;
          engine: string;
          voice: { referenceText: string };
        };
        assert.equal(previewOnly.text, '这是自动识别出的三秒参考干声。');
        assert.equal(previewOnly.engine, 'local:Qwen/Qwen3-ASR-1.7B');
        assert.equal(previewOnly.voice.referenceText, '');

        // Default save=true persists immediately to SQLite
        const saveRes = await app.request(
          `/api/voices/${encodeURIComponent(created.voice.id)}/transcribe-ref`,
          { method: 'POST' }
        );
        assert.equal(saveRes.status, 200);
        const saved = (await saveRes.json()) as {
          text: string;
          engine: string;
          voice: { referenceText: string };
        };
        assert.equal(saved.text, '这是自动识别出的三秒参考干声。');
        assert.equal(saved.voice.referenceText, '这是自动识别出的三秒参考干声。');

        const listRes = await app.request('/api/voices');
        const listData = (await listRes.json()) as {
          voices: Array<{ id: string; referenceText: string }>;
        };
        assert.equal(
          listData.voices.find((v) => v.id === created.voice.id)?.referenceText,
          '这是自动识别出的三秒参考干声。'
        );
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevFree !== undefined) process.env.GEMINI_FREE_API_KEY = prevFree;
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
      if (prevPaid !== undefined) process.env.GEMINI_PAID_API_KEY = prevPaid;
    }
  });
});
