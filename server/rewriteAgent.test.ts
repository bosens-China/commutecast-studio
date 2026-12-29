import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { closeDb } from './db/database.ts';
import { synthesizeWithMimo } from './mimoTts.ts';
import { type RewriteModelCaller, runRewriteAgent } from './rewriteAgent.ts';
import {
  type RewriteDraft,
  serializeSkillV2Markdown,
  validateRewriteDraft,
} from './scriptValidator.ts';
import { buildDynamicVoiceCatalog, buildSkillExportMarkdown } from './skillExport.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;
const originalMimo = process.env.MIMO_API_KEY;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-skillv2-'));
  process.env.COMMUTECAST_HOME = tempHome;
  delete process.env.MIMO_API_KEY;
});

after(async () => {
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  if (originalMimo === undefined) delete process.env.MIMO_API_KEY;
  else process.env.MIMO_API_KEY = originalMimo;
  closeDb(tempHome);
  await fs.rm(tempHome, { recursive: true, force: true });
});

function makeHealthyDraft(overrides?: Partial<RewriteDraft>): RewriteDraft {
  return {
    title: 'ViteConf 2026 开场核心精华',
    mode: 'dual',
    modeReason: '单人硬核技术演讲信息密度高，采用双人对谈一问一答更适合通勤收听',
    cast: [
      { role: '主播', voiceId: '白桦', persona: '沉稳清晰，擅长搭框架' },
      { role: '搭档', voiceId: '冰糖', persona: '轻快好奇，擅长替听众追问' },
    ],
    chapters: [
      {
        id: 'chapter-1',
        index: 1,
        title: '尤雨溪：Agent 时代的开发工具',
        timeRange: '00:00:00 - 00:25:00',
        format: '双人晨间对谈',
        outline: ['Vite 周下载量破 1.5 亿', 'Rust 底层工具链落地'],
        segments: [
          {
            id: 's1',
            speaker: '主播',
            style: '沉稳开场',
            text: '今天早上开车路上，咱们一起拆解 ViteConf 2026 尤雨溪的开场演讲。过去几年前端构建工具最大的变化，是从人手写代码变成 AI 编程助手高频修改文件，每次保存和校验的响应速度直接决定了自动化工作流的流畅上限，整个工具链正在全面迈向统一契约。',
          },
          {
            id: 's2',
            speaker: '搭档',
            style: '明快追问',
            text: '这听起来特别直观，那以前开发服务器和生产打包各自为战，到底给大中型研发团队带来了哪些实打实的维护麻烦？为什么大伙儿一升级配置就容易踩坑，甚至经常出现本地运行正常、一到线上发布就行为不一致的怪现象呢？',
          },
          {
            id: 's3',
            speaker: '主播',
            style: '干货拆解',
            text: '最痛的是缓存无法跨阶段复用，而且不同打包器的插件钩子总有微妙差异。如今借助 Rolldown 与 Oxc 把语法解析、依赖打包与代码规范检查统一到 Rust 底层，构建耗时从几分钟直接压缩到眨眼之间，开发和发布终于跑在同一条流水线上。',
          },
          {
            id: 's4',
            speaker: '搭档',
            style: '恍然大悟',
            text: '这下彻底明白了，以前工具慢浪费的是程序员等编译喝咖啡的时间，现在工具慢卡住的是整条 AI 编程自动化闭环。把底层统一成原生工具链之后，不管人写代码还是智能体改代码都能保持丝滑节奏，工程团队也能把精力真正放回业务创新上。',
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('Skill v2 Deterministic 6-Rule Validator', () => {
  it('passes a clean dual-speaker draft and flags all 6 rule violations accurately', () => {
    const clean = makeHealthyDraft();
    assert.deepEqual(
      validateRewriteDraft(clean, {
        requestedMode: 'auto',
        sourceDetectedSpeakers: 1,
        sourceCharCount: 1000,
        targetChapterMinutes: 10,
      }),
      []
    );

    // Rule 1: empty chapters
    const r1 = validateRewriteDraft(makeHealthyDraft({ chapters: [] }), {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 1000,
      targetChapterMinutes: 10,
    });
    assert.ok(r1.some((i) => i.rule === 'chapters_valid'));

    // Rule 2: visual pointer, markdown bold, stage direction
    const dirtyDraft = makeHealthyDraft();
    dirtyDraft.chapters[0].segments[0].text = '看屏幕左边，这里有个 **重点** （笑声）非常明显。';
    const r2 = validateRewriteDraft(dirtyDraft, {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 1000,
      targetChapterMinutes: 10,
    });
    assert.ok(r2.some((i) => i.rule === 'audio_hygiene'));

    // Rule 3: multi forbidden on 1-speaker source unless user forced multi
    const multiDraft = makeHealthyDraft({ mode: 'multi' });
    const r3 = validateRewriteDraft(multiDraft, {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 1000,
      targetChapterMinutes: 10,
    });
    assert.ok(r3.some((i) => i.rule === 'role_mode_compliance'));

    // Rule 4: severe under-length on long source (and real speech-rate floor for 45m Gemini)
    const shortDraft = makeHealthyDraft();
    shortDraft.chapters[0].segments = [
      { id: 's1', speaker: '主播', style: '开场', text: '大家好。' },
      { id: 's2', speaker: '搭档', style: '回应', text: '今天讲构建工具。' },
    ];
    const r4 = validateRewriteDraft(shortDraft, {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 20000,
      targetChapterMinutes: 20,
    });
    assert.ok(r4.some((i) => i.rule === 'length_budget'));

    const r4Long = validateRewriteDraft(makeHealthyDraft(), {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 50000,
      targetChapterMinutes: 45,
      ttsEngine: 'gemini',
    });
    assert.ok(
      r4Long.some((i) => i.rule === 'length_budget' && i.message.includes('8951')),
      '45m balanced chapter on long source must enforce scientific speech-rate char floor (8951 chars)'
    );

    // Rule 5 & 6: overlong segment (>320 chars) + missing style cue
    const overlongDraft = makeHealthyDraft();
    overlongDraft.chapters[0].segments[0].text = '这是一段超长的没有拆分的口语台词。'.repeat(25);
    overlongDraft.chapters[0].segments[1].style = '';
    const r56 = validateRewriteDraft(overlongDraft, {
      requestedMode: 'auto',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 1000,
      targetChapterMinutes: 10,
    });
    assert.ok(r56.some((i) => i.rule === 'segment_hygiene'));
    assert.ok(r56.some((i) => i.rule === 'style_cues'));
  });
});

describe('Multi-Chapter Self-Healing Rewrite Agent', () => {
  it('auto-repairs a bad Turn 1 into a passing Turn 2 and emits Skill v2 YAML Frontmatter', async () => {
    let callCount = 0;
    const mockCaller: RewriteModelCaller = async ({ turns }) => {
      callCount += 1;
      if (callCount === 1) {
        const bad = makeHealthyDraft();
        bad.chapters[0].segments[0].text = '看屏幕左边，这是 **Markdown 加粗** 演示。';
        return { rawJson: JSON.stringify(bad), keyTier: 'free', failoverFromFree: false };
      }
      assert.equal(
        turns.length,
        3,
        'repair turn should include initial user + model + repair user'
      );
      assert.ok(turns[2].content.includes('audio_hygiene'));
      return {
        rawJson: JSON.stringify(makeHealthyDraft()),
        keyTier: 'free',
        failoverFromFree: false,
      };
    };

    const result = await runRewriteAgent(
      {
        transcript:
          'ViteConf 2026 keynote transcript about Rolldown, Oxc, and Vite+ toolchain. '.repeat(20),
        mode: 'auto',
        targetChapterMinutes: 10,
        ttsEngine: 'mimo',
      },
      mockCaller
    );

    assert.equal(result.qualityReport.passed, true);
    assert.equal(result.qualityReport.attempts, 2);
    assert.equal(result.qualityReport.remainingIssues.length, 0);
    assert.ok(result.markdown.startsWith('---\nprotocol: commutecast-v2'));
    assert.ok(result.markdown.includes('voice_id: 白桦'));
    assert.equal(result.chapters.length, 1);
  });

  it('caps auto-repair strictly at max 2 repair turns (3 total attempts)', async () => {
    let calls = 0;
    const alwaysBadCaller: RewriteModelCaller = async () => {
      calls += 1;
      const bad = makeHealthyDraft();
      bad.chapters[0].segments[0].text = '看屏幕右边，点击这个按钮 **测试**。';
      return { rawJson: JSON.stringify(bad), keyTier: 'free', failoverFromFree: false };
    };

    const result = await runRewriteAgent(
      {
        transcript:
          'Some long enough sample transcript text for testing max repair cap behavior. '.repeat(
            15
          ),
        mode: 'auto',
        targetChapterMinutes: 10,
        ttsEngine: 'mimo',
      },
      alwaysBadCaller
    );

    assert.equal(calls, 3);
    assert.equal(result.qualityReport.attempts, 3);
    assert.equal(result.qualityReport.passed, false);
    assert.ok(result.qualityReport.remainingIssues.length > 0);
  });
});

describe('Skill v2 Dynamic Voice Catalog, Frontmatter & On-Demand Single Voice Design', () => {
  it('sets allowCustomVoiceProposal true for MiMo and false for Gemini', async () => {
    const mimoCatalog = await buildDynamicVoiceCatalog({ ttsEngine: 'mimo' });
    assert.equal(mimoCatalog.allowCustomVoiceProposal, true);
    assert.ok(mimoCatalog.validVoiceIds.includes('白桦'));

    const geminiCatalog = await buildDynamicVoiceCatalog({ ttsEngine: 'gemini' });
    assert.equal(geminiCatalog.allowCustomVoiceProposal, false);
    assert.ok(geminiCatalog.validVoiceIds.includes('Kore'));
    assert.ok(geminiCatalog.catalogMarkdown.includes('严禁编造 `custom:` 声线'));

    const exported = await buildSkillExportMarkdown({
      meta: {
        url: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
        videoId: 'PfyIEgLzNYI',
        title: 'ViteConf 2026',
        author: 'ViteConf',
        durationSec: 1500,
      },
      timestampedText: '[00:00:00] Welcome.',
      durationSec: 1500,
      ttsEngine: 'mimo',
      targetChapterMinutes: 20,
    });
    assert.ok(exported.includes('protocol: commutecast-v2'));
    assert.ok(exported.includes('custom:<英文短标识>'));
    assert.ok(exported.includes('白桦'));

    const serialized = serializeSkillV2Markdown(
      makeHealthyDraft({
        cast: [
          {
            role: '主播',
            voiceId: 'custom:warm_architect',
            persona: '沉稳架构师',
            voiceDesignPrompt: '沉稳清晰的中国男性技术主播',
          },
        ],
      }),
      { engineHint: 'mimo', targetMinutes: 20 }
    );
    assert.ok(serialized.includes('voice_design_prompt: 沉稳清晰的中国男性技术主播'));
  });

  it('returns 400 VOICE_DESIGN_UNAVAILABLE from POST /api/voices/design-single when unconfigured', async () => {
    const { app } = createApp();
    const res = await app.request('/api/voices/design-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '沉稳架构师',
        voiceDesignPrompt: '沉稳成熟的中国男性技术主播，吐字清晰',
      }),
    });
    assert.equal(res.status, 400);
    const json = (await res.json()) as { code?: string; hint?: string };
    assert.equal(json.code, 'VOICE_DESIGN_UNAVAILABLE');
    assert.ok(json.hint?.includes('MIMO_API_KEY'));
  });

  it('sends role: user (never system) for MiMo mimo-v2.5-tts-voicedesign requests', async () => {
    const prevFetch = globalThis.fetch;
    process.env.MIMO_API_KEY = 'sk-mimo-test-voicedesign';
    let capturedBody: { model?: string; messages?: Array<{ role?: string; content?: string }> } =
      {};

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}')) as typeof capturedBody;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                audio: {
                  data: Buffer.from('RIFFtest').toString('base64'),
                  format: 'wav',
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const res = await synthesizeWithMimo({
        text: '早上好，欢迎收听晨途播客。',
        mode: 'voicedesign',
        voiceDescription: '沉稳清晰的中国男性技术主播',
      });
      assert.equal(res.modelUsed, 'mimo-v2.5-tts-voicedesign');
      assert.equal(capturedBody.model, 'mimo-v2.5-tts-voicedesign');
      assert.ok(Array.isArray(capturedBody.messages));
      assert.equal(capturedBody.messages[0]?.role, 'user');
      assert.equal(capturedBody.messages[1]?.role, 'assistant');
      assert.ok(
        !capturedBody.messages.some((m) => m.role === 'system'),
        'MiMo TTS voicedesign must never send role: system'
      );
    } finally {
      globalThis.fetch = prevFetch;
      delete process.env.MIMO_API_KEY;
    }
  });
});
