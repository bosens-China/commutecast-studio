import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.ts';
import { resolveDefaultRewriteModel } from './config.ts';
import { closeDb } from './db/database.ts';
import {
  getChapterById,
  replaceProjectChapters,
  updateChapterState,
  upsertSourceProject,
} from './db/projectsRepo.ts';
import { hasPrematureClosing } from './longVideo/chapterContinuity.ts';
import {
  type PlanChaptersResult,
  type PlannerModelCaller,
  planVideoChapters,
} from './longVideo/chapterPlanner.ts';
import { formatChapterDisplayTitle, syncChapterOnTaskCancel } from './longVideo/chapterQueue.ts';
import { mergeChapterSections, splitOverlongSegments } from './longVideo/chapterPrompts.ts';
import {
  type ChapterOutlineEntry,
  type ChapterWriterCaller,
  writeChapterScript,
} from './longVideo/chapterWriter.ts';
import { estimateSpeakerCount } from './windowing.ts';
import {
  DEFAULT_SPEECH_PACING,
  getSpeechRateCharsPerMin,
  resolveAdaptiveChapterBudget,
  resolveSpeechPacingProfile,
} from './longVideo/durationBudget.ts';
import {
  buildGlossaryLockMarkdown,
  extractGlossaryTerms,
  extractOutlineEntities,
} from './longVideo/glossaryExtractor.ts';
import {
  buildPlannerSystemInstruction,
  fillChapterTimelineGaps,
  normalizeChapters,
} from './longVideo/plannerNormalize.ts';
import { generateSingleChapterSync } from './longVideo/projectService.ts';
import {
  buildTimestampedTranscript,
  formatTimeRange,
  sliceTranscriptByTimeRange,
  splitChapterLinesIntoSections,
  splitLinesIntoPlanChunks,
} from './longVideo/transcriptSlice.ts';
import { batchQueue } from './queue.ts';
import { type RewriteDraft, validateRewriteDraft } from './scriptValidator.ts';
import type { SourceProjectDetail, TranscriptLine } from './types.ts';
import { getUsageSummary } from './usage.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-longvideo-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  closeDb(tempHome);
  batchQueue.resetLoadedCache();
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  await fs.rm(tempHome, { recursive: true, force: true });
});

function makeLongConferenceLines(totalMinutes = 600, stepSec = 15): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const totalSec = totalMinutes * 60;
  for (let sec = 0; sec <= totalSec; sec += stepSec) {
    const hour = Math.floor(sec / 3600);
    const text =
      sec % 900 === 0
        ? `[music] Heat. Intermission music at hour ${hour} minute ${Math.floor((sec % 3600) / 60)}`
        : `Talk segment at hour ${hour} second ${sec}: Rolldown and Oxc improve Vite build speed dramatically across large monorepos.`;
    lines.push({ startSec: sec, text });
  }
  return lines;
}

function makeDistinctParagraph(seed: number): string {
  const topics = [
    '尤雨溪在开场提到 Vite+ 把开发服务器、打包、测试和代码检查整合进了统一命令行入口，省去了团队反复折腾十几个配置文件的精力消耗，大幅降低项目冷启动门槛；更重要的是它为多仓库协作提供了开箱即用的一致规范，新人克隆代码五分钟就能跑通全套本地验证并直接产出生产构建包。',
    '为什么以前前端仓库越大越卡顿？核心症结在于开发环境和生产环境各自运行不同的模块解析器和转换流水线，导致缓存无法共享且插件钩子行为常常出现细微偏差；每次上线前都得提心吊胆排查环境差异，无形中拖慢了整个研发迭代的节奏，连带着测试覆盖率也很难稳定提升。',
    'Rolldown 选择用 Rust 重写底层打包内核，同时刻意保持与 Rollup 插件接口高度兼容，这样社区里积累多年的上千款插件无需推倒重来就能直接享受原生编译速度；对存量工程而言，这相当于原地换了一台涡轮增压发动机却不用改动底盘结构，迁移成本几乎可以忽略不计。',
    '在语法解析与代码规范检查层面，Oxc 通过连续内存池布局减少垃圾回收停顿，让一次包含数万个源码文件的静态扫描从几十秒缩短到不到一秒，体验像翻书一样顺滑；后台编辑器保存时再也不会卡死补全提示，代码审查反馈几乎瞬间弹出，大团队协作体验焕然一新。',
    '对于普通前端工程师来说，最直观的收益并不是跑分数字好看，而是每次保存文件、切换分支或者运行单元测试时，思路不再被漫长的终端进度条硬生生打断；专注心流得以完整保持，一天下来能把更多精力放在打磨真正有价值的产品交互与架构演进上。',
    '进入到 AI 编程助手高频修改代码的时代，工具链延迟的影响会被放大十倍：代理每分钟要跑几十轮构建和校验，只要单次反馈慢三秒，整条自动化流水线就会卡死；高速构建器不再只是锦上添花，而是决定智能体自主排错效率与成本上限的关键基础设施。',
    '现场分享还展示了大型企业单仓迁移的真实案例，过去完整发布一次需要泡杯咖啡等十来分钟，切到新工具链以后几乎眨眼就能看到产物，持续集成账单也同步瘦身；运维团队反馈并发流水线排队时间骤降，高峰期发布窗口不再堵塞，回滚演练也变得轻松自如。',
    '谈到生态协作时，演讲者特别强调标准化契约的重要性：只有把构建图谱、源码映射和错误诊断格式统一起来，上游框架和下游云部署平台才能无缝衔接不踩坑；社区作者也能把省下来的适配时间投入到探索新的渲染架构与边缘计算能力，形成正向飞轮。',
    '很多听众会担心底层换了 Rust 以后调试变得困难，实际上团队把可观测性放到了头等位置，提供了清晰的模块依赖追踪与性能火焰图导出，定位瓶颈反而比过去更容易；遇到慢插件时工具会直接点出耗时占比最高的钩子函数，排查省心不少，新手也能快速上手。',
    '回顾这一整段技术演进路线，其实主线非常清晰：把琐碎的工具链税彻底削平，让开发者和编程助手都能把注意力放回产品逻辑与用户体验本身，而不是跟构建脚本搏斗；这种务实的工程审美正是前端生态能够持续焕发活力的核心原因，也是长期竞争力的源泉。',
    '从内存占用维度观察，新架构在解析抽象语法树时尽量复用只读切片而不做多余字符串拷贝，使得笔记本电脑同时开着浏览器和编辑器也不会轻易触发风扇狂转；哪怕在普通轻薄本上处理超大型项目，续航与散热表现依然稳如泰山，外出办公毫无焦虑。',
    '再看插件生态的平滑过渡策略，官方并没有一刀切放弃 JavaScript 钩子，而是把高频热路径下沉到原生层，低频自定义逻辑继续留在脚本层按需回调；这样既榨干了多核并行算力，又保留了前端社区最珍贵的灵活扩展传统，让两代生态平稳交接。',
  ];
  return topics[seed % topics.length];
}

function makeValidChapterDraft(index: number, title: string, timeRange: string): RewriteDraft {
  return {
    title: `ViteConf 2026 第${index}章：${title}`,
    mode: 'dual',
    modeReason: '技术演讲概念密集，采用双人对谈一问一答更适合通勤收听',
    cast: [
      { role: '主播', voiceId: '白桦', persona: '沉稳清晰，擅长搭结构' },
      { role: '搭档', voiceId: '冰糖', persona: '轻快好奇，擅长替听众追问' },
    ],
    chapters: [
      {
        id: `chapter-${index}`,
        index,
        title,
        timeRange,
        format: '双人对谈',
        outline: ['Rolldown 统一构建链路', 'Oxc 极速语法解析与检查'],
        segments: [
          { id: 's1', speaker: '主播', style: '沉稳开场', text: makeDistinctParagraph(0) },
          { id: 's2', speaker: '搭档', style: '明快追问', text: makeDistinctParagraph(1) },
          { id: 's3', speaker: '主播', style: '干货拆解', text: makeDistinctParagraph(2) },
          { id: 's4', speaker: '搭档', style: '生活类比', text: makeDistinctParagraph(3) },
          { id: 's5', speaker: '主播', style: '深入案例', text: makeDistinctParagraph(4) },
          { id: 's6', speaker: '搭档', style: '自然回顾', text: makeDistinctParagraph(5) },
          { id: 's7', speaker: '主播', style: '细节延伸', text: makeDistinctParagraph(6) },
          { id: 's8', speaker: '搭档', style: '实测对比', text: makeDistinctParagraph(7) },
          { id: 's9', speaker: '主播', style: '原理拆解', text: makeDistinctParagraph(8) },
          { id: 's10', speaker: '搭档', style: '实战经验', text: makeDistinctParagraph(9) },
          { id: 's11', speaker: '主播', style: '内存对比', text: makeDistinctParagraph(10) },
          { id: 's12', speaker: '搭档', style: '生态过渡', text: makeDistinctParagraph(11) },
          {
            id: 's13',
            speaker: '主播',
            style: '实测数据',
            text: '再补一组真实工程团队给出的基准对照：一个包含三千个 TypeScript 组件的后台管理平台，过去全量生产构建平均耗时七十八秒，切换到新工具链后压缩到六秒左右，热模块替换响应稳定在三十毫秒以内，开发体验提升立竿见影。',
          },
          {
            id: 's14',
            speaker: '搭档',
            style: '自然收束',
            text: '听完这一整圈拆解心里踏实多了：不管是个人全栈项目还是百人协作单仓，只要底层解析、打包与检查共用同一套高速引擎，工具链就能真正退居幕后成为隐形助手，让开发者专心把好产品做扎实。',
          },
        ],
      },
    ],
  };
}

describe('Lossless Timestamped Transcript Slicing & Chunking', () => {
  it('preserves 100% of spoken words without destructive regex cleaning (including [music] / Heat.)', () => {
    const lines: TranscriptLine[] = [
      { startSec: 0, text: '[music] Heat. Welcome to ViteConf 2026!' },
      { startSec: 5, text: 'Evan You takes the stage to introduce Vite+.' },
      { startSec: 20, text: 'Rolldown unifies dev and production bundling.' },
      { startSec: 45, text: 'Oxc brings Rust-speed linting and formatting.' },
    ];

    const anchored = buildTimestampedTranscript(lines, { anchorIntervalSec: 15 });
    for (const line of lines) {
      assert.ok(anchored.includes(line.text), `Transcript must losslessly preserve: ${line.text}`);
    }
    assert.ok(anchored.includes('[00:00:00]'));
    assert.ok(anchored.includes('[00:00:20]'));
    assert.ok(anchored.includes('[00:00:45]'));
  });

  it('slices exact [startSec - paddingSec, endSec + paddingSec] with fallback when sparse', () => {
    const lines: TranscriptLine[] = [
      { startSec: 0, text: 'Opening intro at zero.' },
      { startSec: 100, text: 'Before chapter at 100s.' },
      { startSec: 280, text: 'Padding lead-in at 280s.' },
      { startSec: 320, text: 'Core chapter content at 320s.' },
      { startSec: 615, text: 'Padding tail at 615s.' },
      { startSec: 900, text: 'Far later talk at 900s.' },
    ];

    const slice = sliceTranscriptByTimeRange(lines, 300, 600, 30);
    assert.ok(slice.timestampedText.includes('Padding lead-in at 280s.'));
    assert.ok(slice.timestampedText.includes('Core chapter content at 320s.'));
    assert.ok(slice.timestampedText.includes('Padding tail at 615s.'));
    assert.ok(!slice.timestampedText.includes('Opening intro at zero.'));
    assert.ok(!slice.timestampedText.includes('Far later talk at 900s.'));

    // Sparse gap fallback
    const sparse = sliceTranscriptByTimeRange(lines, 1500, 1600, 30);
    assert.ok(sparse.lines.length > 0, 'Empty range must fall back to nearest transcript lines');
  });

  it('splits 10h transcript into time-ordered overlapping chunks covering all 10 hours', () => {
    const lines = makeLongConferenceLines(600, 15);
    const chunks = splitLinesIntoPlanChunks(lines, 60_000, 60);

    assert.ok(chunks.length >= 4, `Expected >= 4 chunks for 10h video, got ${chunks.length}`);
    assert.equal(chunks[0].startSec, 0);
    assert.equal(chunks[chunks.length - 1].endSec, 600 * 60);

    for (let i = 1; i < chunks.length; i++) {
      assert.ok(
        chunks[i].startSec <= chunks[i - 1].endSec,
        'Adjacent plan chunks must overlap so boundary talks are not split blind'
      );
      assert.ok(
        chunks[i].endSec > chunks[i - 1].endSec,
        'Plan chunks must advance monotonically through the timeline'
      );
    }
  });
});

describe('Multi-Stage Map-Reduce Chapter Planner Agent', () => {
  it('runs Map-Reduce on ultra-long transcripts, deduplicates boundaries, and records real usage', async () => {
    const lines = makeLongConferenceLines(600, 30);
    const stagesSeen: string[] = [];

    const mockCaller: PlannerModelCaller = async ({ stage, chunkIndex }) => {
      stagesSeen.push(stage);
      if (stage === 'map') {
        const idx = chunkIndex ?? 0;
        const start = idx * 12_000;
        const mid = start + 6_000;
        const end = Math.min(36_000, start + 12_200); // intentional overlap with next chunk
        return {
          rawJson: JSON.stringify({
            chapters: [
              {
                title: `第 ${idx + 1} 阶段主题 A`,
                startSec: start,
                endSec: Math.min(36_000, mid),
                summary: `覆盖 ${formatTimeRange(start, mid)}`,
                outline: ['核心议题 A'],
                suggestedMode: 'dual',
                estimatedMinutes: 20,
              },
              {
                title: `跨段演讲 #${idx + 1}`,
                startSec: Math.min(35_900, mid),
                endSec: end,
                summary: `跨分段演讲 ${formatTimeRange(mid, end)}`,
                outline: ['边界演讲要点'],
                suggestedMode: 'solo',
                estimatedMinutes: 20,
              },
            ],
          }),
          keyTier: 'free',
          failoverFromFree: false,
          inputTokens: 15_000,
          outputTokens: 600,
          cachedTokens: 4_000,
        };
      }

      // Reduce stage returns overlapping boundary entries to test deterministic dedup + monotonic guard
      return {
        rawJson: JSON.stringify({
          chapters: [
            {
              title: '开场：Agent 时代的开发工具',
              startSec: 0,
              endSec: 7200,
              summary: '尤雨溪开场分享',
              outline: ['Vite+', '统一工具链'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '开场重复边界项',
              startSec: 600,
              endSec: 7000,
              summary: '高度重叠边界项应被合并去重',
              outline: ['重复边界要点'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '中场：Rolldown 与 Oxc 深度演进',
              startSec: 7180,
              endSec: 21600,
              summary: '中场深度技术剖析',
              outline: ['Rolldown 架构', 'Oxc 生态'],
              suggestedMode: 'dual',
              estimatedMinutes: 20,
            },
            {
              title: '收官：社区框架与全栈生态',
              startSec: 21600,
              endSec: 36000,
              summary: '尾声与全栈框架进展',
              outline: ['Nuxt / Remix / Astro'],
              suggestedMode: 'solo',
              estimatedMinutes: 20,
            },
          ],
        }),
        keyTier: 'free',
        failoverFromFree: false,
        inputTokens: 8_000,
        outputTokens: 900,
        cachedTokens: 2_500,
      };
    };

    const result: PlanChaptersResult = await planVideoChapters(
      {
        lines,
        videoTitle: 'ViteConf 2026 Live',
        durationSec: 36_000,
        targetChapterMinutes: 20,
        maxSinglePassChars: 40_000,
        maxCharsPerChunk: 35_000,
        recordUsageEnabled: true,
      },
      mockCaller
    );

    assert.equal(result.strategy, 'map-reduce');
    assert.ok(result.chunkCount >= 3);
    assert.equal(stagesSeen[stagesSeen.length - 1], 'reduce');
    assert.equal(result.chapters.length, 3, 'Highly overlapping duplicate chapter must be merged');

    // Verify full 0..36000 coverage and strict monotonicity
    assert.equal(result.chapters[0].startSec, 0);
    assert.equal(result.chapters[result.chapters.length - 1].endSec, 36_000);
    for (let i = 1; i < result.chapters.length; i++) {
      assert.ok(
        result.chapters[i].startSec >= result.chapters[i - 1].endSec,
        'Final chapters must be strictly monotonic and non-overlapping'
      );
      assert.ok(result.chapters[i].endSec > result.chapters[i].startSec);
    }

    // Verify real cachedTokens aggregated
    assert.ok(result.usage.cachedTokens >= 6_500);
    assert.ok(result.usage.inputTokens >= 30_000);
    const usageSummary = await getUsageSummary('all');
    assert.ok(usageSummary.totalCalls >= result.chunkCount + 1);
  });
});

describe('Chapter Writer Agent (Gemini Implicit KV Cache & Self-Healing)', () => {
  it('keeps static prefix byte-for-byte identical across chapters & repair turns, and captures real cachedTokens', async () => {
    const lines = makeLongConferenceLines(180, 15);
    const allChapters: ChapterOutlineEntry[] = [
      {
        index: 1,
        title: '开场：Vite+ 与 Agent 工具链',
        startSec: 0,
        endSec: 600,
        timeRange: '00:00:00 - 00:10:00',
        summary: '开场主题演讲',
        outline: ['Vite 周下载量突破', '统一工具链'],
        suggestedMode: 'dual',
      },
      {
        index: 2,
        title: 'Rolldown 底层架构拆解',
        startSec: 600,
        endSec: 1200,
        timeRange: '00:10:00 - 00:20:00',
        summary: 'Rust 构建器深度剖析',
        outline: ['兼容 Rollup 插件', '极速打包'],
        suggestedMode: 'dual',
      },
    ];

    const capturedSystem: string[] = [];
    const capturedInputs: string[] = [];
    let ch2Calls = 0;

    const ch1Caller: ChapterWriterCaller = async ({ systemInstruction, input }) => {
      capturedSystem.push(systemInstruction);
      capturedInputs.push(input);
      return {
        rawJson: JSON.stringify(
          makeValidChapterDraft(1, allChapters[0].title, allChapters[0].timeRange)
        ),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 18_500,
        outputTokens: 2_400,
        cachedTokens: 0,
      };
    };

    const ch2Caller: ChapterWriterCaller = async ({ systemInstruction, input }) => {
      ch2Calls += 1;
      capturedSystem.push(systemInstruction);
      capturedInputs.push(input);
      if (ch2Calls === 1) {
        const dirty = makeValidChapterDraft(2, allChapters[1].title, allChapters[1].timeRange);
        dirty.chapters[0].segments[0].text = '看屏幕左边，这是 **加粗** 演示。';
        return {
          rawJson: JSON.stringify(dirty),
          keyTier: 'paid',
          failoverFromFree: false,
          inputTokens: 19_200,
          outputTokens: 2_100,
          cachedTokens: 11_800,
        };
      }
      return {
        rawJson: JSON.stringify(
          makeValidChapterDraft(2, allChapters[1].title, allChapters[1].timeRange)
        ),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 21_500,
        outputTokens: 2_300,
        cachedTokens: 18_900,
      };
    };

    const res1 = await writeChapterScript(
      {
        lines,
        videoTitle: 'ViteConf 2026',
        videoDescription: 'Official ViteConf 2026 full conference stream.',
        allChapters,
        targetChapter: allChapters[0],
        targetChapterMinutes: 10,
        ttsEngine: 'gemini',
        recordUsageEnabled: true,
      },
      ch1Caller
    );

    const res2 = await writeChapterScript(
      {
        lines,
        videoTitle: 'ViteConf 2026',
        videoDescription: 'Official ViteConf 2026 full conference stream.',
        allChapters,
        targetChapter: allChapters[1],
        targetChapterMinutes: 10,
        ttsEngine: 'gemini',
        recordUsageEnabled: true,
      },
      ch2Caller
    );

    assert.equal(
      res1.qualityReport.passed,
      true,
      JSON.stringify(res1.qualityReport.remainingIssues)
    );
    assert.equal(
      res2.qualityReport.passed,
      true,
      JSON.stringify(res2.qualityReport.remainingIssues)
    );
    assert.equal(res2.qualityReport.attempts, 2);
    assert.equal(res2.usage.cachedTokens, 11_800 + 18_900);

    // 1. systemInstruction must be 100% byte-for-byte identical across Ch1, Ch2 Turn 1, and Ch2 Turn 2
    assert.equal(capturedSystem[0], capturedSystem[1]);
    assert.equal(capturedSystem[1], capturedSystem[2]);

    // 2. Static project prefix at the very top of `input` must be byte-for-byte identical across Ch1 & Ch2
    const marker = '## 当前目标章节任务（仅本段随章节变化）';
    const prefix1 = capturedInputs[0].slice(0, capturedInputs[0].indexOf(marker));
    const prefix2 = capturedInputs[1].slice(0, capturedInputs[1].indexOf(marker));
    assert.ok(prefix1.length > 200, 'Static prefix must be non-empty');
    assert.equal(prefix1, prefix2, 'Static project prefix must match byte-for-byte for KV Cache');

    // 3. On repair turn (Ch2 Turn 2), Turn 1's ENTIRE input must remain an exact prefix so slice hits KV Cache!
    assert.ok(
      capturedInputs[2].startsWith(capturedInputs[1]),
      'Repair turn must strictly append after Turn 1 input so prefix + chapter slice hit KV Cache'
    );

    // 4. Each chapter only receives its own time slice (Ch1 does NOT get hour 1, Ch2 does NOT get second 150)
    assert.ok(capturedInputs[0].includes('hour 0 second 300:'));
    assert.ok(!capturedInputs[0].includes('hour 1 second 3600:'));
    assert.ok(capturedInputs[1].includes('hour 0 second 915:'));
    assert.ok(!capturedInputs[1].includes('hour 0 second 150:'));

    // 5. Real cachedTokens are persisted to SQLite usage_logs and reflected in UsageSummary
    const summary = await getUsageSummary('all');
    assert.ok(
      summary.totalCachedTokens >= 30_700,
      `Expected cachedTokens >= 30700, got ${summary.totalCachedTokens}`
    );
    assert.ok(summary.cacheSavedCostCny > 0, 'Expected non-zero KV Cache savings in CNY');
  });

  it('writes 30-45 min chapters via N>=3 sequential sections (>=9,000 chars), preserves KV cache prefix, and auto-repairs short/repeated-intro sections', async () => {
    const lines = makeLongConferenceLines(120, 15);
    const allChapters: ChapterOutlineEntry[] = [
      {
        index: 1,
        title: 'ViteConf 2026 核心工具链：Vite+、Rolldown 与 Oxc 深度专场',
        startSec: 0,
        endSec: 4800,
        timeRange: '00:00:00 - 01:20:00',
        summary: '合并 3 场核心底层演讲',
        outline: ['Vite+ 统一流水线', 'Rolldown Rust 构建器', 'Oxc 极速语法分析'],
        suggestedMode: 'dual',
        recommendedMinutes: 42,
        densityReason: '覆盖 80 分钟高密度架构演讲，适合 42 分钟深度拆解',
      },
    ];

    const sectionSubjects = [
      [
        'Vite+ 命令行整合',
        '脚手架零配置启动',
        '共享依赖缓存图',
        '热更新毫秒响应',
        '工作区脚本编排',
        '多包版本联动',
        '插件契约标准化',
        '错误栈精准定位',
        '环境变量隔离',
        '跨平台路径兼容',
        '本地代理转发',
        '静态资源哈希',
        '条件导出解析',
        '按需编译优化',
        '源码映射懒加载',
        '测试运行器集成',
        '格式化校验器',
        '增量类型检查',
      ],
      [
        'Rolldown 原生打包',
        'Rust 并发扫描',
        '兼容 Rollup 生态',
        '摇树死代码剔除',
        '公共块代码分割',
        '动态导入预加载',
        '循环依赖排错',
        '作用域提升压缩',
        '符号表去重瘦身',
        '原生零拷贝压缩',
        '源图拼接节流',
        '多入口库打包',
        '外部依赖白名单',
        '构建产物分析',
        '持续集成提速',
        '跨分支缓存命中',
        '增量重打包路径',
        '大单仓迁移实测',
      ],
      [
        'Oxc 词法语法解析',
        '竞技场内存池',
        '语义作用域绑定',
        '静态规范秒级扫',
        '安全自动修复',
        '导入顺序规整',
        '闲置导出清理',
        '复杂泛型解析',
        '新提案装饰器',
        '常量折叠优化',
        '友好诊断提示',
        '编辑器保存反馈',
        '团队规则集分发',
        '存量仓库渐进接',
        '自定义规则接口',
        '千人团队落地',
        '审查耗时下降',
        '规范零心智负担',
      ],
      [
        '全栈框架新底座',
        '流式水合渲染',
        '边缘节点瘦身',
        '岛屿按需激活',
        '路由数据预取',
        '多云部署适配',
        '编程代理验证',
        '自动排错闭环',
        '并行分片测试',
        '浏览器交互测',
        '快照防抖机制',
        '极速覆盖汇总',
        '插件迁移实操',
        '开源协作治理',
        '语义版本承诺',
        '长期演进路线',
        '企业稳定压测',
        '全章升级收官',
      ],
    ];
    const secClauses = [
      {
        a: [
          '开场先聊',
          '紧接着看',
          '顺手拆解',
          '换个角度讲',
          '值得留意',
          '现场演示了',
          '很多人关心',
          '实测聚焦在',
          '团队重点推',
          '具体落地看',
          '从脚手架看',
          '工作流里谈',
          '再补一处',
          '日常开发提',
          '对比旧版看',
          '新人上手提',
          '协作规范聊',
          '本段先看',
        ],
        b: [
          '把冷启动压到毫秒',
          '省去十几个配置文件',
          '统一命令行子入口',
          '跨平台路径零坑位',
          '共享依赖缓存图谱',
          '热替换几乎无感知',
          '错误栈直指源码行',
          '环境变量自动隔离',
          '多包版本一键联动',
          '代理转发稳如磐石',
          '静态资源自动哈希',
          '按需编译不拖后腿',
          '源码映射懒加载快',
          '单测入口无缝合并',
          '格式化秒级全校验',
          '类型检查增量复用',
          '插件契约清晰透明',
          '开发预览顺滑如飞',
        ],
        c: [
          '彻底告别繁琐折腾。',
          '写代码心流不再中断。',
          '小团队也能轻松驾驭。',
          '上线前心里踏实多了。',
          '新人五分钟就能跑通。',
          '日常切分支毫不发怵。',
          '笔记本风扇安静不少。',
          '配置心智税大幅下降。',
          '协作默契度明显提高。',
          '维护老仓库省心许多。',
          '本地和线上行为对齐。',
          '重复脚本终于能删了。',
          '迭代节奏轻快了一截。',
          '再也不用半夜查暗坑。',
          '工程底座一下子稳了。',
          '排查耗时砍掉大半。',
          '整体研发体感拉满。',
          '这部分干货很扎实。',
        ],
      },
      {
        a: [
          '转入打包内核',
          '原生引擎里',
          '多线程扫描时',
          '剖析依赖树',
          '聊到摇树优化',
          '看代码分割',
          '动态导入层面',
          '循环依赖排错',
          '作用域提升后',
          '符号表去重时',
          '原生压缩阶段',
          '源图拼接环节',
          '库模式打包看',
          '外部依赖声明',
          '产物分析报告',
          '持续集成跑分',
          '跨分支缓存看',
          '大单仓迁移里',
        ],
        b: [
          '原生并发吃满多核',
          '兼容上千款旧插件',
          '死代码剔除更彻底',
          '公共块拆分更均衡',
          '预加载提示更精准',
          '拓扑告警一眼看懂',
          '产物体积再瘦一圈',
          '零拷贝输出省内存',
          '流式拼接不爆峰值',
          '多入口构建不打架',
          '白名单排除更干脆',
          '瓶颈模块直接标红',
          '流水线排队全消失',
          '热路径缓存高命中',
          '增量重打包如闪电',
          '千级组件几秒出包',
          '回滚演练从容不迫',
          '灰度切换零事故率',
        ],
        c: [
          '构建账单直接瘦身。',
          '再也不用泡咖啡干等。',
          '存量工程迁移很丝滑。',
          '发布窗口再也不堵塞。',
          '原生提速肉眼可见。',
          '性能毛刺被逐个拔除。',
          '老插件生态完美保留。',
          '大仓库终于轻装上阵。',
          '底层架构换血很成功。',
          '算力利用率大幅跃升。',
          '运维反馈压力骤减。',
          '工程效率迈上新台阶。',
          '打包不再是研发瓶颈。',
          '多核机器价值全释放。',
          '交付节奏变得很从容。',
          '线上产物健康度提升。',
          '内核演进路线很清晰。',
          '这波底层红利很硬核。',
        ],
      },
      {
        a: [
          '进入解析层',
          '词法扫描阶段',
          '语法树构造时',
          '内存布局设计',
          '语义绑定层面',
          '静态规范检查',
          '自动修复引擎',
          '导入排序工具',
          '未使用导出查',
          '泛型解析路径',
          '装饰器转换里',
          '常量折叠阶段',
          '诊断提示卡片',
          '编辑器联动看',
          '规则集分发时',
          '渐进式接入中',
          '自定义插件口',
          '千人团队实践',
        ],
        b: [
          '连续内存池免停顿',
          '万级文件不到一秒',
          '只读切片零多余拷',
          '作用域分析极精准',
          '安全重写不误伤逻辑',
          '一键规整全仓导入',
          '僵尸代码精准清扫',
          '复杂类型毫不卡壳',
          '新语法提案抢先支',
          '编译期提前算定值',
          '报错位置精确到列',
          '保存即刻弹出建议',
          '全员统一规范无争议',
          '老项目按目录接入',
          '团队私有规则好写',
          '审查等待砍掉九成',
          '低级失误提交前拦',
          '垃圾回收抖动归零',
        ],
        c: [
          '编辑器体验焕然一新。',
          '代码评审更聚焦业务。',
          '规范落地再无阻力。',
          '轻薄本也能安静扫全仓。',
          '静态检查从累赘变助力。',
          '团队质量底线稳步抬高。',
          '重构大模块更有底气。',
          '新手也能写出整洁代码。',
          '排查语法怪病省时省力。',
          '持续检查开销几乎为零。',
          '内存占用曲线稳如直线。',
          '工程洁癖患者狂喜。',
          '再也不怕海量历史文件。',
          '工具隐形化做得极好。',
          '研发心智负担显著减轻。',
          '这层地基打得非常牢。',
          '开源社区口碑爆棚。',
          '解析速度刷新认知。',
        ],
      },
      {
        a: [
          '看全栈框架',
          '服务端渲染里',
          '边缘节点部署',
          '岛屿交互架构',
          '路由预取机制',
          '多云适配层面',
          '编程代理协作',
          '自动排错闭环',
          '并行分片测试',
          '真实浏览器测',
          '快照稳定性上',
          '覆盖率汇总时',
          '插件作者视角',
          '开源治理机制',
          '版本演进承诺',
          '长期生态蓝图',
          '企业压测实录',
          '回到整章主线',
        ],
        b: [
          '流式水合首屏飞快',
          '冷启动体积极度精简',
          '按需激活省掉冗余脚本',
          '数据加载与渲染并行',
          '一套产物跑遍主流云',
          '高频编译验证不卡死',
          '代理自检闭环提速十倍',
          '千条断言并发瞬间完',
          '真实交互复现零偏差',
          '防抖机制稳住快照集',
          '增量覆盖报告实时出',
          '钩子迁移指南极清晰',
          '透明协作凝聚全球贡献',
          '语义化升级绝不背刺',
          '上下游框架同步演进',
          '高峰流量压测稳如山',
          '开发者专注产品创新',
          '基础设施彻底隐形可靠',
        ],
        c: [
          '全栈开发门槛明显降低。',
          '智能体时代工具定胜负。',
          '边缘计算成本同步下行。',
          '测试反馈快到像呼吸。',
          '生态飞轮正加速转动。',
          '大厂求稳团队敢放心上。',
          '开源协作展现持久活力。',
          '务实工程审美最打动人。',
          '用户体感流畅度飙升。',
          '自动化研发进入新阶段。',
          '跨框架适配不再痛苦。',
          '长远技术债提前化解。',
          '从个人到企业全面受益。',
          '前端基建迈入成熟期。',
          '这套演进逻辑环环相扣。',
          '落地价值远超跑分本身。',
          '听完让人对未来很期待。',
          '整个工具链升级闭环了。',
        ],
      },
    ];
    const makeRichSectionDraft = (
      sectionIdx: number,
      opts?: { short?: boolean; repeatOpening?: boolean }
    ): RewriteDraft => {
      const subjects = sectionSubjects[(sectionIdx - 1) % sectionSubjects.length];
      const bank = secClauses[(sectionIdx - 1) % secClauses.length];
      const segs = opts?.short
        ? [
            { id: 's1', speaker: '主播', style: '自然衔接', text: '这节咱们简短提一下构建提速。' },
            { id: 's2', speaker: '搭档', style: '简短回应', text: '好的，继续往下看。' },
          ]
        : subjects.map((subject, i) => {
            const p = (i * 5 + 3) % 18;
            const q = (i * 7 + 11) % 18;
            const r = (i * 11 + 2) % 18;
            const s = (i * 13 + 5) % 18;
            const roleAction =
              i % 2 === 0
                ? `${bank.a[i]}「${subject}」：编号 D${sectionIdx}-${i + 1} 样本里${bank.b[i]}，把原本 ${22 + sectionIdx * 8 + i} 秒等待压到 ${10 + i * 3} 毫秒；联动「${subjects[p]}」做到${bank.b[q]}，结合「${subjects[s]}」的实操观察，${bank.c[i]}${bank.c[r]}此外 ${bank.a[s]} 阶段也证实${bank.b[r]}，${bank.c[s]}`
                : `${bank.c[p]}聊到「${subject}」，模块 M${sectionIdx}-${i + 1} 怎样兼顾「${subjects[q]}」与「${subjects[s]}」？关键做法是${bank.b[i]}，并在 ${15 + sectionIdx * 6 + i} 组并发压测下稳稳实现${bank.b[r]}，${bank.a[i]}时${bank.c[i]}${bank.a[q]}环节还能同步${bank.b[p]}，${bank.c[r]}`;
            const text =
              i === 0 && opts?.repeatOpening
                ? `大家好，欢迎收听今天的播客！${roleAction}`
                : roleAction;
            return {
              id: `s-${sectionIdx}-${i + 1}`,
              speaker: i % 2 === 0 ? '主播' : '搭档',
              style: i === 0 ? (sectionIdx === 1 ? '沉稳开场' : '自然衔接') : '深入拆解',
              text: text.slice(0, 220),
            };
          });
      return {
        title: 'ViteConf 2026 工具链深度专场',
        mode: 'dual',
        modeReason: '高密度底层技术演讲适合双人一问一答拆解',
        cast: [
          { role: '主播', voiceId: 'Kore', persona: '沉稳架构师' },
          { role: '搭档', voiceId: 'Puck', persona: '好奇前端工程师' },
        ],
        chapters: [
          {
            id: 'chapter-1',
            index: 1,
            title: allChapters[0].title,
            timeRange: allChapters[0].timeRange,
            format: '双人深度对谈',
            outline: [`第${sectionIdx}节核心技术拆解`, `第${sectionIdx}节性能实测对比`],
            segments: segs,
          },
        ],
      };
    };

    const capturedSystems: string[] = [];
    const capturedInputs: string[] = [];
    const progressMessages: string[] = [];
    const sectionAttemptCounts = new Map<number, number>();

    const multiCaller: ChapterWriterCaller = async ({ systemInstruction, input }) => {
      capturedSystems.push(systemInstruction);
      capturedInputs.push(input);
      const match = /当前为第 (\d+) \/ (\d+) 节/.exec(input);
      const sectionIdx = match ? Number(match[1]) : 1;
      const attempt = (sectionAttemptCounts.get(sectionIdx) ?? 0) + 1;
      sectionAttemptCounts.set(sectionIdx, attempt);

      // Section 2 attempt 1: trigger BOTH short-draft + repeated-opening auto-repair!
      if (sectionIdx === 2 && attempt === 1) {
        return {
          rawJson: JSON.stringify(makeRichSectionDraft(2, { short: false, repeatOpening: true })),
          keyTier: 'paid',
          failoverFromFree: false,
          inputTokens: 16_000,
          outputTokens: 3_000,
          cachedTokens: 12_000,
        };
      }
      // Section 3 attempt 1: trigger short-draft auto-repair!
      if (sectionIdx === 3 && attempt === 1) {
        return {
          rawJson: JSON.stringify(makeRichSectionDraft(3, { short: true })),
          keyTier: 'paid',
          failoverFromFree: false,
          inputTokens: 16_000,
          outputTokens: 400,
          cachedTokens: 12_000,
        };
      }
      return {
        rawJson: JSON.stringify(makeRichSectionDraft(sectionIdx)),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 16_500,
        outputTokens: 3_200,
        cachedTokens: sectionIdx === 1 ? 0 : 12_500,
      };
    };

    const res = await writeChapterScript(
      {
        lines,
        videoTitle: 'ViteConf 2026 Live',
        videoDescription: 'Full 10h ViteConf 2026 conference stream.',
        allChapters,
        targetChapter: allChapters[0],
        ttsEngine: 'gemini',
        recordUsageEnabled: false,
        onProgress: (_pct, msg) => {
          progressMessages.push(msg);
        },
      },
      multiCaller
    );

    assert.ok(
      res.sectionCount >= 3,
      `Expected >= 3 sections for 42m chapter, got ${res.sectionCount}`
    );
    assert.equal(res.budget.targetMinutes, 42);
    assert.equal(res.budget.charsPerMin, 310);
    assert.equal(res.qualityReport.passed, true, JSON.stringify(res.qualityReport.remainingIssues));

    const totalChars = res.segments.reduce((sum, s) => sum + s.text.length, 0);
    assert.ok(
      totalChars >= 9_000,
      `Expected multi-section 42m chapter >= 9,000 Chinese chars, got ${totalChars}`
    );

    // Verify per-section repair actually ran for Section 2 (repeated opening) and Section 3 (too short)
    assert.equal(sectionAttemptCounts.get(2), 2);
    assert.equal(sectionAttemptCounts.get(3), 2);
    assert.ok(!res.segments.some((s) => s.text.startsWith('大家好，欢迎收听')));

    // Verify KV Cache static prefix includes Glossary Lock and is byte-for-byte identical across EVERY section & repair turn
    const marker = '## 当前目标章节任务（仅本段随章节变化）';
    const basePrefix = capturedInputs[0].slice(0, capturedInputs[0].indexOf(marker));
    assert.ok(basePrefix.length > 200);
    assert.ok(basePrefix.includes('Glossary Lock'));
    assert.ok(basePrefix.includes('Rolldown'));
    for (let i = 1; i < capturedInputs.length; i++) {
      assert.equal(capturedSystems[i], capturedSystems[0]);
      const p = capturedInputs[i].slice(0, capturedInputs[i].indexOf(marker));
      assert.equal(p, basePrefix, `Static prefix drifted on call #${i + 1}`);
    }

    // Verify Section 2+ received zero-repetition continuity bridge (previous outline + last 2 spoken lines)
    const sec2Input = capturedInputs.find((inp) => inp.includes('当前为第 2 /'));
    assert.ok(sec2Input?.includes('上一节最后两句台词'));
    assert.ok(sec2Input?.includes('严禁重复、复述或同义改写'));
    assert.ok(sec2Input?.includes('严禁重复开场白'));

    // Verify clear progress reporting emitted
    assert.ok(progressMessages.some((m) => m.includes('分节精写 2/')));
  });

  it('recovers interior and trailing spoken timeline gaps while skipping music-only intermissions', () => {
    const lines: TranscriptLine[] = [];
    // 0..3400s: Ch1 speech
    for (let s = 0; s < 3400; s += 30) {
      lines.push({
        startSec: s,
        text: 'Evan You keynote discussing Vite agentic tooling workflows.',
      });
    }
    // 3400..8500s: 85-minute spoken gap (Patak & Alex) missed by Reduce
    for (let s = 3450; s < 8450; s += 30) {
      lines.push({
        startSec: s,
        text: 'Patak and Alex discuss open source sustainability and VitePlus.',
      });
    }
    // 8500..10400s: Ch2 speech
    for (let s = 8520; s < 10380; s += 30) {
      lines.push({
        startSec: s,
        text: 'Vite 8.3 and Vitest 5 performance improvements deep dive.',
      });
    }
    // 10400..11800s: 23-minute pure music intermission (should NOT become a chapter)
    for (let s = 10450; s < 11750; s += 45) {
      lines.push({ startSec: s, text: '[music] Heat.' });
    }
    // 11800..13600s: Ch3 speech
    for (let s = 11820; s < 13580; s += 30) {
      lines.push({
        startSec: s,
        text: 'Nitro v3 and full-stack deployment architecture discussion.',
      });
    }
    // 13600..15800s: 36-minute trailing closing talk missed by Reduce
    for (let s = 13650; s < 15750; s += 30) {
      lines.push({
        startSec: s,
        text: 'Closing keynote on npmx community ecosystem and ViteConf finale.',
      });
    }

    const reducedWithGaps = normalizeChapters(
      [
        { title: '开幕演讲', startSec: 0, endSec: 3400, summary: '开幕', outline: ['开幕'] },
        {
          title: 'Vite 8.3 与 Vitest 5',
          startSec: 8500,
          endSec: 10400,
          summary: '底层',
          outline: ['底层'],
        },
        {
          title: '全栈架构演进',
          startSec: 11800,
          endSec: 13600,
          summary: '全栈',
          outline: ['全栈'],
        },
      ],
      0,
      15800,
      45
    );
    const mapFallback = normalizeChapters(
      [
        {
          title: 'Patak 开源共同体',
          startSec: 3420,
          endSec: 6000,
          summary: '开源社区连接',
          outline: ['社区建设'],
          suggestedMode: 'dual',
        },
        {
          title: 'VitePlus 工具链统一',
          startSec: 6000,
          endSec: 8480,
          summary: '消除工具链税',
          outline: ['VitePlus'],
          suggestedMode: 'solo',
        },
      ],
      0,
      15800,
      45
    );

    const filled = fillChapterTimelineGaps({
      chapters: reducedWithGaps,
      fallbackSegments: mapFallback,
      lines,
      totalDurationSec: 15800,
      targetMinutes: 45,
    });

    // Expect 5 chapters: Ch1 + recovered Patak/VitePlus + Ch2 + Ch3 + recovered closing (NO music chapter!)
    assert.equal(filled.length, 5);
    assert.ok(filled[1].title.includes('Patak'));
    assert.ok(filled[1].startSec >= 3400 && filled[1].endSec <= 8500);
    assert.equal(filled[2].title, 'Vite 8.3 与 Vitest 5');
    assert.equal(filled[3].title, '全栈架构演进');
    assert.ok(filled[4].startSec >= 13600 && filled[4].endSec >= 15700);
    // Confirm music-only gap [10400..11800] was NOT turned into a bogus chapter
    assert.equal(
      filled.some((c) => c.startSec >= 10400 && c.endSec <= 11800),
      false
    );
  });
});

describe('Real-World Speech-Rate Adaptive Duration Budget & Persistence', () => {
  it('calibrates built-in golden pacing (310 CPM), clamps 30-45 min, and caps short sources without fluff', () => {
    assert.equal(DEFAULT_SPEECH_PACING.charsPerMin, 310);
    assert.equal(DEFAULT_SPEECH_PACING.cloudTempoFactor, 0.9);
    assert.equal(DEFAULT_SPEECH_PACING.localTempoFactor, 1.06);
    assert.equal(resolveSpeechPacingProfile().charsPerMin, 310);
    assert.equal(getSpeechRateCharsPerMin('gemini'), 310);
    assert.equal(getSpeechRateCharsPerMin('local'), 310);

    const b30 = resolveAdaptiveChapterBudget({
      sourceDurationSec: 3000,
      sourceCharCount: 38_000,
      ttsEngine: 'local',
      aiRecommendedMinutes: 30,
    });
    assert.equal(b30.targetMinutes, 30);
    assert.equal(b30.charsPerMin, 310);
    assert.equal(b30.targetChars, 30 * 310);
    assert.equal(b30.minAcceptableChars, Math.round(30 * 310 * 0.78));
    assert.ok(b30.minAcceptableChars < b30.targetChars);
    assert.equal(b30.sectionCount, 3);

    const b35 = resolveAdaptiveChapterBudget({
      sourceDurationSec: 3000,
      sourceCharCount: 38_000,
      ttsEngine: 'gemini',
      aiRecommendedMinutes: 35,
    });
    assert.equal(b35.targetMinutes, 35);
    assert.equal(b35.targetChars, 35 * 310);
    assert.equal(b35.minAcceptableChars, Math.round(35 * 310 * 0.78));
    assert.equal(b35.sectionCount, 4);
    assert.equal(b35.isShortSourceCapped, false);

    const b45 = resolveAdaptiveChapterBudget({
      sourceDurationSec: 5400,
      sourceCharCount: 68_000,
      ttsEngine: 'gemini',
      aiRecommendedMinutes: 45,
    });
    assert.equal(b45.targetMinutes, 45);
    assert.equal(b45.targetChars, 45 * 310);
    assert.equal(b45.sectionCount, 5);

    // Clamping out-of-range AI recommendations on long chapters into [30, 45]
    const clampedLow = resolveAdaptiveChapterBudget({
      sourceDurationSec: 4200,
      sourceCharCount: 45_000,
      ttsEngine: 'gemini',
      aiRecommendedMinutes: 12,
    });
    assert.equal(clampedLow.targetMinutes, 30);
    assert.equal(clampedLow.minAcceptableChars, Math.round(30 * 310 * 0.78));

    const clampedHigh = resolveAdaptiveChapterBudget({
      sourceDurationSec: 6000,
      sourceCharCount: 80_000,
      ttsEngine: 'gemini',
      aiRecommendedMinutes: 95,
    });
    assert.equal(clampedHigh.targetMinutes, 45);
    assert.equal(clampedHigh.sectionCount, 5);

    // Source duration & density estimation when AI recommendation is omitted
    const estMid = resolveAdaptiveChapterBudget({
      sourceDurationSec: 2400, // 40m
      sourceCharCount: 30_000,
      ttsEngine: 'gemini',
    });
    assert.ok(estMid.targetMinutes >= 31 && estMid.targetMinutes <= 38);

    const estLong = resolveAdaptiveChapterBudget({
      sourceDurationSec: 5400, // 90m
      sourceCharCount: 72_000,
      ttsEngine: 'gemini',
    });
    assert.ok(estLong.targetMinutes >= 40 && estLong.targetMinutes <= 45);

    // Short source (< 25 min AND < 15k chars): proportional cap, zero fluff padding!
    const shortClip = resolveAdaptiveChapterBudget({
      sourceDurationSec: 600, // 10 min clip
      sourceCharCount: 4_500,
      ttsEngine: 'gemini',
      aiRecommendedMinutes: 45,
    });
    assert.equal(shortClip.isShortSourceCapped, true);
    assert.ok(shortClip.targetMinutes <= 10);
    assert.equal(shortClip.sectionCount, 1);

    // Dynamic planner instruction reflects built-in 310 CPM + timeline alignment iron rule
    const plannerPrompt = buildPlannerSystemInstruction();
    assert.ok(plannerPrompt.includes('310 字/分'));
    assert.ok(plannerPrompt.includes('时间轴与大纲严格对齐'));
  });

  it('extracts Glossary Lock terms, catches Helium P0/P1 validator issues, deduplicates boundaries, and splits >260 char segments', () => {
    const terms = extractGlossaryTerms({
      videoTitle: 'ViteConf 2026: VoidZero, Vite+ & Vitest 5.0',
      videoDescription: 'Evan You and Anthony Fu dive into Rolldown, Oxc, Vite 8.3, and SIMD.',
      allChapters: [
        {
          title: 'VoidZero 工具链与 Vite 8.3',
          outline: ['Rolldown 打包器', 'Vitest 5.0 浏览器模式', 'Cloudflare Workers 部署'],
        },
      ],
    });
    assert.ok(terms.includes('VoidZero'));
    assert.ok(terms.includes('Vite+'));
    assert.ok(terms.includes('Vitest 5.0'));
    assert.ok(terms.includes('Rolldown'));

    const glossaryMd = buildGlossaryLockMarkdown({
      videoTitle: 'ViteConf 2026: VoidZero & Vite+',
      allChapters: [{ title: 'Rolldown', outline: ['Vitest 5.0'] }],
    });
    assert.ok(glossaryMd.includes('VoidZero'));
    assert.ok(glossaryMd.includes('同一核心术语'));
    // Must stay domain-agnostic when processing non-tech videos (no hardcoded Vite/Vitest leakage)
    const financeGlossary = buildGlossaryLockMarkdown({
      videoTitle: 'Costco Business Model & Margin Breakdown',
      allChapters: [{ title: 'Membership Economics', outline: ['Kirkland Signature'] }],
    });
    assert.ok(financeGlossary.includes('Costco'));
    assert.equal(financeGlossary.includes('VoidZero'), false);
    assert.equal(financeGlossary.includes('Vitest'), false);

    const entities = extractOutlineEntities('Vite 8.3 与 Vitest 5.0 架构深潜', [
      'Rolldown 构建引擎',
      'VoidZero 统一工具链',
      'Warren Buffett 价值投资哲学',
      'AI 与 GDP 趋势',
    ]);
    assert.ok(entities.includes('Vite 8.3'));
    assert.ok(entities.includes('Vitest 5.0'));
    assert.ok(entities.includes('VoidZero'));
    assert.equal(entities.includes('GDP'), false);
    assert.equal(entities.includes('Warren Buffett'), false);
    assert.equal(entities.includes('Warren'), false);
    assert.equal(entities.includes('Buffett'), false);

    // Validator: duplicate_content, dual_turn_alternation (>=3 consecutive), outline_entity_coverage (>=2 entities), visual pointer
    const badDraft = makeValidChapterDraft(1, 'Vite 8.3 与 Vitest 5.0', '00:00:00 - 00:30:00');
    badDraft.chapters[0].segments[1].text = badDraft.chapters[0].segments[0].text; // duplicate_content
    badDraft.chapters[0].segments[3].speaker = badDraft.chapters[0].segments[2].speaker;
    badDraft.chapters[0].segments[4].speaker = badDraft.chapters[0].segments[2].speaker; // 3 consecutive same speaker
    badDraft.chapters[0].segments[4].text =
      '大家可以看看这张幻灯片，这里用听觉小锚点总结一下全球安装的耗时问题。';
    const issues = validateRewriteDraft(badDraft, {
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 2000,
      targetChapterMinutes: 10,
      expectedOutlineTerms: ['RopeSIMD', 'WasmGC'],
    });
    assert.ok(issues.some((i) => i.rule === 'duplicate_content'));
    assert.ok(issues.some((i) => i.rule === 'dual_turn_alternation'));
    assert.ok(issues.some((i) => i.rule === 'outline_entity_coverage'));
    assert.ok(issues.some((i) => i.rule === 'audio_hygiene' && i.message.includes('幻灯片')));

    // Generality guard: discussing PPT/tokens in finance/Web3, 2 consecutive beats, or 1 translated acronym must NOT false-flag
    const generalOk = makeValidChapterDraft(1, 'Web3 商业与路演复盘', '00:00:00 - 00:10:00');
    generalOk.chapters[0].segments[0].text =
      '很多创始人做路演 PPT 时喜欢塞满文字，其实真正打动投资人的是清晰逻辑，新能源企业在全球安装充电桩也是靠现金流。';
    generalOk.chapters[0].segments[1].text =
      '而在区块链经济模型里，链上交易确实会消耗代币作为手续费，这套机制用来防止垃圾请求拥堵网络。';
    generalOk.chapters[0].segments[1].speaker = generalOk.chapters[0].segments[0].speaker; // 2 consecutive beats allowed
    generalOk.chapters[0].segments[2].speaker = '搭档';
    generalOk.chapters[0].segments[3].speaker = '主播';
    generalOk.chapters[0].segments[4].speaker = '搭档';
    const generalIssues = validateRewriteDraft(generalOk, {
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 2000,
      targetChapterMinutes: 10,
      expectedOutlineTerms: ['SingleTerm'],
    });
    assert.equal(generalIssues.length, 0);

    const leakOnly = makeValidChapterDraft(1, 'Vite', '00:00:00 - 00:10:00');
    leakOnly.chapters[0].segments[0].text =
      '说到这里我们先做一个听觉小锚点，顺便聊聊今天的核心内容。';
    assert.ok(
      validateRewriteDraft(leakOnly, {
        requestedMode: 'dual',
        sourceDetectedSpeakers: 1,
        sourceCharCount: 2000,
        targetChapterMinutes: 10,
      }).some((i) => i.rule === 'audio_hygiene' && i.message.includes('提示词'))
    );

    // Post-merge boundary dedup (>= 0.72 bigram) + >260 char sentence split safety net
    const sec1 = makeValidChapterDraft(1, '测试章', '00:00:00 - 01:00:00').chapters[0];
    sec1.segments = sec1.segments.slice(0, 2);
    const sec2 = makeValidChapterDraft(1, '测试章', '00:00:00 - 01:00:00').chapters[0];
    const overlongSentence =
      '第一句先把底层数据结构像抽屉柜一样讲清楚，方便大家闭着眼睛也能在大脑里建立清晰的画面感。' +
      '第二句接着拆解为什么连续内存访问能大幅减少缓存未命中，从而让处理器流水线保持满载运转不空转。' +
      '第三句我们对比传统链表遍历在十万级节点下的指针跳转开销，实测性能差距往往达到一个数量级以上。' +
      '第四句看看编译器如何把分散的字符串切片收拢进同一块竞技场内存，避免频繁触发垃圾回收停顿。' +
      '第五句对比冷启动和热更新两条路径上的耗时瓶颈，解释为什么磁盘读取往往不是最慢的那一环。' +
      '第六句最后落回到日常工程实践，看看这套设计思路如何直接应用到前端语法解析与极速打包流水线里。';
    assert.ok(overlongSentence.length > 260);
    sec2.segments = [
      { id: 'dup', speaker: '搭档', style: '自然衔接', text: sec1.segments[1].text }, // exact boundary repeat -> stripped
      { id: 'long', speaker: '主播', style: '深入拆解', text: overlongSentence },
    ];
    const merged = mergeChapterSections([sec1, sec2], {
      index: 1,
      title: '测试章',
      startSec: 0,
      endSec: 3600,
      timeRange: '00:00:00 - 01:00:00',
      outline: ['测试'],
    });
    assert.ok(merged.segments.length >= 3);
    assert.ok(merged.segments.every((s) => s.text.length <= 260));
    // Verify the duplicate boundary segment was stripped (sec1.segments[1].text appears only once)
    assert.equal(merged.segments.filter((s) => s.text === sec1.segments[1].text).length, 1);

    const splitOnly = splitOverlongSegments(
      [{ id: 'x', speaker: '主播', style: '平稳', text: overlongSentence }],
      260
    );
    assert.ok(splitOnly.length >= 2);
    assert.ok(splitOnly.every((s) => s.text.length <= 260));
  });

  it('splits chapter lines into balanced chronological sub-sections with 20s overlap buffer', () => {
    const lines = makeLongConferenceLines(60, 15).slice(0, 240);
    const sections = splitChapterLinesIntoSections(lines, 4, 20);
    assert.equal(sections.length, 4);
    assert.equal(sections[0].sectionIndex, 1);
    assert.equal(sections[3].sectionIndex, 4);
    for (let i = 1; i < sections.length; i++) {
      assert.ok(sections[i].startSec > sections[i - 1].startSec);
      assert.ok(sections[i].endSec > sections[i - 1].endSec);
      // Overlap buffer means section[i].lines starts at or before section[i].startSec
      assert.ok(sections[i].lines[0].startSec <= sections[i].startSec);
    }
  });

  it('normalizes planner recommendedMinutes & densityReason and persists them in SQLite project_chapters', () => {
    const normalized = normalizeChapters(
      [
        {
          title: '厚章 1：Vite+ 与核心构建架构',
          startSec: 0,
          endSec: 4800,
          summary: '覆盖开场与核心构建主题',
          outline: ['Vite+ 架构', 'Rolldown 性能'],
          suggestedMode: 'dual',
          recommendedMinutes: 42,
          densityReason: '原素材 80 分钟且包含 3 场高密度架构分享',
        },
        {
          title: '厚章 2：过低推荐应自动钳制至 30 分钟',
          startSec: 4800,
          endSec: 9000,
          summary: '生态演进与实践',
          outline: ['社区迁移案例'],
          suggestedMode: 'solo',
          recommendedMinutes: 12,
        },
      ],
      0,
      9000,
      45
    );

    assert.equal(normalized[0].recommendedMinutes, 42);
    assert.equal(normalized[0].estimatedMinutes, 42);
    assert.ok(normalized[0].densityReason.includes('80 分钟'));
    assert.equal(normalized[1].recommendedMinutes, 30);

    const proj = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'PersistRecMin01',
      sourceUrl: 'https://www.youtube.com/watch?v=PersistRecMin01',
      sourceJobId: 'yt-PersistRecMin01',
      title: '时长落盘测试项目',
      durationSec: 9000,
      charCount: 110_000,
      status: 'ready',
      targetChapterMinutes: 45,
    });
    const saved = replaceProjectChapters(
      proj.id,
      normalized.map((ch) => ({
        chapterIndex: ch.index,
        title: ch.title,
        startSec: ch.startSec,
        endSec: ch.endSec,
        timeRange: ch.timeRange,
        summary: ch.summary,
        outline: ch.outline,
        suggestedMode: ch.suggestedMode,
        estimatedMinutes: ch.estimatedMinutes,
        recommendedMinutes: ch.recommendedMinutes,
        densityReason: ch.densityReason,
      }))
    );

    const fetched = getChapterById(saved[0].id);
    assert.equal(fetched?.recommendedMinutes, 42);
    assert.equal(fetched?.estimatedMinutes, 42);
    assert.ok(fetched?.densityReason?.includes('80 分钟'));
    assert.equal(getChapterById(saved[1].id)?.recommendedMinutes, 30);
  });
});

describe('Projects HTTP API & Chapter Queue Integration', () => {
  it('lists, fetches, queues selected chapters (deduped), and deletes a project via /api/projects', async () => {
    const { app } = createApp();
    batchQueue.resetLoadedCache();
    await batchQueue.pause();

    const created = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'PfyIEgLzNYI',
      sourceUrl: 'https://www.youtube.com/watch?v=PfyIEgLzNYI',
      sourceJobId: 'yt-PfyIEgLzNYI-test01',
      title: 'ViteConf 2026 全场实录',
      author: 'ViteConf',
      durationSec: 36900,
      charCount: 423000,
      status: 'ready',
      targetChapterMinutes: 20,
    });
    const chapters = replaceProjectChapters(created.id, [
      {
        chapterIndex: 1,
        title: '尤雨溪：Agent 时代的开发工具',
        startSec: 0,
        endSec: 2500,
        timeRange: '00:00:00 - 00:41:40',
        summary: '开场分享',
        outline: ['Vite+ 统一工具链'],
        suggestedMode: 'dual',
      },
      {
        chapterIndex: 2,
        title: 'Rolldown 与 Oxc 深度演进',
        startSec: 2500,
        endSec: 5400,
        timeRange: '00:41:40 - 01:30:00',
        summary: '底层工具链升级',
        outline: ['Rust 打包性能对比'],
        suggestedMode: 'dual',
      },
    ]);

    const listRes = await app.request('/api/projects');
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      projects: Array<{ id: string; chapterCount: number }>;
    };
    assert.ok(listJson.projects.some((p) => p.id === created.id && p.chapterCount === 2));

    const detailRes = await app.request(`/api/projects/${created.id}`);
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as { project: SourceProjectDetail };
    assert.equal(detailJson.project.chapters.length, 2);

    // Enqueue chapter 1 via batchQueue.addChapterTasks with autoStart: false (no live network)
    const enqueue1 = await batchQueue.addChapterTasks({
      project: detailJson.project,
      chapterIds: [chapters[0].id],
      mode: 'dual',
      targetChapterMinutes: 20,
      autoStart: false,
    });
    assert.equal(enqueue1.queuedTasks.length, 1);
    assert.equal(enqueue1.queuedTasks[0].kind, 'chapter');
    assert.equal(enqueue1.queuedTasks[0].chapterPayload?.chapterId, chapters[0].id);
    assert.equal(enqueue1.project.chapters[0].status, 'queued');
    assert.equal(enqueue1.project.queuedChapterCount, 1);

    // Re-enqueuing same active chapter deduplicates cleanly
    const enqueueDup = await batchQueue.addChapterTasks({
      project: enqueue1.project,
      chapterIds: [chapters[0].id],
      autoStart: false,
    });
    assert.equal(enqueueDup.queuedTasks[0].id, enqueue1.queuedTasks[0].id);

    // Invalid chapter ID returns 400
    const badGen = await app.request(`/api/projects/${created.id}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterIds: ['nonexistent-ch'] }),
    });
    assert.equal(badGen.status, 400);

    // Delete project
    const delRes = await app.request(`/api/projects/${created.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const notFound = await app.request(`/api/projects/${created.id}`);
    assert.equal(notFound.status, 404);
  });

  it('honors minSec lower bound in Map-Reduce chapter normalizer and drops stale pre-chunk entries', () => {
    const normalized = normalizeChapters(
      [
        {
          title: '错误相对时间（应被过滤）',
          startSec: 0,
          endSec: 1200,
          summary: '早于当前分段',
          outline: ['误报'],
          suggestedMode: 'solo',
        },
        {
          title: '跨边界衔接章节（应钳制到 minSec - 60）',
          startSec: 6900,
          endSec: 8400,
          summary: '起始略早于分段边界',
          outline: ['边界衔接'],
          suggestedMode: 'dual',
        },
        {
          title: '正常分段内章节',
          startSec: 8400,
          endSec: 10200,
          summary: '分段内核心主题',
          outline: ['核心内容'],
          suggestedMode: 'dual',
        },
      ],
      7200,
      10800,
      20
    );

    assert.equal(normalized.length, 2, 'Entries ending before minSec - 60 must be dropped');
    assert.equal(normalized[0].startSec, 7140, 'startSec must be clamped to minSec - 60');
    assert.equal(normalized[0].endSec, 8400);
    assert.equal(normalized[1].startSec, 8400);
    assert.equal(normalized[1].endSec, 10200);
  });

  it('syncs project_chapters status on queue delete, cancel, retry, and missing-job failure', async () => {
    batchQueue.resetLoadedCache();
    await batchQueue.pause();

    const proj = upsertSourceProject({
      sourceType: 'youtube',
      videoId: 'SyncTest001',
      sourceUrl: 'https://www.youtube.com/watch?v=SyncTest001',
      sourceJobId: 'yt-SyncTest001-missing',
      title: '状态同步测试长视频',
      author: 'Tester',
      durationSec: 12000,
      charCount: 150000,
      status: 'ready',
      targetChapterMinutes: 20,
    });
    const [ch1, ch2] = replaceProjectChapters(proj.id, [
      {
        chapterIndex: 1,
        title: '第一章（无已有单集）',
        startSec: 0,
        endSec: 1800,
        timeRange: '00:00:00 - 00:30:00',
        summary: '第一章',
        outline: ['要点 1'],
        suggestedMode: 'dual',
      },
      {
        chapterIndex: 2,
        title: '第二章（已有单集重跑）',
        startSec: 1800,
        endSec: 3600,
        timeRange: '00:30:00 - 01:00:00',
        summary: '第二章',
        outline: ['要点 2'],
        suggestedMode: 'solo',
      },
    ]);

    // 1. Delete queued chapter task without episodeId -> resets chapter to pending & clears queueTaskId
    const q1 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [ch1, ch2] },
      chapterIds: [ch1.id],
      autoStart: false,
    });
    assert.equal(getChapterById(ch1.id)?.status, 'queued');
    await batchQueue.deleteTask(q1.queuedTasks[0].id);
    const ch1AfterDel = getChapterById(ch1.id);
    assert.equal(ch1AfterDel?.status, 'pending');
    assert.equal(ch1AfterDel?.queueTaskId, undefined);

    // 2. Delete queued chapter task that already had an episodeId -> restores completed & clears queueTaskId
    updateChapterState(ch2.id, { status: 'completed', episodeId: 'ep-existing-01' });
    const q2 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [ch1, getChapterById(ch2.id)!] },
      chapterIds: [ch2.id],
      autoStart: false,
    });
    assert.equal(getChapterById(ch2.id)?.status, 'queued');
    await batchQueue.deleteTask(q2.queuedTasks[0].id);
    const ch2AfterDel = getChapterById(ch2.id);
    assert.equal(ch2AfterDel?.status, 'completed');
    assert.equal(ch2AfterDel?.episodeId, 'ep-existing-01');
    assert.equal(ch2AfterDel?.queueTaskId, undefined);

    // 3. Cancel & retry sync
    const q3 = await batchQueue.addChapterTasks({
      project: { ...proj, chapters: [getChapterById(ch1.id)!, getChapterById(ch2.id)!] },
      chapterIds: [ch1.id],
      autoStart: false,
    });
    const task3 = q3.queuedTasks[0];
    syncChapterOnTaskCancel(task3);
    const ch1Cancelled = getChapterById(ch1.id);
    assert.equal(ch1Cancelled?.status, 'failed');
    assert.equal(ch1Cancelled?.errorMessage, '任务已手动取消');
    assert.equal(ch1Cancelled?.queueTaskId, undefined);

    await batchQueue.retryTask(task3.id);
    const ch1Retried = getChapterById(ch1.id);
    assert.equal(ch1Retried?.status, 'queued');
    assert.equal(ch1Retried?.queueTaskId, task3.id);

    // 4. generateSingleChapterSync with missing sourceJobId marks chapter failed (never stranded in queued/running)
    await assert.rejects(
      () => generateSingleChapterSync({ projectId: proj.id, chapterId: ch1.id }),
      /原始字幕文件不存在/
    );
    const ch1Failed = getChapterById(ch1.id);
    assert.equal(ch1Failed?.status, 'failed');
    assert.equal(ch1Failed?.queueTaskId, undefined);
    assert.ok(ch1Failed?.errorMessage?.includes('原始字幕文件不存在'));

    await batchQueue.deleteTask(task3.id);
  });

  it('caps <=25m English talks proportionally without fluff, detects named speakers, guards sub-topic transitions, and resolves single active model gemini-4-helium', async () => {
    // 1. 22-minute dense English talk (19,500 chars) stays <= 22 min (no 30-45m fluff)
    const budget22m = resolveAdaptiveChapterBudget({
      sourceDurationSec: 22 * 60,
      sourceCharCount: 19_500,
      fallbackTargetMinutes: 45,
    });
    assert.equal(budget22m.isShortSourceCapped, true);
    assert.ok(
      budget22m.targetMinutes <= 22,
      `expected <=22m for 22m English talk, got ${budget22m.targetMinutes}`
    );

    // 2. Named speaker detection ignores Note:/http: and counts repeated real speaker names
    const transcript = [
      'Note: Recorded live.',
      'http://example.com',
      'Alex: Welcome back everyone.',
      'Sarah: Great to be here today.',
      'Ben: Let us dive into the policy data.',
      'Alex: First point on inflation.',
      'Sarah: Second point on trade.',
      'Ben: And third point on energy.',
    ].join('\n');
    assert.equal(estimateSpeakerCount(transcript), 3);

    // 3. Premature closing allows sub-topic transitions but catches true wrap-ups
    assert.equal(hasPrematureClosing('今天利率部分就先聊到这里，接下来咱们看汇率变化。'), false);
    assert.equal(hasPrematureClosing('今天就先聊到这里，感谢大家收听，我们下期再见！'), true);

    // 4. Single active text model always resolves to gemini-4-helium (even free-only or legacy pin)
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    const prevFree = process.env.GEMINI_FREE_API_KEY;
    delete process.env.GEMINI_PAID_API_KEY;
    process.env.GEMINI_FREE_API_KEY = 'free-only-model-check';
    try {
      assert.equal(await resolveDefaultRewriteModel(), 'gemini-4-helium');
      assert.equal(await resolveDefaultRewriteModel('gemini-3.8-flash'), 'gemini-4-helium');
      assert.equal(await resolveDefaultRewriteModel('gemini-3.5-flash-lite'), 'gemini-4-helium');
    } finally {
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
      if (prevFree === undefined) delete process.env.GEMINI_FREE_API_KEY;
      else process.env.GEMINI_FREE_API_KEY = prevFree;
    }

    // 5. Chapter display title avoids duplicate "第01章 第一章" prefix
    assert.equal(
      formatChapterDisplayTitle('本地双人拦截测试项目', 1, '第一章：架构拆解'),
      '本地双人拦截测试项目 · 第一章：架构拆解'
    );
    assert.equal(
      formatChapterDisplayTitle('ViteConf 2026', 2, '第02章 Rolldown 深度解析'),
      'ViteConf 2026 · 第02章 Rolldown 深度解析'
    );
    assert.equal(
      formatChapterDisplayTitle('ViteConf 2026', 3, 'Oxc 工具链全景'),
      'ViteConf 2026 · 第03章 Oxc 工具链全景'
    );
    assert.equal(
      formatChapterDisplayTitle('技术播客', 1, '第 1 章 导论', 0),
      '技术播客 · 第 1 章 导论'
    );
  });
});
