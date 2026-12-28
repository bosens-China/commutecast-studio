import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { closeDb } from './db/database.ts';
import {
  cleanupJobCache,
  getDefaultOutputDir,
  getPublicConfig,
  loadConfig,
  loadJobData,
  maskSecret,
  saveConfig,
  writeJobArtifacts,
} from './config.ts';
import {
  deduplicateOverlapText,
  parseSilenceDetectOutput,
  planSilenceAwareChunks,
} from './audioPlanner.ts';
import { runDoctor } from './doctor.ts';
import type { TranscriptLine } from './types.ts';
import { buildSkillExportMarkdown } from './skillExport.ts';
import {
  extractYouTubeVideoId,
  parseVttCaptions,
  parseYouTubeCaptionXml,
  splitTranscriptIntoWindows,
} from './windowing.ts';

let tempHome = '';
const originalHomeEnv = process.env.COMMUTECAST_HOME;
const originalGeminiKey = process.env.GEMINI_API_KEY;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-test-'));
  process.env.COMMUTECAST_HOME = tempHome;
  delete process.env.GEMINI_API_KEY;
});

after(async () => {
  if (originalHomeEnv === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHomeEnv;

  if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalGeminiKey;

  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('config & storage', () => {
  it('returns sane defaults and platform output dir', async () => {
    const cfg = await loadConfig();
    assert.equal(cfg.host, '127.0.0.1');
    assert.equal(cfg.port, 3000);
    assert.equal(cfg.defaultWindowMinutes, 45);
    assert.equal(cfg.cacheRetentionDays, 7);
    assert.ok(getDefaultOutputDir('darwin').endsWith(path.join('Music', 'CommuteCast')));
    assert.ok(getDefaultOutputDir('win32').endsWith(path.join('Music', 'CommuteCast')));
  });

  it('persists config patches and respects env key precedence', async () => {
    await saveConfig({
      defaultWindowMinutes: 60,
      asrMode: 'local',
      geminiApiKey: 'AIzaSyConfigKey123456',
    });

    const pubFromConfig = await getPublicConfig();
    assert.equal(pubFromConfig.defaultWindowMinutes, 60);
    assert.equal(pubFromConfig.asrMode, 'local');
    assert.equal(pubFromConfig.hasGeminiApiKey, true);
    assert.equal(pubFromConfig.geminiKeySource, 'config');
    assert.equal(pubFromConfig.geminiApiKeyMasked, maskSecret('AIzaSyConfigKey123456'));

    process.env.GEMINI_API_KEY = 'AIzaSyEnvOverride9999';
    const pubFromEnv = await getPublicConfig();
    assert.equal(pubFromEnv.geminiKeySource, 'env');
    assert.equal(pubFromEnv.geminiApiKeyMasked, maskSecret('AIzaSyEnvOverride9999'));
    delete process.env.GEMINI_API_KEY;
  });

  it('writes/loads job artifacts and clears cache', async () => {
    const jobId = 'yt-testjob001';
    const lines: TranscriptLine[] = [
      { startSec: 0, text: 'Hello everyone.' },
      { startSec: 12, text: 'Welcome to CommuteCast.' },
    ];
    await writeJobArtifacts({
      jobId,
      manifest: {
        jobId,
        kind: 'youtube',
        status: 'completed',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        meta: {
          url: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
          videoId: 'PfyIEgLzNYI',
          title: 'Test Talk',
          author: 'Test Channel',
          durationSec: 60,
        },
        windowMinutes: 45,
        charCount: 38,
        lineCount: 2,
        detectedSpeakers: 1,
        durationSec: 60,
        windowsCount: 1,
      },
      rawText: 'Hello everyone. Welcome to CommuteCast.',
      timestampedText: '[00:00:00] Hello everyone.\n[00:00:12] Welcome to CommuteCast.',
      lines,
      windows: splitTranscriptIntoWindows(lines, 45),
    });

    const loaded = await loadJobData(jobId);
    assert.ok(loaded);
    assert.equal(loaded.manifest.meta.title, 'Test Talk');
    assert.equal(loaded.lines.length, 2);

    const cleared = await cleanupJobCache(0);
    assert.ok(cleared.removedJobs >= 1);
    assert.equal(await loadJobData(jobId), null);
  });
});

describe('silence-aware audio chunk planner', () => {
  it('parses ffmpeg silencedetect stderr output accurately', () => {
    const stderr = [
      '[silencedetect @ 0x1] silence_start: 4.012',
      '[silencedetect @ 0x1] silence_end: 5.052 | silence_duration: 1.04',
      '[silencedetect @ 0x1] silence_start: 718.5',
      '[silencedetect @ 0x1] silence_end: 719.3 | silence_duration: 0.8',
    ].join('\n');

    const silences = parseSilenceDetectOutput(stderr);
    assert.equal(silences.length, 2);
    assert.equal(silences[0].startSec, 4.012);
    assert.equal(silences[0].endSec, 5.052);
    assert.equal(silences[0].durationSec, 1.04);
    assert.equal(silences[1].durationSec, 0.8);
  });

  it('cuts on silence midpoint within +/-30s window', () => {
    const silences = [
      { startSec: 710, endSec: 711.2, durationSec: 1.2 },
      { startSec: 1435, endSec: 1436, durationSec: 1.0 },
    ];
    const chunks = planSilenceAwareChunks(2100, silences, { targetChunkSec: 720 });
    assert.equal(chunks.length, 3);
    assert.equal(chunks[0].cutBySilence, true);
    assert.equal(chunks[0].endSec, 710.6);
    assert.equal(chunks[0].overlapSec, 0);
    assert.equal(chunks[1].startSec, 710.6);
    assert.equal(chunks[1].cutBySilence, true);
    assert.equal(chunks[1].endSec, 1435.5);
  });

  it('uses 2.5s overlap fallback when no silence exists and deduplicates overlap text', () => {
    const chunks = planSilenceAwareChunks(1600, [], { targetChunkSec: 720, overlapSec: 2.5 });
    assert.equal(chunks.length, 3);
    assert.equal(chunks[0].cutBySilence, false);
    assert.equal(chunks[0].overlapSec, 2.5);
    assert.equal(chunks[1].startSec, 717.5);

    const deduped = deduplicateOverlapText(
      '今天我们来聊聊端侧语音模型的显存占用问题',
      '显存占用问题其实比大家想象的要低很多'
    );
    assert.equal(deduped, '其实比大家想象的要低很多');
  });
});

describe('youtube parsing, windowing & skill export', () => {
  it('extracts valid YouTube video IDs and rejects invalid URLs', () => {
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/watch?v=PfyIEgLzNYI'),
      'PfyIEgLzNYI'
    );
    assert.equal(extractYouTubeVideoId('https://youtu.be/PfyIEgLzNYI?t=12'), 'PfyIEgLzNYI');
    assert.equal(extractYouTubeVideoId('https://evil.example.com/watch?v=PfyIEgLzNYI'), null);
  });

  it('parses XML and VTT captions cleanly', () => {
    const xml = '<transcript><text start="1.5" dur="2">Hello &amp; welcome.</text></transcript>';
    const xmlLines = parseYouTubeCaptionXml(xml);
    assert.equal(xmlLines.length, 1);
    assert.equal(xmlLines[0].text, 'Hello & welcome.');

    const vtt = 'WEBVTT\n\n00:01:02.500 --> 00:01:05.000\n<c>Hello world.</c>\n';
    const vttLines = parseVttCaptions(vtt);
    assert.equal(vttLines.length, 1);
    assert.equal(vttLines[0].startSec, 62.5);
    assert.equal(vttLines[0].text, 'Hello world.');
  });

  it('splits 10h transcript into ~13-14 sentence-safe 45-min windows without truncation', () => {
    const lines: TranscriptLine[] = [];
    for (let sec = 0; sec < 36800; sec += 10) {
      const endsSentence = sec % 30 === 0;
      lines.push({
        startSec: sec,
        text: endsSentence ? `Sentence ending at ${sec}.` : `Continuing clause ${sec}`,
      });
    }
    const windows = splitTranscriptIntoWindows(lines, 45);
    assert.ok(windows.length >= 13 && windows.length <= 15, `got ${windows.length} windows`);
    // Verify sentence boundary preference on non-final windows
    for (let i = 0; i < windows.length - 1; i++) {
      assert.ok(
        windows[i].text.trim().endsWith('.'),
        `window ${i} should end on sentence boundary`
      );
    }
  });

  it('builds canonical Skill markdown export with dynamic context and long-form guidance', async () => {
    const md = await buildSkillExportMarkdown({
      meta: {
        url: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
        videoId: 'PfyIEgLzNYI',
        title: 'ViteConf 2026',
        author: 'Vite',
        durationSec: 36895,
      },
      timestampedText: '[00:00:00] Welcome to ViteConf 2026.',
      durationSec: 36895,
      mode: 'dual',
      voiceCount: 2,
      voices: ['主播（沉稳）', '搭档（轻快）'],
    });
    assert.ok(md.includes('CommuteCast Studio'));
    assert.ok(md.includes('运行时动态补充栏'));
    assert.ok(md.includes('双人深度对谈'));
    assert.ok(md.includes('模式 B 两步协作法'));
    assert.ok(md.includes('[00:00:00] Welcome to ViteConf 2026.'));
  });
});

describe('doctor & Hono app routes', () => {
  it('returns structured doctor checks with OS install commands', async () => {
    const report = await runDoctor();
    assert.ok(Array.isArray(report.checks));
    const ids = report.checks.map((c) => c.id);
    assert.ok(ids.includes('ffmpeg'));
    assert.ok(ids.includes('yt-dlp'));
    assert.ok(ids.includes('python3'));
    assert.ok(ids.includes('local-asr'));
    assert.ok(ids.includes('local-tts'));
    assert.ok(ids.includes('disk-cache'));
    const ytdlp = report.checks.find((c) => c.id === 'yt-dlp');
    assert.ok(ytdlp?.installCommands?.macos?.includes('brew install yt-dlp'));
    assert.ok(ytdlp?.installCommands?.windows?.includes('winget'));
  });

  it('serves health, config, doctor, and cache clear endpoints via Hono', async () => {
    const { app } = createApp({ host: '127.0.0.1', port: 3456, version: '2.0.0' });

    const healthRes = await app.request('/api/health');
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; port: number };
    assert.equal(health.ok, true);
    assert.equal(health.port, 3456);

    const cfgRes = await app.request('/api/config');
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as { host: string };
    assert.equal(cfg.host, '127.0.0.1');

    const putRes = await app.request('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultWindowMinutes: 50 }),
    });
    assert.equal(putRes.status, 200);
    const updated = (await putRes.json()) as { defaultWindowMinutes: number };
    assert.equal(updated.defaultWindowMinutes, 50);

    const cacheRes = await app.request('/api/cache/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ olderThanDays: 0 }),
    });
    assert.equal(cacheRes.status, 200);
    const cacheJson = (await cacheRes.json()) as { ok: boolean };
    assert.equal(cacheJson.ok, true);
  });
});
