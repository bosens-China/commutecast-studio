import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { createApp } from './app.ts';
import { getPublicConfig, loadConfig, saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { planVideoChapters } from './longVideo/chapterPlanner.ts';
import { writeChapterScript } from './longVideo/chapterWriter.ts';
import { batchTranslateRadarItems } from './radarTranslate.ts';
import { runRewriteAgent } from './rewriteAgent.ts';
import {
  assertSafeTextLlmUrl,
  callOpenAiCompatibleChat,
  DEFAULT_QWEN_BASE_URL,
  DEFAULT_QWEN_MODEL,
  isTextLlmConfigured,
  testOpenAiCompatibleConnection,
  validateTextLlmBaseUrl,
} from './textLlmClient.ts';
import { maybeTranslateTitleToChinese } from './titleTranslate.ts';
import { calculateUsageCost, getUsageSummary, resetUsageLedger } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalFetch = globalThis.fetch;
const savedEnvs = {
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_FREE_API_KEY: process.env.GEMINI_FREE_API_KEY,
  GEMINI_PAID_API_KEY: process.env.GEMINI_PAID_API_KEY,
};

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-text-llm-'));
  process.env.COMMUTECAST_HOME = tempHome;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_FREE_API_KEY;
  delete process.env.GEMINI_PAID_API_KEY;
});

beforeEach(async () => {
  globalThis.fetch = originalFetch;
  await resetUsageLedger();
});

after(async () => {
  globalThis.fetch = originalFetch;
  mock.restoreAll();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  for (const [k, v] of Object.entries(savedEnvs)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

describe('validateTextLlmBaseUrl & SSRF guards', () => {
  it('enforces strict official HTTPS allowlist for qwen', () => {
    assert.equal(
      validateTextLlmBaseUrl('qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1/').url,
      DEFAULT_QWEN_BASE_URL
    );
    assert.equal(
      validateTextLlmBaseUrl('qwen', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').url,
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
    );
    assert.equal(
      validateTextLlmBaseUrl(
        'qwen',
        'https://ws-123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
      ).url,
      'https://ws-123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
    );

    const rejected = [
      'http://dashscope.aliyuncs.com/compatible-mode/v1',
      'https://dashscope.aliyuncs.com./compatible-mode/v1',
      'https://user:pass@dashscope.aliyuncs.com/compatible-mode/v1',
      'https://evil.example.com/compatible-mode/v1',
      'https://a.b.c.maas.aliyuncs.com/v1',
    ];
    for (const url of rejected) {
      assert.throws(() => validateTextLlmBaseUrl('qwen', url), `Expected reject: ${url}`);
    }
  });

  it('enforces HTTPS remote, LAN http only, metadata/link-local/DNS blocks for openai-compat', async () => {
    assert.equal(
      validateTextLlmBaseUrl('openai-compat', 'https://api.example.com/v1/').url,
      'https://api.example.com/v1'
    );
    assert.equal(
      validateTextLlmBaseUrl('openai-compat', 'http://127.0.0.1:11434/v1').isLocalLan,
      true
    );
    assert.equal(
      validateTextLlmBaseUrl('openai-compat', 'http://192.168.1.20:8080/v1').isLocalLan,
      true
    );
    assert.equal(
      validateTextLlmBaseUrl('openai-compat', 'http://localhost:8080/v1').isLocalLan,
      true
    );
    assert.equal(validateTextLlmBaseUrl('openai-compat', 'http://[::1]:8080/v1').isLocalLan, true);

    const rejected = [
      'http://api.example.com/v1',
      'https://api.example.com./v1',
      'https://user:pass@api.example.com/v1',
      'http://169.254.169.254/latest/meta-data',
      'https://169.254.169.254/v1',
      'http://0.0.0.0:8000/v1',
      'http://[fe80::1]:8000/v1',
      'http://[::ffff:169.254.169.254]/v1',
      'https://100.64.0.1/v1',
      'https://internal.service.internal/v1',
    ];
    for (const url of rejected) {
      assert.throws(() => validateTextLlmBaseUrl('openai-compat', url), `Expected reject: ${url}`);
    }

    const dnsMock = mock.method(dns, 'lookup', async () => [{ address: '10.0.0.5', family: 4 }]);
    try {
      await assert.rejects(
        () => assertSafeTextLlmUrl('openai-compat', 'https://rebind.example.com/v1'),
        /私有|内网/
      );
    } finally {
      dnsMock.mock.restore();
    }
  });
});

describe('callOpenAiCompatibleChat', () => {
  it('falls back json_schema -> json_object -> plain on HTTP 400 and parses usage cleanly', async () => {
    const seenFormats: Array<unknown> = [];
    const seenInit: Array<RequestInit | undefined> = [];
    globalThis.fetch = (async (_url, init) => {
      seenInit.push(init);
      const body = JSON.parse(String(init?.body)) as { response_format?: unknown };
      seenFormats.push(body.response_format);
      if (seenFormats.length === 1) {
        return new Response('json_schema is not supported', { status: 400 });
      }
      if (seenFormats.length === 2) {
        return new Response('response_format json_object invalid', { status: 400 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 500,
            prompt_tokens_details: { cached_tokens: 400 },
            completion_tokens_details: { reasoning_tokens: 200 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await callOpenAiCompatibleChat({
      provider: 'qwen',
      baseUrl: DEFAULT_QWEN_BASE_URL,
      apiKey: 'sk-qwen-test',
      model: DEFAULT_QWEN_MODEL,
      systemInstruction: 'sys',
      input: 'usr',
      jsonSchema: { type: 'object' },
      maxRetries: 0,
    });

    assert.equal(seenFormats.length, 3);
    assert.equal((seenFormats[0] as { type: string }).type, 'json_schema');
    assert.equal((seenFormats[1] as { type: string }).type, 'json_object');
    assert.equal(seenFormats[2], undefined);
    assert.equal(seenInit[0]?.redirect, 'error');
    const authHeader = (seenInit[0]?.headers as Record<string, string> | undefined)?.Authorization;
    assert.equal(authHeader, 'Bearer sk-qwen-test');
    assert.equal(res.text, '{"ok":true}');
    assert.equal(res.inputTokens, 1000);
    assert.equal(res.outputTokens, 500);
    assert.equal(res.cachedTokens, 400);
  });

  it('retries HTTP 429/503 and fails fast on HTTP 401 without echoing api key', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) return new Response('rate limit', { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
      });
    }) as typeof fetch;
    const retryRes = await callOpenAiCompatibleChat({
      provider: 'openai-compat',
      baseUrl: 'http://127.0.0.1:18080/v1',
      apiKey: 'sk-local',
      model: 'gpt-test',
      systemInstruction: 'sys',
      input: 'hi',
      maxRetries: 2,
      baseDelayMs: 1,
    });
    assert.equal(calls, 2);
    assert.equal(retryRes.text, 'OK');

    let authCalls = 0;
    const secret = 'sk-super-secret-xyz';
    globalThis.fetch = (async () => {
      authCalls += 1;
      return new Response(`bad key ${secret}`, { status: 401 });
    }) as typeof fetch;
    const ping = await testOpenAiCompatibleConnection({
      provider: 'openai-compat',
      baseUrl: 'http://127.0.0.1:18080/v1',
      apiKey: secret,
      model: 'gpt-test',
    });
    assert.equal(authCalls, 1);
    assert.equal(ping.ok, false);
    assert.ok(!ping.message.includes(secret), 'must redact raw apiKey in error');
  });
});

describe('Qwen pricing math & implicit cache discount', () => {
  it('computes exact official CN Qwen prices and 0.2x implicit cache read', () => {
    const cases: Array<[string, number, number]> = [
      ['qwen4-max', 10, 30],
      ['qwen3.7-plus', 2, 8],
      ['qwen3.8-flash', 0.8, 2.7],
      ['qwen-plus', 0.8, 2],
      ['qwen-flash', 0.15, 1.5],
      ['qwen-long', 0.5, 2],
      ['qwen-turbo', 0.3, 0.6],
    ];
    for (const [model, inCny, outCny] of cases) {
      const cost = calculateUsageCost({
        provider: 'qwen',
        keyTier: 'paid',
        model,
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      });
      assert.equal(cost.estimatedCostCny, Number((inCny + outCny).toFixed(4)), model);
    }

    // Qwen implicit cache read = 0.2x: 1M input with 500k cached -> 0.5M*2 + 0.5M*2*0.2 = 1.2 CNY
    const cached = calculateUsageCost({
      provider: 'qwen',
      keyTier: 'paid',
      model: 'qwen3.7-plus',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cachedTokens: 500_000,
    });
    assert.equal(cached.estimatedCostCny, 1.2);
    assert.equal(cached.cacheSavedCostCny, 0.8);

    const compat = calculateUsageCost({
      provider: 'openai-compat',
      keyTier: 'paid',
      model: 'custom-model',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    assert.equal(compat.estimatedCostCny, 0);
  });
});

describe('Config secret isolation, /api/keys/test & non-Gemini caller routing', () => {
  it('masks keys, preserves Gemini key on invalid new fields, and supports /api/keys/test tiers', async () => {
    const geminiKey = 'AIzaSyKeepMeSafe12345';
    const qwenKey = 'sk-qwen-secret-98765';
    await saveConfig({
      geminiFreeApiKey: geminiKey,
      textLlmProvider: 'qwen',
      qwenApiKey: qwenKey,
      qwenModel: 'qwen3.7-plus',
    });

    // Inject invalid qwenBaseUrl directly into config.json -> loadConfig preserves geminiFreeApiKey
    const cfgFile = path.join(tempHome, 'config.json');
    const rawCfg = JSON.parse(await fs.readFile(cfgFile, 'utf8')) as Record<string, unknown>;
    rawCfg.qwenBaseUrl = 'https://evil.invalid/v1';
    await fs.writeFile(cfgFile, JSON.stringify(rawCfg), 'utf8');
    const loaded = await loadConfig();
    assert.equal(loaded.geminiFreeApiKey, geminiKey);
    assert.equal(loaded.qwenBaseUrl, DEFAULT_QWEN_BASE_URL);
    assert.equal(isTextLlmConfigured(loaded), true);

    const pub = await getPublicConfig();
    assert.equal(pub.hasQwenApiKey, true);
    assert.equal(pub.hasTextLlmApiKey, true);
    assert.ok(!JSON.stringify(pub).includes(qwenKey));
    assert.ok(pub.qwenApiKeyMasked.endsWith('8765'));

    // Test openai-compat readiness requires baseUrl + model + apiKey
    assert.equal(
      isTextLlmConfigured({
        ...loaded,
        textLlmProvider: 'openai-compat',
        openaiBaseUrl: 'https://api.example.com/v1',
        openaiModel: '',
        openaiApiKey: 'sk-x',
      }),
      false
    );

    const seen: Array<{ url: string; auth: string }> = [];
    globalThis.fetch = (async (url, init) => {
      seen.push({
        url: String(url),
        auth: String((init?.headers as Record<string, string>)?.Authorization ?? ''),
      });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
      });
    }) as typeof fetch;

    const { app } = createApp();
    const qwenRes = await app.request('/api/keys/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'qwen' }),
    });
    assert.equal(qwenRes.status, 200);
    const qwenJson = (await qwenRes.json()) as { ok: boolean; model: string };
    assert.equal(qwenJson.ok, true);
    assert.equal(qwenJson.model, 'qwen3.7-plus');
    assert.equal(seen[0].url, `${DEFAULT_QWEN_BASE_URL}/chat/completions`);
    assert.equal(seen[0].auth, `Bearer ${qwenKey}`);

    // OpenAI-compat test must NOT fall back to qwenKey or geminiKey
    const compatRes = await app.request('/api/keys/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tier: 'openai-compat',
        baseUrl: 'http://127.0.0.1:19999/v1',
        model: 'local-llm',
      }),
    });
    assert.equal(compatRes.status, 200);
    const compatJson = (await compatRes.json()) as { ok: boolean };
    assert.equal(compatJson.ok, false);
    assert.equal(seen.length, 1);
  });

  it('routes planner, rewrite, chapterWriter, titleTranslate, radarTranslate to Qwen', async () => {
    await saveConfig({
      textLlmProvider: 'qwen',
      qwenBaseUrl: DEFAULT_QWEN_BASE_URL,
      qwenModel: 'qwen3.7-plus',
      qwenApiKey: 'sk-qwen-route-key',
      enableSearchGrounding: true,
    });

    const mockEndpoints: string[] = [];
    const draftJson = JSON.stringify({
      title: '测试播客单集',
      mode: 'solo',
      mode_reason: '单人演讲',
      cast: [{ name: '主讲人', role: 'host', voice_id: 'Kore', persona: '理性清晰' }],
      chapters: [
        {
          title: '第一章 核心洞察',
          outline: ['核心观点一', '核心观点二'],
          segments: [
            {
              speaker: '主讲人',
              text: '今天我们来深入聊聊这个话题背后的核心机制，从历史演变到现实应用逐一拆解，帮助你在通勤途中建立清晰直觉与完整框架。',
            },
          ],
        },
      ],
    });
    const plannerJson = JSON.stringify({
      chapters: [
        {
          title: '第一章 开篇概览',
          startSec: 0,
          endSec: 1200,
          summary: '概览全片核心脉络与结论',
          outline: ['核心脉络', '关键结论'],
          suggestedMode: 'solo',
          recommendedMinutes: 30,
          densityReason: '信息密度高',
        },
      ],
    });

    globalThis.fetch = (async (url, init) => {
      mockEndpoints.push(String(url));
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: string }>;
        response_format?: { json_schema?: { schema?: { properties?: Record<string, unknown> } } };
      };
      const sys = body.messages[0]?.content ?? '';
      const props = body.response_format?.json_schema?.schema?.properties;
      let content = '中文测试标题';
      if (sys.includes('批量翻译')) {
        content = JSON.stringify([{ id: 'vid1', zhTitle: '中文视频标题', zhDesc: '中文视频简介' }]);
      } else if (props?.cast && props?.chapters) {
        content = draftJson;
      } else if (props?.chapters) {
        content = plannerJson;
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 120, completion_tokens: 80 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const lines = Array.from({ length: 10 }, (_, i) => ({
      startSec: i * 120,
      text: `Sample technical speech segment ${i} explaining distributed systems architecture and latency budgets.`,
    }));

    const titleRes = await maybeTranslateTitleToChinese('Distributed Systems Deep Dive 2026');
    assert.equal(titleRes.title, '中文测试标题');

    const radarRes = await batchTranslateRadarItems([
      {
        videoId: 'vid1',
        sourceId: 'src1',
        sourceName: 'Test Channel',
        group: 'systems-langs',
        title: 'Building Fast Compilers in Rust',
        descriptionSnippet: 'Deep dive into compiler optimizations.',
        url: 'https://www.youtube.com/watch?v=vid1',
        thumbnailUrl: 'https://i.ytimg.com/vi/vid1/hqdefault.jpg',
        publishedAt: Date.now(),
        fetchedAt: Date.now(),
        isShort: false,
      },
    ]);
    assert.equal(radarRes.skippedNoKey, false);
    assert.equal(radarRes.translatedCount, 1);

    const planRes = await planVideoChapters({
      lines,
      videoTitle: 'Distributed Systems',
      durationSec: 1200,
    });
    assert.equal(planRes.modelUsed, 'qwen3.7-plus');
    assert.ok(planRes.chapters.length >= 1);

    const rewriteRes = await runRewriteAgent({
      transcript: lines.map((l) => l.text).join(' '),
      mode: 'solo',
      durationSec: 600,
      enableSearch: true,
    });
    assert.equal(rewriteRes.modelUsed, 'qwen3.7-plus');
    assert.equal(rewriteRes.searchGrounded, false);

    const writerRes = await writeChapterScript({
      lines,
      videoTitle: 'Distributed Systems',
      allChapters: [
        {
          index: 1,
          title: '第一章 开篇概览',
          startSec: 0,
          endSec: 1200,
          timeRange: '00:00 - 20:00',
          outline: ['核心脉络'],
        },
      ],
      targetChapter: {
        index: 1,
        title: '第一章 开篇概览',
        startSec: 0,
        endSec: 1200,
        timeRange: '00:00 - 20:00',
        outline: ['核心脉络'],
      },
      mode: 'solo',
      enableSearch: true,
    });
    assert.equal(writerRes.modelUsed, 'qwen3.7-plus');
    assert.equal(writerRes.searchGrounded, false);

    // Wait briefly for fire-and-forget usage recording
    await new Promise((r) => setTimeout(r, 30));
    const llmEndpoints = mockEndpoints.filter((u) => !u.startsWith('http://127.0.0.1:'));
    assert.ok(llmEndpoints.length >= 5, `expected >=5 LLM calls, got ${llmEndpoints.length}`);
    assert.ok(
      llmEndpoints.every((u) => u === `${DEFAULT_QWEN_BASE_URL}/chat/completions`),
      `unexpected LLM endpoint(s): ${llmEndpoints.join(', ')}`
    );

    const summary = await getUsageSummary('all');
    assert.ok(summary.byModel.some((m) => m.provider === 'qwen' && m.model === 'qwen3.7-plus'));
  });
});
