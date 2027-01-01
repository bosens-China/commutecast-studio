import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { loadConfig, saveConfig, writeJobArtifacts } from './config.ts';
import { closeDb } from './db/database.ts';
import {
  buildLocalServiceTimeoutError,
  isTimeoutError,
  LocalServiceTimeoutError,
} from './localErrors.ts';
import { buildSkillExportMarkdown } from './skillExport.ts';
import { splitTranscriptIntoWindows } from './windowing.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-polish-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('Phase 2 Polish: 504 Timeout UX, Setup Config & Chapter Target Duration', () => {
  it('detects TimeoutError / AbortError and formats actionable 504 Chinese guidance', () => {
    const domTimeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const abortErr = new Error('This operation was aborted');
    abortErr.name = 'AbortError';
    const nestedErr = Object.assign(new Error('fetch failed'), {
      cause: { code: 'UND_ERR_HEADERS_TIMEOUT' },
    });

    assert.equal(isTimeoutError(domTimeout), true);
    assert.equal(isTimeoutError(abortErr), true);
    assert.equal(isTimeoutError(nestedErr), true);
    assert.equal(isTimeoutError(new Error('ECONNREFUSED')), false);

    const ttsTimeout = buildLocalServiceTimeoutError('tts', 'http://127.0.0.1:8001');
    assert.ok(ttsTimeout instanceof LocalServiceTimeoutError);
    assert.equal(ttsTimeout.statusCode, 504);
    assert.equal(ttsTimeout.code, 'LOCAL_SERVICE_TIMEOUT');
    assert.ok(ttsTimeout.message.includes('http://127.0.0.1:8001'));
    assert.ok(ttsTimeout.message.includes('下载权重文件'));
  });

  it('persists setupCompleted, workflowProfile, and defaultChapterTargetMinutes via /api/config', async () => {
    const { app } = createApp();

    const initialRes = await app.request('/api/config');
    assert.equal(initialRes.status, 200);
    const initial = (await initialRes.json()) as {
      setupCompleted: boolean;
      workflowProfile: string;
      defaultChapterTargetMinutes: number;
    };
    assert.equal(initial.setupCompleted, false);
    assert.equal(initial.workflowProfile, 'hybrid-local');
    assert.equal(initial.defaultChapterTargetMinutes, 45);

    const putRes = await app.request('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupCompleted: true,
        workflowProfile: 'hybrid-free',
        defaultChapterTargetMinutes: 30,
        defaultHostVoiceByEngine: {
          local: 'voice-library:v-local-1',
          gemini: 'gemini-preset:Charon',
        },
      }),
    });
    assert.equal(putRes.status, 200);
    const updated = (await putRes.json()) as {
      setupCompleted: boolean;
      workflowProfile: string;
      defaultChapterTargetMinutes: number;
      defaultHostVoiceByEngine?: Record<string, string>;
    };
    assert.equal(updated.setupCompleted, true);
    assert.equal(updated.workflowProfile, 'cloud-full');
    assert.equal(updated.defaultChapterTargetMinutes, 30);
    assert.equal(updated.defaultHostVoiceByEngine?.local, 'voice-library:v-local-1');
    assert.equal(updated.defaultHostVoiceByEngine?.gemini, 'gemini-preset:Charon');

    // Clearing only local slot keeps gemini slot intact
    const clearLocalRes = await app.request('/api/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultHostVoiceByEngine: { local: '' } }),
    });
    assert.equal(clearLocalRes.status, 200);
    const afterClear = (await clearLocalRes.json()) as {
      defaultHostVoiceByEngine?: Record<string, string>;
    };
    assert.equal(afterClear.defaultHostVoiceByEngine?.local, undefined);
    assert.equal(afterClear.defaultHostVoiceByEngine?.gemini, 'gemini-preset:Charon');

    // Reject invalid target minutes
    const badRes = await app.request('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultChapterTargetMinutes: 15 }),
    });
    assert.equal(badRes.status, 400);

    // Gracefully migrate legacy config.json with deprecated mimo / speechPacing / 60m target without losing keys
    await fs.writeFile(
      path.join(tempHome, 'config.json'),
      JSON.stringify({
        ttsEngine: 'mimo',
        mimoApiKey: 'legacy-mimo-key',
        speechPacing: 'relaxed',
        defaultChapterTargetMinutes: 60,
        geminiFreeApiKey: 'kept-gemini-key',
        listenerProfile: '保留画像',
      }),
      'utf8'
    );
    const migratedRes = await app.request('/api/config');
    assert.equal(migratedRes.status, 200);
    const migrated = (await migratedRes.json()) as {
      ttsEngine: string;
      defaultChapterTargetMinutes: number;
      hasGeminiFreeKey: boolean;
      listenerProfile: string;
    };
    assert.equal(migrated.ttsEngine, 'gemini');
    assert.equal(migrated.defaultChapterTargetMinutes, 45);
    assert.equal(migrated.hasGeminiFreeKey, true);
    assert.equal(migrated.listenerProfile, '保留画像');
  });

  it('injects targetChapterMinutes (10/20/30/45/60) real speech-rate budget and continuation guidance into Skill export', async () => {
    const baseMeta = {
      url: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      videoId: 'PfyIEgLzNYI',
      title: 'Evan You Keynote',
      author: 'ViteConf',
      durationSec: 1500,
    };

    const md10 = await buildSkillExportMarkdown({
      meta: baseMeta,
      timestampedText: '[00:00:00] Welcome.',
      durationSec: 1500,
      ttsEngine: 'gemini',
      targetChapterMinutes: 10,
    });
    assert.ok(md10.includes('3,100'));
    assert.ok(md10.includes('不要硬拆'));

    const md30 = await buildSkillExportMarkdown({
      meta: baseMeta,
      timestampedText: '[00:00:00] Welcome.',
      durationSec: 1500,
      ttsEngine: 'gemini',
      targetChapterMinutes: 30,
    });
    assert.ok(md30.includes('9,300'));
    assert.ok(md30.includes('上半 / 下半'));

    const md45 = await buildSkillExportMarkdown({
      meta: baseMeta,
      timestampedText: '[00:00:00] Welcome.',
      durationSec: 3600,
      ttsEngine: 'gemini',
      targetChapterMinutes: 45,
    });
    assert.ok(md45.includes('30–45 分钟深度播客'));
    assert.ok(md45.includes('13,950'));

    // Verify HTTP /api/jobs/:jobId/export?targetChapterMinutes=30
    await saveConfig({ defaultChapterTargetMinutes: 45 });
    const lines = [{ startSec: 0, text: 'Welcome to ViteConf.' }];
    await writeJobArtifacts({
      jobId: 'yt-polish01',
      manifest: {
        jobId: 'yt-polish01',
        kind: 'youtube',
        status: 'completed',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        meta: baseMeta,
        windowMinutes: 45,
        charCount: 20,
        lineCount: 1,
        detectedSpeakers: 1,
        durationSec: 1500,
        windowsCount: 1,
      },
      rawText: 'Welcome to ViteConf.',
      timestampedText: '[00:00:00] Welcome to ViteConf.',
      lines,
      windows: splitTranscriptIntoWindows(lines, 45),
    });

    const { app } = createApp();
    const expRes = await app.request(
      '/api/jobs/yt-polish01/export?targetChapterMinutes=30&ttsEngine=gemini'
    );
    assert.equal(expRes.status, 200);
    const expText = await expRes.text();
    assert.ok(expText.includes('9,300'));
    assert.ok(expText.includes('上半 / 下半'));
  });

  it('preserves valid API keys when one config field is invalid and auto-upgrades legacy 0.6B local models to 1.7B', async () => {
    await fs.writeFile(
      path.join(tempHome, 'config.json'),
      JSON.stringify({
        geminiFreeApiKey: 'AIzaSy-Free-Valid-Key',
        geminiPaidApiKey: 'AIzaSy-Paid-Valid-Key',
        defaultWindowMinutes: 999,
        asrLocalModel: 'mlx-community/Qwen3-ASR-0.6B-8bit',
        ttsLocalModel: 'Qwen/Qwen3-TTS-12Hz-0.6B-Base',
      }),
      'utf8'
    );
    const loaded = await loadConfig();
    assert.equal(loaded.geminiFreeApiKey, 'AIzaSy-Free-Valid-Key');
    assert.equal(loaded.geminiPaidApiKey, 'AIzaSy-Paid-Valid-Key');
    assert.equal(loaded.defaultWindowMinutes, 45);
    assert.match(loaded.asrLocalModel, /1\.7B/);
    assert.match(loaded.ttsLocalModel, /1\.7B/);
  });
});
