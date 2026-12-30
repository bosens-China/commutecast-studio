import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { saveConfig } from './config.ts';
import { closeDb } from './db/database.ts';
import { type PlannerModelCaller, planVideoChapters } from './longVideo/chapterPlanner.ts';
import { buildGlossaryLockMarkdown, extractGlossaryTerms } from './longVideo/glossaryExtractor.ts';
import { fillChapterTimelineGaps, normalizeChapters } from './longVideo/plannerNormalize.ts';
import {
  extractInteractionUsage,
  splitChapterLinesIntoSections,
} from './longVideo/transcriptSlice.ts';
import type { GeminiRewriteModel, TranscriptLine } from './types.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-planner-harness-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  closeDb(tempHome);
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  await fs.rm(tempHome, { recursive: true, force: true });
});

function makeSpeechRange(
  startSec: number,
  endSec: number,
  stepSec: number,
  label: string
): TranscriptLine[] {
  const out: TranscriptLine[] = [];
  for (let s = startSec; s <= endSec; s += stepSec) {
    out.push({
      startSec: s,
      text: `${label} discussion at ${s}s explaining key historical and economic mechanisms in detail.`,
    });
  }
  return out;
}

describe('Planner Harness: Iterative Timeline Gap Recovery', () => {
  it('recovers remaining 70-min spoken tail when fallback only covers 16 min of an 86-min gap', () => {
    const lines: TranscriptLine[] = [
      ...makeSpeechRange(0, 3380, 30, 'Opening macro briefing'),
      ...makeSpeechRange(3420, 8540, 30, 'Deep central-bank policy debate'),
      ...makeSpeechRange(8580, 10800, 30, 'Closing Q&A on bond yields'),
    ];
    const reduced = normalizeChapters(
      [
        { title: '开场宏观综述', startSec: 0, endSec: 3400, summary: '宏观', outline: ['通胀'] },
        {
          title: '闭幕债券问答',
          startSec: 8560,
          endSec: 10800,
          summary: '问答',
          outline: ['国债'],
        },
      ],
      0,
      10800,
      45
    );
    // Partial Map fallback covers only 16 min [3420..4380] out of the 86-min gap [3400..8560]
    const partialFallback = normalizeChapters(
      [
        {
          title: '利率路径局部讨论',
          startSec: 3420,
          endSec: 4380,
          summary: '局部 16 分钟讨论',
          outline: ['基准利率'],
          suggestedMode: 'dual',
        },
      ],
      0,
      10800,
      45
    );

    const filled = fillChapterTimelineGaps({
      chapters: reduced,
      fallbackSegments: partialFallback,
      lines,
      totalDurationSec: 10800,
      targetMinutes: 45,
      maxGapSec: 600,
    });

    assert.equal(
      filled.length,
      4,
      `Expected 4 chapters with full gap coverage, got ${filled.length}`
    );
    assert.ok(filled[1].title.includes('利率路径'));
    assert.ok(filled[2].startSec >= 4380 && filled[2].endSec >= 8500);
    // Guarantee zero remaining uncovered gap >= 600s
    for (let i = 1; i < filled.length; i++) {
      assert.ok(
        filled[i].startSec - filled[i - 1].endSec < 600,
        `Uncovered gap between ch ${i} and ${i + 1}: ${filled[i - 1].endSec}..${filled[i].startSec}`
      );
    }
  });

  it('recovers BOTH leading and trailing uncovered sub-gaps around a middle fallback and skips music', () => {
    const lines: TranscriptLine[] = [
      ...makeSpeechRange(0, 1980, 30, 'Roman republic origins'),
      ...makeSpeechRange(2020, 4480, 30, 'Punic wars military logistics'),
      ...makeSpeechRange(4520, 5480, 30, 'Senate fiscal reforms'),
      // 5500..6500 pure music intermission
      ...Array.from({ length: 20 }, (_, i) => ({ startSec: 5520 + i * 45, text: '[music] ♪' })),
      ...makeSpeechRange(6520, 8980, 30, 'Imperial transition and trade routes'),
      ...makeSpeechRange(9020, 10800, 30, 'Late antiquity legacy'),
    ];
    const reduced = normalizeChapters(
      [
        { title: '共和国起源', startSec: 0, endSec: 2000, summary: '起源', outline: ['早期制度'] },
        {
          title: '帝国晚期遗产',
          startSec: 9000,
          endSec: 10800,
          summary: '遗产',
          outline: ['法典'],
        },
      ],
      0,
      10800,
      45
    );
    const middleFallback = normalizeChapters(
      [
        {
          title: '元老院财政改革',
          startSec: 4500,
          endSec: 5500,
          summary: '财政',
          outline: ['税收'],
          suggestedMode: 'solo',
        },
      ],
      0,
      10800,
      45
    );

    const filled = fillChapterTimelineGaps({
      chapters: reduced,
      fallbackSegments: middleFallback,
      lines,
      totalDurationSec: 10800,
      targetMinutes: 45,
      maxGapSec: 600,
    });

    // Ch1 [0..2000], synthetic [2020..4500], fallback [4500..5500], synthetic [6520..9000], ChLast [9000..10800]
    assert.equal(filled.length, 5);
    assert.ok(filled[1].startSec <= 2050 && filled[1].endSec >= 4450);
    assert.ok(filled[2].title.includes('元老院财政改革'));
    assert.ok(filled[3].startSec >= 6500 && filled[3].endSec >= 8950);
    // Music gap [5500..6500] must remain excluded
    assert.equal(
      filled.some((c) => c.startSec >= 5500 && c.endSec <= 6500),
      false
    );
  });

  it('splits huge >90-min uncovered spoken gaps into bounded recovered chapters', () => {
    const lines = [
      ...makeSpeechRange(0, 14400, 30, 'Long-form medical documentary narration'),
      ...makeSpeechRange(14430, 16200, 30, 'Final clinical summary'),
    ];
    const reduced = normalizeChapters(
      [
        {
          title: '终章临床总结',
          startSec: 14400,
          endSec: 16200,
          summary: '总结',
          outline: ['临床'],
        },
      ],
      0,
      16200,
      45
    );

    const filled = fillChapterTimelineGaps({
      chapters: reduced,
      fallbackSegments: [],
      lines,
      totalDurationSec: 16200,
      targetMinutes: 45,
      maxGapSec: 600,
    });

    // 14400s (240 min) leading spoken gap must split into >= 3 bounded chapters (<= 90 min each) + final chapter
    assert.ok(filled.length >= 4, `Expected >= 4 chapters, got ${filled.length}`);
    for (const ch of filled) {
      assert.ok(
        ch.endSec - ch.startSec <= 5600,
        `Chapter span too large: ${ch.endSec - ch.startSec}s`
      );
    }
    assert.equal(filled[0].startSec, 0);
    assert.equal(filled[filled.length - 1].endSec, 16200);
  });
});

describe('Planner Harness: Non-Poisoning Domain-Agnostic Glossary Lock', () => {
  it('purges Planner ASR typos when authoritative metadata provides canonical forms across domains', () => {
    const techTerms = extractGlossaryTerms({
      videoTitle: 'Frontend Tooling Summit: Vitest 5.0 & Cloudflare',
      videoDescription: 'Sessions covering Vitest 5.0 browser mode and Cloudflare edge workers.',
      allChapters: [
        {
          title: 'Vest 5.0 测试加速与 Cloudflair 边缘部署',
          summary: '讨论 Vest 5.0 与 Cloudflair 实战',
          outline: ['Vest 5.0 新特性', 'Cloudflair 架构'],
        },
      ],
    });
    assert.ok(techTerms.includes('Vitest 5.0'));
    assert.ok(techTerms.includes('Cloudflare'));
    assert.equal(techTerms.includes('Vest 5.0'), false, 'ASR typo Vest 5.0 must be purged');
    assert.equal(techTerms.includes('Cloudflair'), false, 'ASR typo Cloudflair must be purged');

    const financeTerms = extractGlossaryTerms({
      videoTitle: 'Macro History: Keynesian Policy & Kirkland Retail Economics',
      videoDescription:
        'Examining Keynesian fiscal multipliers and Kirkland private-label margins.',
      allChapters: [
        {
          title: 'Kenesian 财政周期与 Kirtland 自有品牌',
          outline: ['Kenesian 乘数', 'Kirtland 供应链'],
        },
      ],
    });
    assert.ok(financeTerms.includes('Keynesian'));
    assert.ok(financeTerms.includes('Kirkland'));
    assert.equal(financeTerms.includes('Kenesian'), false);
    assert.equal(financeTerms.includes('Kirtland'), false);

    const medicalTerms = extractGlossaryTerms({
      videoTitle: 'Vaccine Logistics: Pfizer & Moderna Cold Chain',
      allChapters: [{ title: 'Fizer 冷链运输拆解', outline: ['Fizer 储存温度'] }],
    });
    assert.ok(medicalTerms.includes('Pfizer'));
    assert.equal(medicalTerms.includes('Fizer'), false);
  });

  it('separates authoritative metadata terms from unverified Planner candidates and warns about ASR homophones', () => {
    const md = buildGlossaryLockMarkdown({
      videoTitle: '深度访谈：美联储利率周期回顾',
      allChapters: [
        {
          title: 'Volker 时期紧缩与 Bretton Woods 体系',
          outline: ['Volker 冲击', 'Bretton Woods'],
        },
      ],
    });
    assert.equal(md.includes('官方元数据锁定专有名词'), false);
    assert.ok(md.includes('大纲提取候选专有名词'));
    assert.ok(md.includes('同音/近音误识别'));
    assert.ok(md.includes('绝不盲目照抄明显错拼'));
  });

  it('never falsely merges distinct real terms like Vite vs Vitest, OpenAI vs OpenAPI, or GitHub vs GitLab', () => {
    const terms = extractGlossaryTerms({
      videoTitle: 'Ecosystem Comparison',
      allChapters: [
        {
          title: 'OpenAI 与 OpenAPI 集成',
          outline: [
            'GitHub 与 GitLab 流水线',
            'Vite 与 Vitest 协作',
            'Vite+ 工具链',
            'Rust 与 Rest',
          ],
        },
      ],
    });
    for (const expected of [
      'OpenAI',
      'OpenAPI',
      'GitHub',
      'GitLab',
      'Vite',
      'Vitest',
      'Vite+',
      'Rust',
      'Rest',
    ]) {
      assert.ok(terms.includes(expected), `Distinct term must not be dropped: ${expected}`);
    }
  });
});

describe('Planner Harness: Topic & Pause-Aware Section Splitting', () => {
  it('snaps section boundary to a >=4s timestamp pause within ±18% window instead of mid-topic char cut', () => {
    const lines: TranscriptLine[] = [];
    let sec = 0;
    for (let i = 0; i < 60; i++) {
      // Insert a clear 8-second topic pause right before line 27 (45% mark, well inside ±18% of 50%)
      if (i === 27) sec += 8;
      else if (i > 0) sec += 2;
      lines.push({
        startSec: sec,
        text: `Continuous spoken clause number ${i} discussing economic trade flows without punctuation`,
      });
    }
    const sections = splitChapterLinesIntoSections(lines, 2, 10);
    assert.equal(sections.length, 2);
    assert.equal(
      sections[1].startSec,
      lines[27].startSec,
      `Expected split at 8s pause (line 27, ${lines[27].startSec}s), got ${sections[1].startSec}s`
    );
  });

  it('snaps section boundary to music/applause or >> speaker turn markers inside the local window', () => {
    const lines: TranscriptLine[] = Array.from({ length: 60 }, (_, i) => ({
      startSec: i * 2,
      text:
        i === 32
          ? '[applause]'
          : i === 33
            ? '>> Now let us welcome our next guest to discuss urban architecture'
            : `Regular ongoing speaker monologue line ${i} covering historical bridge engineering`,
    }));
    const sections = splitChapterLinesIntoSections(lines, 2, 6);
    assert.equal(sections.length, 2);
    assert.equal(
      sections[1].startSec,
      lines[33].startSec,
      `Expected split right after [applause] at speaker turn line 33 (${lines[33].startSec}s), got ${sections[1].startSec}s`
    );
  });

  it('prefers sentence ending over mid-sentence cut and falls back to balanced split when unpunctuated', () => {
    const punctuated: TranscriptLine[] = Array.from({ length: 40 }, (_, i) => ({
      startSec: i * 2,
      text:
        i === 18
          ? 'And that completes the first clinical trial phase.'
          : `continuing phrase segment ${i} without ending mark`,
    }));
    const splitPunc = splitChapterLinesIntoSections(punctuated, 2, 4);
    assert.equal(splitPunc[1].startSec, punctuated[19].startSec);

    const flat: TranscriptLine[] = Array.from({ length: 40 }, (_, i) => ({
      startSec: i * 2,
      text: `uniform unpunctuated caption token stream item ${String(i).padStart(2, '0')}`,
    }));
    const splitFlat = splitChapterLinesIntoSections(flat, 2, 0);
    assert.equal(splitFlat.length, 2);
    // Exact char-balanced fallback near midpoint (line 20)
    assert.ok(Math.abs(splitFlat[0].lines.length - 20) <= 1);
  });
});

describe('Planner Harness: Tiered Model Strategy & KV Cache Usage Extraction', () => {
  const sampleLines = makeSpeechRange(0, 1200, 15, 'Documentary lecture');
  const makeMockCaller =
    (seen: Array<{ stage: string; model: GeminiRewriteModel }>): PlannerModelCaller =>
    async ({ stage, model }) => {
      seen.push({ stage, model });
      return {
        rawJson: JSON.stringify({
          chapters: [
            {
              title: '核心主题',
              startSec: 0,
              endSec: 1200,
              summary: '完整讲解',
              outline: ['要点一'],
              suggestedMode: 'dual',
              recommendedMinutes: 30,
              densityReason: '信息密度适中',
            },
          ],
        }),
        keyTier: 'free',
        failoverFromFree: false,
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 0,
      };
    };

  it('uses flash-lite for Map and gemini-helium for Reduce / Single-Pass when unpinned', async () => {
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    process.env.GEMINI_PAID_API_KEY = 'test-paid-key-planner';
    try {
      const mapReduceSeen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
      const mrRes = await planVideoChapters(
        {
          lines: sampleLines,
          videoTitle: 'World History Documentary',
          durationSec: 1200,
          keyPolicy: 'free-first-fallback-paid',
          maxSinglePassChars: 1500,
          maxCharsPerChunk: 2200,
          recordUsageEnabled: false,
        },
        makeMockCaller(mapReduceSeen)
      );
      assert.equal(mrRes.strategy, 'map-reduce');
      assert.equal(mrRes.modelUsed, 'gemini-helium');
      assert.ok(
        mapReduceSeen
          .filter((c) => c.stage === 'map')
          .every((c) => c.model === 'gemini-3.5-flash-lite')
      );
      assert.equal(mapReduceSeen.find((c) => c.stage === 'reduce')?.model, 'gemini-helium');

      const spSeen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
      const spRes = await planVideoChapters(
        {
          lines: sampleLines.slice(0, 10),
          videoTitle: 'Short Lecture',
          durationSec: 300,
          keyPolicy: 'free-first-fallback-paid',
          recordUsageEnabled: false,
        },
        makeMockCaller(spSeen)
      );
      assert.equal(spRes.strategy, 'single-pass');
      assert.equal(spRes.modelUsed, 'gemini-helium');
      assert.equal(spSeen[0].model, 'gemini-helium');
    } finally {
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
    }
  });

  it('respects free-only policy (from option or config) and explicit model pins', async () => {
    await saveConfig({ geminiKeyPolicy: 'free-only' });
    const freeSeen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
    const freeRes = await planVideoChapters(
      {
        lines: sampleLines,
        videoTitle: 'Free-Only Policy Video',
        durationSec: 1200,
        maxSinglePassChars: 1500,
        maxCharsPerChunk: 2200,
        recordUsageEnabled: false,
      },
      makeMockCaller(freeSeen)
    );
    assert.equal(freeRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.ok(freeSeen.every((c) => c.model === 'gemini-3.5-flash-lite'));

    // Explicit pin overrides policy
    const pinnedSeen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
    const pinnedRes = await planVideoChapters(
      {
        lines: sampleLines,
        videoTitle: 'Explicitly Pinned Video',
        durationSec: 1200,
        model: 'gemini-helium',
        keyPolicy: 'free-only',
        maxSinglePassChars: 1500,
        maxCharsPerChunk: 2200,
        recordUsageEnabled: false,
      },
      makeMockCaller(pinnedSeen)
    );
    assert.equal(pinnedRes.modelUsed, 'gemini-helium');
    assert.ok(pinnedSeen.every((c) => c.model === 'gemini-helium'));
  });

  it('auto-falls back from gemini-helium to gemini-3.5-flash-lite on Reduce 429 without losing Map chunks, while keeping pinned helium strict', async () => {
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    process.env.GEMINI_PAID_API_KEY = 'test-paid-key-planner-429';
    try {
      const seen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
      const res = await planVideoChapters(
        {
          lines: sampleLines,
          videoTitle: 'Ultra-Long Reduce 429 Fallback Test',
          durationSec: 1200,
          keyPolicy: 'free-first-fallback-paid',
          maxSinglePassChars: 1500,
          maxCharsPerChunk: 2200,
          recordUsageEnabled: false,
        },
        async ({ stage, model }) => {
          seen.push({ stage, model });
          if (stage === 'reduce' && model === 'gemini-helium') {
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: quota exceeded'), {
              status: 429,
            });
          }
          return {
            rawJson: JSON.stringify({
              chapters: [
                {
                  title: '核心主题',
                  startSec: 0,
                  endSec: 1200,
                  summary: '完整讲解',
                  outline: ['要点一'],
                  suggestedMode: 'dual',
                  recommendedMinutes: 30,
                  densityReason: '信息密度适中',
                },
              ],
            }),
            keyTier: 'free',
            failoverFromFree: false,
            inputTokens: 1000,
            outputTokens: 200,
            cachedTokens: 0,
          };
        }
      );

      assert.equal(res.strategy, 'map-reduce');
      assert.equal(res.modelUsed, 'gemini-3.5-flash-lite');
      const mapCalls = seen.filter((c) => c.stage === 'map');
      assert.ok(mapCalls.length >= 2);
      assert.equal(
        mapCalls.length,
        res.chunkCount,
        'Map chunks must not be re-run after Reduce 429'
      );
      assert.deepEqual(
        seen.filter((c) => c.stage === 'reduce').map((c) => c.model),
        ['gemini-helium', 'gemini-3.5-flash-lite']
      );
    } finally {
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
    }

    // Pinned model: 'gemini-helium' must NOT silently downgrade on 429
    const pinnedSeen: Array<{ stage: string; model: GeminiRewriteModel }> = [];
    await assert.rejects(
      () =>
        planVideoChapters(
          {
            lines: sampleLines.slice(0, 10),
            videoTitle: 'Pinned Helium Strict 429 Test',
            durationSec: 300,
            model: 'gemini-helium',
            recordUsageEnabled: false,
          },
          async ({ stage, model }) => {
            pinnedSeen.push({ stage, model });
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
          }
        ),
      /429/
    );
    assert.deepEqual(
      pinnedSeen.map((c) => c.model),
      ['gemini-helium']
    );
  });

  it('extracts cachedTokens from scalar totals, modality breakdowns, and UsageMetadata aliases', () => {
    assert.deepEqual(
      extractInteractionUsage(
        { total_input_tokens: 12000, total_output_tokens: 800, total_cached_tokens: 9500 },
        'in',
        'out'
      ),
      { inputTokens: 12000, outputTokens: 800, cachedTokens: 9500 }
    );

    // Modality breakdown fallback when scalar total_cached_tokens is missing or 0
    assert.deepEqual(
      extractInteractionUsage(
        {
          total_input_tokens: 15000,
          total_output_tokens: 900,
          total_cached_tokens: 0,
          cached_tokens_by_modality: [{ tokens: 6000 }, { tokens: 2400 }],
        },
        'in',
        'out'
      ),
      { inputTokens: 15000, outputTokens: 900, cachedTokens: 8400 }
    );

    // UsageMetadata camelCase fallback
    assert.deepEqual(
      extractInteractionUsage(
        { promptTokenCount: 10000, candidatesTokenCount: 500, cachedContentTokenCount: 7200 },
        'in',
        'out'
      ),
      { inputTokens: 10000, outputTokens: 500, cachedTokens: 7200 }
    );

    // Helium thinking tokens reported separately outside total_output_tokens are included in billed outputTokens
    assert.deepEqual(
      extractInteractionUsage(
        {
          total_input_tokens: 8169,
          total_output_tokens: 1200,
          total_thought_tokens: 540,
          total_cached_tokens: 6112,
        },
        'in',
        'out'
      ),
      { inputTokens: 8169, outputTokens: 1740, cachedTokens: 6112 }
    );
  });
});
