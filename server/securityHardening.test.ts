import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from './app.ts';
import { parseCliArgs } from './cli.ts';
import { closeDb } from './db/database.ts';
import { batchQueue, pickNextQueuedTask } from './queue.ts';
import { type RewriteModelCaller, runRewriteAgent } from './rewriteAgent.ts';
import { normalizeRewritePayload } from './rewriteSchema.ts';
import { sanitizeLocalServiceUrl, sanitizeMimoBaseUrl, sanitizeUploadExt } from './urlSecurity.ts';

describe('URL Security & SSRF Guards', () => {
  it('allows loopback and RFC1918 LAN addresses for local services', () => {
    assert.equal(sanitizeLocalServiceUrl('http://127.0.0.1:8001/'), 'http://127.0.0.1:8001');
    assert.equal(sanitizeLocalServiceUrl('http://localhost:8000'), 'http://localhost:8000');
    assert.equal(sanitizeLocalServiceUrl('http://192.168.1.50:8000'), 'http://192.168.1.50:8000');
    assert.equal(sanitizeLocalServiceUrl('http://10.0.0.5:8000'), 'http://10.0.0.5:8000');
    assert.equal(sanitizeLocalServiceUrl('http://172.16.0.10:8000'), 'http://172.16.0.10:8000');
  });

  it('rejects cloud metadata, 0.0.0.0, public hosts, and embedded credentials', () => {
    const blocked = [
      'http://169.254.169.254/latest/meta-data',
      'https://evil.example.com',
      'http://0.0.0.0:8000',
      'http://user:pass@127.0.0.1:8000',
      'http://8.8.8.8:8000',
      'ftp://127.0.0.1:8000',
    ];
    for (const url of blocked) {
      assert.throws(() => sanitizeLocalServiceUrl(url), `should reject ${url}`);
    }
  });

  it('enforces strict https xiaomimimo.com allowlist for MiMo base URL', () => {
    assert.equal(
      sanitizeMimoBaseUrl('https://api.xiaomimimo.com/v1/'),
      'https://api.xiaomimimo.com/v1'
    );
    assert.equal(
      sanitizeMimoBaseUrl('https://cn.api.xiaomimimo.com/v1'),
      'https://cn.api.xiaomimimo.com/v1'
    );
    const blocked = [
      'http://api.xiaomimimo.com/v1',
      'https://evil.com/v1',
      'https://api.xiaomimimo.com.evil.com/v1',
      'https://user:pass@api.xiaomimimo.com/v1',
    ];
    for (const url of blocked) {
      assert.throws(() => sanitizeMimoBaseUrl(url), `should reject ${url}`);
    }
  });

  it('whitelists safe audio/video extensions only', () => {
    assert.equal(sanitizeUploadExt('clip.M4A', '.mp3'), '.m4a');
    assert.equal(sanitizeUploadExt('voice.wav', '.mp3'), '.wav');
    assert.equal(sanitizeUploadExt('evil.exe', '.mp3'), '.mp3');
    assert.equal(sanitizeUploadExt('../../script.sh', '.mp3'), '.mp3');
  });
});

describe('HTTP API Security Hardening', () => {
  it('returns HTTP 400 on SSRF URLs and disallowed mimoBaseUrl', async () => {
    const { app } = createApp();

    const pingRes = await app.request('http://localhost/api/local/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'http://169.254.169.254' }),
    });
    assert.equal(pingRes.status, 400);

    const ttsRes = await app.request('http://localhost/api/local/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://evil.example.com', text: 'hello' }),
    });
    assert.equal(ttsRes.status, 400);

    const docRes = await app.request(
      'http://localhost/api/doctor?asrBaseUrl=http://169.254.169.254'
    );
    assert.equal(docRes.status, 400);

    const capRes = await app.request(
      'http://localhost/api/voices/local-capabilities?baseUrl=https://evil.example.com'
    );
    assert.equal(capRes.status, 400);

    const cfgMimoRes = await app.request('http://localhost/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mimoBaseUrl: 'https://evil.com/v1' }),
    });
    assert.equal(cfgMimoRes.status, 400);

    const cfgAsrRes = await app.request('http://localhost/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asrLocalBaseUrl: 'http://169.254.169.254' }),
    });
    assert.equal(cfgAsrRes.status, 400);
  });

  it('rejects server-local filePath over HTTP POST /api/audio/extract with HTTP 400', async () => {
    const { app } = createApp();
    const res = await app.request('http://localhost/api/audio/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath: '/etc/passwd' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error?: string };
    assert.match(body.error || '', /filePath/);
  });

  it('promotes a queue task strictly before existing high-priority tasks via promoteToTop', async () => {
    const prevHome = process.env.COMMUTECAST_HOME;
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-qpromote-'));
    process.env.COMMUTECAST_HOME = tmpHome;
    batchQueue.resetLoadedCache();

    try {
      const { app } = createApp();
      const addHighRes = await app.request('http://localhost/api/queue/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: [
            'https://www.youtube.com/watch?v=aaaaaaaaaaa',
            'https://www.youtube.com/watch?v=bbbbbbbbbbb',
          ],
          priority: 'high',
        }),
      });
      assert.equal(addHighRes.status, 201);

      const addNormalRes = await app.request('http://localhost/api/queue/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: ['https://www.youtube.com/watch?v=ccccccccccc'],
          priority: 'normal',
        }),
      });
      assert.equal(addNormalRes.status, 201);
      const addedNormal = (await addNormalRes.json()) as { added: Array<{ id: string }> };
      const targetId = addedNormal.added[0].id;

      const patchRes = await app.request(`http://localhost/api/queue/tasks/${targetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority: 'high', promoteToTop: true }),
      });
      assert.equal(patchRes.status, 200);
      const state = (await patchRes.json()) as {
        tasks: Array<{
          id: string;
          priority: 'high' | 'normal' | 'low';
          order: number;
          status: 'queued';
        }>;
      };
      const next = pickNextQueuedTask(state.tasks as Parameters<typeof pickNextQueuedTask>[0]);
      assert.equal(next?.id, targetId);
    } finally {
      batchQueue.resetLoadedCache();
      if (prevHome === undefined) delete process.env.COMMUTECAST_HOME;
      else process.env.COMMUTECAST_HOME = prevHome;
      closeDb(tmpHome);
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });
});

describe('CLI Boolean Flags & Rewrite JSON Resilience', () => {
  it('parses --split-only without consuming the positional audio path', () => {
    const parsed = parseCliArgs(['extract', '--split-only', './audio.mp3', '--format', 'json']);
    assert.equal(parsed.command, 'extract');
    assert.equal(parsed.flags['split-only'], true);
    assert.equal(parsed.flags.format, 'json');
    assert.deepEqual(parsed.positionals, ['./audio.mp3']);

    const serveParsed = parseCliArgs(['serve', '--prod', '--port', '3005']);
    assert.equal(serveParsed.command, 'serve');
    assert.equal(serveParsed.flags.prod, true);
    assert.equal(serveParsed.flags.port, '3005');
  });

  it('strips Markdown JSON fences in normalizeRewritePayload', () => {
    const fenced = [
      '```json',
      JSON.stringify({
        title: '通勤技术周报',
        mode: 'solo',
        modeReason: '单人清晰讲述',
        cast: [{ role: '主播', voiceId: '白桦', persona: '沉稳清透' }],
        chapters: [
          {
            index: 1,
            title: '第一章：架构演进',
            outline: ['核心变更'],
            segments: [
              {
                speaker: '主播',
                style: '沉稳开场',
                text: '今天我们来聊聊前端工程化的新变化，这段测试台词包含足够完整的中文口语内容，用来验证带围栏的 JSON 输出能够被稳妥剥离并解析。',
              },
            ],
          },
        ],
      }),
      '```',
    ].join('\n');

    const draft = normalizeRewritePayload(fenced, '默认标题', '白桦', false);
    assert.equal(draft.title, '通勤技术周报');
    assert.equal(draft.chapters.length, 1);
    assert.equal(draft.chapters[0].segments.length, 1);
  });

  it('self-heals SyntaxError from Turn 1 via the 2-turn repair loop', async () => {
    let callCount = 0;
    const seg1Text =
      '各位听众早上好，今天我们拆解一下前端构建工具的底层加速原理。过去大家在大型项目里最头疼的就是冷启动慢和热更新卡顿，而新一代原生编译器把模块解析和依赖图构建直接搬到了高性能系统语言里，让开发体验提升了一个数量级。';
    const seg2Text =
      '具体到实现细节，原生工具链把词法扫描、语法树构造和符号表绑定收拢到同一块连续内存区域中，彻底消除了多阶段序列化与反序列化的隐性开销，即使面对上万个 TypeScript 文件也能在眨眼间完成静态分析。';
    const seg3Text =
      '落到日常研发体验上，保存代码后的热更新延迟稳定压低到几十毫秒，持续集成流水线的打包账单也随之大幅瘦身。这套工程思路把繁琐的工具链税削平之后，团队就能把精力真正放回产品打磨本身。';

    const mockCaller: RewriteModelCaller = async ({ turns }) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          rawJson: '{ broken json output without closing brace',
          keyTier: 'free',
          failoverFromFree: false,
        };
      }
      assert.ok(turns.length >= 3, 'should pass prior invalid output + repair prompt');
      assert.match(turns[turns.length - 1].content, /json_format/);
      return {
        rawJson: JSON.stringify({
          title: '构建工具加速原理拆解',
          mode: 'solo',
          modeReason: '原素材为单人深度技术分享',
          cast: [{ role: '主播', voiceId: '白桦', persona: '清晰稳健的技术讲述' }],
          chapters: [
            {
              index: 1,
              title: '第一章：底层编译提速',
              outline: ['原生编译器为何更快'],
              segments: [
                { speaker: '主播', style: '沉稳开场', text: seg1Text },
                { speaker: '主播', style: '深入拆解', text: seg2Text },
                { speaker: '主播', style: '总结收尾', text: seg3Text },
              ],
            },
          ],
        }),
        keyTier: 'free',
        failoverFromFree: false,
      };
    };

    const result = await runRewriteAgent(
      {
        transcript:
          '这是一段关于前端构建工具底层架构演进的原始演讲记录，讨论冷启动、热更新与并行编译优化。'.repeat(
            6
          ),
        mode: 'solo',
        targetChapterMinutes: 10,
        sourceDetectedSpeakers: 1,
        ttsEngine: 'mimo',
      },
      mockCaller
    );

    assert.equal(callCount, 2);
    assert.equal(result.qualityReport.passed, true);
    assert.equal(result.qualityReport.attempts, 2);
    assert.equal(result.title, '构建工具加速原理拆解');
  });
});
