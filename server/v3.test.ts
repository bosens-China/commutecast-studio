import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { createApp } from './app.ts';
import { stitchEpisodeAudio } from './audioStitcher.ts';
import { getCoversRootDir, saveConfig } from './config.ts';
import { cacheCoverFromUrl, isSafeCoverUrl, resolveSafeCoverPath } from './covers.ts';
import { closeDb } from './db/database.ts';
import {
  appendEpisodeRecord,
  applySegmentTimestamps,
  buildDefaultBranchLabel,
  getEpisodeById,
} from './episodes.ts';
import { batchQueue } from './queue.ts';
import { parseDirectPodcastScript, runQueuedPodcastTask } from './queueRunner.ts';
import { resolveEpisodeOutputDir } from './synthesize.ts';
import type { EpisodeRecord, QueueTask } from './types.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;
const execFileAsync = promisify(execFile);

function makeTinyWavBuffer(durationSec = 0.6, freq = 440): Buffer {
  const out = path.join(tempHome, `tone-${freq}-${Math.random().toString(36).slice(2)}.wav`);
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
      out,
    ],
    { stdio: 'ignore' }
  );
  return readFileSync(out);
}

function makeTinyPngFile(targetPath: string): void {
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'color=c=steelblue:s=64x64:d=1', '-frames:v', '1', targetPath],
    { stdio: 'ignore' }
  );
}

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-v3-'));
  process.env.COMMUTECAST_HOME = tempHome;
  batchQueue.resetLoadedCache();
  await saveConfig({ outputDir: path.join(tempHome, 'output'), ttsEngine: 'local' });
});

after(async () => {
  globalThis.fetch = originalFetch;
  batchQueue.resetLoadedCache();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('v3: Cover SSRF Guard, Caching & Streaming Route', () => {
  it('blocks non-HTTPS, localhost, RFC1918, link-local, IPv6 private, and credentialed URLs', () => {
    const blocked = [
      'http://i.ytimg.com/vi/abc/hqdefault.jpg',
      'https://localhost/cover.jpg',
      'https://localhost./cover.jpg',
      'https://foo.local./cover.jpg',
      'https://metadata.google.internal./cover.jpg',
      'https://127.0.0.1/cover.jpg',
      'https://10.0.0.5/cover.jpg',
      'https://172.16.1.2/cover.jpg',
      'https://192.168.1.10/cover.jpg',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/cover.jpg',
      'https://[::ffff:127.0.0.1]/cover.jpg',
      'https://user:pass@i.ytimg.com/cover.jpg',
      'https://2130706433/cover.jpg',
      'file:///etc/passwd',
    ];
    for (const url of blocked)
      assert.equal(isSafeCoverUrl(url), false, `expected blocked URL: ${url}`);
    assert.equal(isSafeCoverUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'), true);
    assert.equal(isSafeCoverUrl('https://img.youtube.com/vi/abc12345678/maxresdefault.jpg'), true);
    assert.equal(resolveSafeCoverPath('/etc/passwd'), undefined);
    assert.equal(
      resolveSafeCoverPath(path.join(getCoversRootDir(), '..', 'config.json')),
      undefined
    );
    assert.equal(
      resolveSafeCoverPath(path.join(getCoversRootDir(), 'safe-cover.jpg')),
      path.resolve(getCoversRootDir(), 'safe-cover.jpg')
    );
  });

  it('caches valid remote image, rejects unsafe redirects/oversize/HTML, and streams via /api/episodes/:id/cover', async () => {
    const pngPath = path.join(tempHome, 'sample-cover.png');
    makeTinyPngFile(pngPath);
    const pngBytes = await fs.readFile(pngPath);

    let fetchCount = 0;
    globalThis.fetch = (async (input: unknown) => {
      fetchCount += 1;
      const u = String(input);
      if (u.includes('redirect-ssrf')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/secret' },
        });
      }
      if (u.includes('oversize')) {
        return new Response(new Uint8Array(16), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) },
        });
      }
      if (u.includes('html-page')) {
        return new Response('<html>not an image</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;

    try {
      assert.equal(await cacheCoverFromUrl('https://127.0.0.1/a.png', 'blocked'), null);
      assert.equal(fetchCount, 0);
      assert.equal(await cacheCoverFromUrl('https://i.ytimg.com/redirect-ssrf.png', 'r1'), null);
      assert.equal(await cacheCoverFromUrl('https://i.ytimg.com/oversize.png', 'r2'), null);
      assert.equal(await cacheCoverFromUrl('https://i.ytimg.com/html-page.png', 'r3'), null);

      const cached = await cacheCoverFromUrl(
        'https://i.ytimg.com/vi/demo123/hqdefault.png',
        'demo_123'
      );
      assert.ok(cached);
      assert.equal(cached.mimeType, 'image/png');
      assert.ok(cached.coverPath.startsWith(getCoversRootDir()));

      const ep: EpisodeRecord = {
        id: 'ep-covertest1',
        title: '封面测试单集',
        coverPath: cached.coverPath,
        coverUrl: '/api/episodes/ep-covertest1/cover',
        groupId: 'ep-covertest1',
        sourceUrl: '',
        sourceAuthor: 'Tester',
        createdAt: Date.now(),
        durationSec: 10,
        engineLabel: 'Test',
        ttsEngine: 'local',
        speakers: ['主播'],
        outline: [],
        segments: [],
        fileName: 'test.mp3',
        filePath: path.join(tempHome, 'output', 'test.mp3'),
        audioMimeType: 'audio/mpeg',
        byteSize: 100,
        audioUrl: '/api/episodes/ep-covertest1/audio',
      };
      await appendEpisodeRecord(ep);

      const { app } = createApp();
      const okRes = await app.request('/api/episodes/ep-covertest1/cover');
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('content-type'), 'image/png');
      assert.equal((await okRes.arrayBuffer()).byteLength, pngBytes.byteLength);
      assert.equal((await app.request('/api/episodes/ep-nonexistent/cover')).status, 404);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('v3: Per-Segment Timestamps & Default Branch Label', () => {
  it('computes exact single-segment and proportionally split batch timestamps with pauses', () => {
    const segments = [
      { id: 's1', speaker: '主播', style: '自然', text: '第一句十个字的内容啊' }, // 10 chars
      {
        id: 's2',
        speaker: '搭档',
        style: '轻快',
        text: '第二句二十个字的内容用来测试字数比例分配',
      }, // 20 chars
      { id: 's3', speaker: '主播', style: '总结', text: '最后一句' },
    ];

    const exact = applySegmentTimestamps(segments, [
      { segmentIndices: [0], durationSec: 2.0, pauseAfterMs: 300 },
      { segmentIndices: [1], durationSec: 3.5, pauseAfterMs: 300 },
      { segmentIndices: [2], durationSec: 1.5, pauseAfterMs: 0 },
    ]);
    assert.deepEqual([exact[0].startSec, exact[0].endSec], [0, 2]);
    assert.deepEqual([exact[1].startSec, exact[1].endSec], [2.3, 5.8]);
    assert.deepEqual([exact[2].startSec, exact[2].endSec], [6.1, 7.6]);

    const batched = applySegmentTimestamps(segments, [
      { segmentIndices: [0, 1], durationSec: 6.0, pauseAfterMs: 300 },
      { segmentIndices: [2], durationSec: 1.5, pauseAfterMs: 0 },
    ]);
    assert.deepEqual([batched[0].startSec, batched[0].endSec], [0, 2]);
    assert.deepEqual([batched[1].startSec, batched[1].endSec], [2, 6]);
    assert.deepEqual([batched[2].startSec, batched[2].endSec], [6.3, 7.8]);
  });

  it('builds readable default branch labels for Gemini, Local and Voice Library', () => {
    assert.equal(
      buildDefaultBranchLabel('gemini', [
        { speaker: '主播', source: 'gemini-preset', voiceId: 'Charon' },
        { speaker: '搭档', source: 'gemini-preset', voiceId: 'Puck' },
      ]),
      'Gemini · Charon/Puck'
    );
    assert.equal(
      buildDefaultBranchLabel('gemini', [
        { speaker: '主播', source: 'gemini-preset', voiceId: 'Kore' },
      ]),
      'Gemini · Kore'
    );
    assert.equal(
      buildDefaultBranchLabel('local', [
        { speaker: '主播', source: 'local-default', voiceId: 'default' },
      ]),
      '本地 · 默认'
    );
    assert.equal(
      buildDefaultBranchLabel(
        'local',
        [{ speaker: '主播', source: 'voice-library', voiceId: 'voice-abc' }],
        [
          {
            id: 'voice-abc',
            name: '陈默',
            referenceText: '',
            persona: '',
            source: 'upload',
            fileName: 'v.wav',
            mimeType: 'audio/wav',
            byteSize: 100,
            createdAt: 0,
          },
        ]
      ),
      '本地 · 陈默'
    );
  });
});

describe('v3: MP3 ID3v2.3 Metadata & Cover Embedding with Fallback', () => {
  it('embeds ID3v2.3 tags and cover art into stitched MP3, and falls back gracefully on corrupt cover', async () => {
    const dir = path.join(tempHome, 'stitch-id3');
    await fs.mkdir(dir, { recursive: true });
    const wavPath = path.join(dir, 'clip.wav');
    await fs.writeFile(wavPath, makeTinyWavBuffer(0.7, 440));
    const pngPath = path.join(dir, 'cover.png');
    makeTinyPngFile(pngPath);

    const mp3WithCover = path.join(dir, 'tagged-cover.mp3');
    await stitchEpisodeAudio({
      segments: [{ filePath: wavPath, speaker: '主播' }],
      outputPath: mp3WithCover,
      tempDir: dir,
      metadata: {
        title: '深入浅出 Rust 零拷贝',
        artist: '技术频道',
        album: '耳畔播客（EarFlow）',
        comment: 'Original: Rust',
        coverPath: pngPath,
      },
    });

    const { stdout: probeOut } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      mp3WithCover,
    ]);
    const probeJson = JSON.parse(probeOut) as {
      format: { tags?: Record<string, string> };
      streams: Array<{ codec_type: string; disposition?: { attached_pic?: number } }>;
    };
    assert.equal(probeJson.format.tags?.title, '深入浅出 Rust 零拷贝');
    assert.equal(probeJson.format.tags?.artist, '技术频道');
    assert.equal(probeJson.format.tags?.album, '耳畔播客（EarFlow）');
    assert.ok(
      probeJson.streams.some((s) => s.codec_type === 'video' && s.disposition?.attached_pic === 1)
    );

    const badCover = path.join(dir, 'corrupt.jpg');
    await fs.writeFile(badCover, 'not-a-valid-jpeg-at-all');
    const res = await stitchEpisodeAudio({
      segments: [{ filePath: wavPath, speaker: '主播' }],
      outputPath: path.join(dir, 'fallback-no-cover.mp3'),
      tempDir: dir,
      metadata: { title: '容错回退测试', artist: '作者', coverPath: badCover },
    });
    assert.ok(res.byteSize > 1000 && res.durationSec > 0.4);
  });
});

describe('v3: Routes, Queue Enqueue (text/audio/branch) & Runner Contracts', () => {
  it('serves GET /api/skill/template and enqueues text, audio, and branch tasks', async () => {
    const { app } = createApp();
    const tplRes = await app.request(
      '/api/skill/template?ttsEngine=gemini&mode=dual&targetChapterMinutes=20'
    );
    assert.equal(tplRes.status, 200);
    const tpl = (await tplRes.json()) as {
      markdown: string;
      engine: string;
      allowCustomVoiceProposal: boolean;
      voices: Array<{ id: string }>;
    };
    assert.equal(tpl.engine, 'gemini');
    assert.equal(tpl.allowCustomVoiceProposal, false);
    assert.ok(tpl.markdown.includes('commutecast-v2') && tpl.voices.length > 0);

    const textRes = await app.request('/api/queue/text-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '粘贴脚本',
        rawText: '〔主播〕（自然）欢迎收听。',
        skipRewrite: true,
        autoStart: false,
      }),
    });
    assert.equal(textRes.status, 201);
    const textJson = (await textRes.json()) as { task: QueueTask };
    assert.equal(textJson.task.kind, 'text');
    assert.equal(textJson.task.skipRewrite, true);

    const form = new FormData();
    form.append(
      'file',
      new File([new Uint8Array(makeTinyWavBuffer(0.4, 520))], 'demo-talk.wav', {
        type: 'audio/wav',
      })
    );
    form.append('title', '本地音频测试');
    form.append('autoStart', 'false');
    const audioRes = await app.request('/api/queue/audio-task', { method: 'POST', body: form });
    assert.equal(audioRes.status, 201);
    const audioJson = (await audioRes.json()) as { task: QueueTask };
    assert.equal(audioJson.task.kind, 'audio');
    await fs.access(audioJson.task.attachedAudioPath!);

    const branchRes = await app.request('/api/queue/branch-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        groupId: 'grp-demo-1',
        parentEpisodeId: 'ep-parent-1',
        title: '分支音色测试',
        branchLabel: '换音色 · Zephyr',
        segments: [{ speaker: '主播', style: '温柔', text: '这是分支版本的第一句台词。' }],
        speakerBindings: [{ speaker: '主播', source: 'gemini-preset', voiceId: 'Zephyr' }],
        ttsEngine: 'gemini',
        autoStart: false,
      }),
    });
    assert.equal(branchRes.status, 201);
    const branchJson = (await branchRes.json()) as { task: QueueTask };
    assert.equal(branchJson.task.kind, 'branch');
    assert.equal(branchJson.task.priority, 'high');
    assert.equal(branchJson.task.groupId, 'grp-demo-1');
  });

  it('parses direct Skill v2 scripts & executes branch task end-to-end via queueRunner', async () => {
    const parsed = parseDirectPodcastScript(
      [
        '---',
        'protocol: commutecast-v2',
        'title: 前端构建新纪元',
        'cast:',
        '  - role: 主播',
        '    voice_id: 白桦',
        '    persona: 沉稳清晰',
        '---',
        '## 章节 01｜Rolldown 为何这么快',
        '> - 零拷贝与 Rust 并行解析',
        '〔主播〕（沉稳开场）今天聊聊 Rolldown 如何把打包提速十倍。',
        '〔搭档〕（好奇追问）那它跟 Vite 插件生态兼容吗？',
      ].join('\n'),
      '默认标题'
    );
    assert.equal(parsed.title, '前端构建新纪元');
    assert.equal(parsed.cast[0]?.voiceId, '白桦');
    assert.equal(parsed.chapters.length, 1);
    assert.equal(parsed.chapters[0].segments.length, 2);

    const wavBytes = new Uint8Array(makeTinyWavBuffer(0.5, 480));
    globalThis.fetch = (async (input: unknown) =>
      String(input).includes('/v1/audio/speech')
        ? new Response(wavBytes, { status: 200, headers: { 'content-type': 'audio/wav' } })
        : new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch;

    try {
      const branchTask: QueueTask = {
        id: 'q-branch-run-1',
        kind: 'branch',
        url: 'https://www.youtube.com/watch?v=abc12345678',
        videoId: '',
        title: '分支执行测试',
        originalTitle: 'Branch Runner Test',
        groupId: 'grp-runner-1',
        parentEpisodeId: 'ep-origin-1',
        branchLabel: '本地 · 精讲版',
        priority: 'high',
        order: 1,
        presetId: 'branch',
        customNote: '',
        ttsEngine: 'local',
        status: 'queued',
        stage: 'idle',
        stageMessage: '',
        progressPct: 0,
        attempts: 0,
        createdAt: Date.now(),
        branchPayload: {
          outline: ['核心要点一'],
          segments: [
            { id: 's1', speaker: '主播', style: '自然清晰', text: '第一句测试台词。' },
            { id: 's2', speaker: '主播', style: '温和收尾', text: '第二句测试台词。' },
          ],
          speakerBindings: [{ speaker: '主播', source: 'local-default', voiceId: 'default' }],
          sourceAuthor: 'Tech Host',
        },
      };

      await runQueuedPodcastTask({
        task: branchTask,
        patchTask: async (_id, patch) => {
          Object.assign(branchTask, patch);
        },
        isCancelled: () => false,
      });

      assert.equal(branchTask.status, 'completed');
      const ep = await getEpisodeById(branchTask.episodeId!);
      assert.ok(ep);
      assert.equal(ep.groupId, 'grp-runner-1');
      assert.equal(ep.parentEpisodeId, 'ep-origin-1');
      assert.equal(ep.branchLabel, '本地 · 精讲版');
      assert.equal(ep.originalTitle, 'Branch Runner Test');
      assert.equal(ep.speakerBindings?.length, 1);
      assert.ok((ep.segments[1]?.startSec ?? 0) > (ep.segments[0]?.startSec ?? 0));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renames episode title & branchLabel via PATCH /api/episodes/:id and rejects blank title', async () => {
    const { app } = createApp();
    const okRes = await app.request('/api/episodes/ep-covertest1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  重命名后的精讲单集  ', branchLabel: '  双人精讲版  ' }),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { episode: EpisodeRecord };
    assert.equal(okJson.episode.title, '重命名后的精讲单集');
    assert.equal(okJson.episode.branchLabel, '双人精讲版');
    assert.equal((await getEpisodeById('ep-covertest1'))?.title, '重命名后的精讲单集');

    const blankRes = await app.request('/api/episodes/ep-covertest1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    });
    assert.equal(blankRes.status, 400);
    assert.equal(
      (
        await app.request('/api/episodes/ep-missing-404', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '有效标题' }),
        })
      ).status,
      404
    );
  });

  it('places series episodes into sanitized subfolder strictly inside outputDir', () => {
    const root = path.join(tempHome, 'output');
    assert.equal(resolveEpisodeOutputDir(root), path.resolve(root));
    assert.equal(
      resolveEpisodeOutputDir(root, 'ViteConf 2026: 第五届大会'),
      path.join(path.resolve(root), 'ViteConf 2026 第五届大会')
    );
    const traversal = resolveEpisodeOutputDir(root, '../../outside');
    assert.ok(traversal.startsWith(path.resolve(root)));
    assert.equal(resolveEpisodeOutputDir(root, 'CON'), path.resolve(root));
  });
});
