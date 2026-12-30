import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { closeDb } from './db/database.ts';
import {
  compactUltraShortSegments,
  dedupeOutlineBullets,
  mergeChapterSections,
  splitOverlongSegments,
  stripPrematureClosingFromTail,
  validateSectionContinuity,
} from './longVideo/chapterContinuity.ts';
import {
  buildChapterSectionInput,
  type ChapterOutlineEntry,
  type SectionContinuityBridge,
} from './longVideo/chapterPrompts.ts';
import { buildChapterInteractionParams } from './longVideo/chapterSectionRunner.ts';
import { type ChapterWriterCaller, writeChapterScript } from './longVideo/chapterWriter.ts';
import { resolveAdaptiveChapterBudget } from './longVideo/durationBudget.ts';
import {
  type RewriteChapterDraft,
  type RewriteDraft,
  validateRewriteDraft,
} from './scriptValidator.ts';
import type { ScriptSegment, TranscriptLine } from './types.ts';

let tempHome = '';
const originalHome = process.env.COMMUTECAST_HOME;

before(async () => {
  tempHome = await fs.mkdtemp(path.join(os.tmpdir(), 'commutecast-writer-harness-'));
  process.env.COMMUTECAST_HOME = tempHome;
});

after(async () => {
  closeDb(tempHome);
  if (originalHome === undefined) delete process.env.COMMUTECAST_HOME;
  else process.env.COMMUTECAST_HOME = originalHome;
  await fs.rm(tempHome, { recursive: true, force: true });
});

function makeTranscript(totalSec: number, stepSec: number, topic: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  for (let s = 0; s <= totalSec; s += stepSec) {
    lines.push({
      startSec: s,
      text: `${topic} documentary segment at ${s}s covering historical trade routes, inflation dynamics, and clinical evidence.`,
    });
  }
  return lines;
}

describe('Writer Harness: Scoped Section Prompting (Domain-Agnostic)', () => {
  const historyChapter: ChapterOutlineEntry = {
    index: 1,
    title: '丝绸之路与地中海贸易网的兴衰',
    startSec: 0,
    endSec: 4800,
    timeRange: '00:00:00 - 01:20:00',
    summary: '串联张骞出使、罗马银币流通与威尼斯商帮崛起',
    outline: [
      '张骞出使西域打通河西走廊商路',
      '罗马帝国奥古斯都时期的地中海海运税制',
      '威尼斯与热那亚在东地中海的金融票据创新',
    ],
    suggestedMode: 'dual',
    recommendedMinutes: 40,
  };

  const budget = resolveAdaptiveChapterBudget({
    sourceDurationSec: 4800,
    sourceCharCount: 55_000,
    ttsEngine: 'gemini',
    aiRecommendedMinutes: 40,
  });

  it('frames full-chapter outline as background map ONLY for multi-section runs and enforces anti-spoiler + non-final rules', () => {
    const sec1Prompt = buildChapterSectionInput({
      staticProjectPrefix: 'STATIC_PREFIX',
      targetChapter: historyChapter,
      targetTimeRange: historyChapter.timeRange,
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      budget,
      paddingSec: 30,
      section: {
        sectionIndex: 1,
        totalSections: 4,
        startSec: 0,
        endSec: 1200,
        timeRange: '00:00:00 - 00:20:00',
        charCount: 13_000,
        timestampedText: '[00:00:10] Zhang Qian set out west across the Hexi Corridor.',
        lines: [],
      },
      sliceTimestampedText: '[00:00:10] Zhang Qian set out west across the Hexi Corridor.',
    });

    assert.ok(sec1Prompt.includes('全章参考路线图'));
    assert.ok(sec1Prompt.includes('严格切片范围铁律'));
    assert.ok(sec1Prompt.includes('00:00:00 - 00:20:00'));
    assert.ok(sec1Prompt.includes('严禁提前剧透'));
    assert.ok(!sec1Prompt.includes('- 规划要点：'));

    const continuity: SectionContinuityBridge = {
      lockedMode: 'dual',
      lockedCast: [
        { role: '主播', voiceId: '白桦', persona: '沉稳历史学者' },
        { role: '搭档', voiceId: '冰糖', persona: '好奇听众代表' },
      ],
      coveredBullets: ['张骞打通河西走廊'],
      lastTwoLines: [
        { id: '1', speaker: '主播', style: '沉稳讲述', text: '商队沿着绿洲一路向西推进。' },
      ],
    };

    const sec2Prompt = buildChapterSectionInput({
      staticProjectPrefix: 'STATIC_PREFIX',
      targetChapter: historyChapter,
      targetTimeRange: historyChapter.timeRange,
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      budget,
      paddingSec: 30,
      section: {
        sectionIndex: 2,
        totalSections: 4,
        startSec: 1200,
        endSec: 2400,
        timeRange: '00:20:00 - 00:40:00',
        charCount: 13_000,
        timestampedText: '[00:21:00] Augustus reformed maritime customs across Alexandria.',
        lines: [],
      },
      sliceTimestampedText: '[00:21:00] Augustus reformed maritime customs across Alexandria.',
      continuity,
    });
    assert.ok(sec2Prompt.includes('严禁做全章总结或任何收官告别'));

    const sec4Prompt = buildChapterSectionInput({
      staticProjectPrefix: 'STATIC_PREFIX',
      targetChapter: historyChapter,
      targetTimeRange: historyChapter.timeRange,
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      budget,
      paddingSec: 30,
      section: {
        sectionIndex: 4,
        totalSections: 4,
        startSec: 3600,
        endSec: 4800,
        timeRange: '01:00:00 - 01:20:00',
        charCount: 13_000,
        timestampedText: '[01:05:00] Venetian bankers invented bills of exchange.',
        lines: [],
      },
      sliceTimestampedText: '[01:05:00] Venetian bankers invented bills of exchange.',
      continuity,
    });
    assert.ok(sec4Prompt.includes('收官节 4/4'));

    // Single-section mode retains direct outline checklist
    const singlePrompt = buildChapterSectionInput({
      staticProjectPrefix: 'STATIC_PREFIX',
      targetChapter: historyChapter,
      targetTimeRange: historyChapter.timeRange,
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      budget,
      paddingSec: 30,
      sliceTimestampedText: '[00:00:10] Full chapter transcript.',
    });
    assert.ok(singlePrompt.includes('- 规划要点：'));
  });
});

describe('Writer Harness: Premature Ending, Global Cross-Section Dedup & Outline Dedup', () => {
  const financeTarget: ChapterOutlineEntry = {
    index: 1,
    title: '全球央行利率周期与债市传导机制',
    startSec: 0,
    endSec: 3600,
    timeRange: '00:00:00 - 01:00:00',
    outline: ['隔夜逆回购走廊', '期限溢价与美债拍卖'],
  };

  const lockedBridge: SectionContinuityBridge = {
    lockedMode: 'dual',
    lockedCast: [
      { role: '主播', voiceId: '白桦', persona: '宏观研究员' },
      { role: '搭档', voiceId: '冰糖', persona: '理性听众' },
    ],
    coveredBullets: ['隔夜逆回购利率走廊作用'],
    lastTwoLines: [
      {
        id: 'p1',
        speaker: '主播',
        style: '平稳过渡',
        text: '说完准备金余额的缓冲机制，接下来我们把视角切到十年期国债的期限溢价。',
      },
    ],
  };

  it('flags premature wrap-ups in non-final sections (including 1/N) while allowing normal sub-topic conclusions and final-section closings', () => {
    const chWithFakeClose: RewriteChapterDraft = {
      id: 'ch-1',
      index: 1,
      title: financeTarget.title,
      format: '双人对谈',
      outline: ['逆回购机制'],
      segments: [
        {
          id: 's1',
          speaker: '主播',
          style: '清晰拆解',
          text: '央行通过隔夜逆回购工具吸收货币市场多余流动性，稳住短端利率下限不跌破走廊。',
        },
        {
          id: 's2',
          speaker: '搭档',
          style: '温和收尾',
          text: '今天这一章的内容就先聊到这里，感谢大家收听，我们下期再见！',
        },
      ],
    };

    // Section 1/4 must be flagged
    const sec1Issues = validateSectionContinuity(chWithFakeClose, 1, undefined, 'dual', 4);
    assert.ok(sec1Issues.some((i) => i.rule === 'section_continuity'));

    // Section 3/4 must be flagged
    const sec3Issues = validateSectionContinuity(chWithFakeClose, 3, lockedBridge, 'dual', 4);
    assert.ok(sec3Issues.some((i) => i.rule === 'section_continuity'));

    // Final Section 4/4 is ALLOWED to wrap up!
    const sec4Issues = validateSectionContinuity(chWithFakeClose, 4, lockedBridge, 'dual', 4);
    assert.equal(
      sec4Issues.some((i) => i.rule === 'section_continuity'),
      false
    );

    // Normal mid-chapter sub-topic takeaway using "综上所述" without chapter sign-off must NOT false-flag
    const normalSubTopic: RewriteChapterDraft = {
      ...chWithFakeClose,
      segments: [
        chWithFakeClose.segments[0],
        {
          id: 's2',
          speaker: '搭档',
          style: '清晰归纳',
          text: '综上所述，企业债信用利差扩大往往领先于实体违约率上升，这个先行指标非常实用。',
        },
      ],
    };
    const normalIssues = validateSectionContinuity(normalSubTopic, 2, lockedBridge, 'dual', 4);
    assert.equal(
      normalIssues.some((i) => i.rule === 'section_continuity'),
      false
    );
  });

  it('strips trailing premature farewell sentences surgically without deleting substantive preceding text', () => {
    const cleaned = stripPrematureClosingFromTail([
      {
        id: 'a',
        speaker: '主播',
        style: '拆解',
        text: '准备金规模回落到合意区间之后，银行间拆借利率的弹性开始显露出来。',
      },
      {
        id: 'b',
        speaker: '搭档',
        style: '总结',
        text: '日本央行退出负利率的节奏同样牵动全球套息交易资金流向。以上就是本章的全部内容，感谢大家收听！',
      },
      {
        id: 'c',
        speaker: '主播',
        style: '告别',
        text: '祝大家通勤愉快，我们下期节目再见！',
      },
    ]);
    assert.equal(cleaned.length, 2);
    assert.equal(cleaned[1].text, '日本央行退出负利率的节奏同样牵动全球套息交易资金流向。');
  });

  it('detects and removes non-adjacent cross-section duplicates (mid-section + copied tail) and bigram-dedups outlines', () => {
    const midTopic =
      '财政部在季度再融资声明里提高中长期国债拍卖比例，直接推升了一级交易商的资产负债表承压程度与久期风险。';
    const sec4Tail =
      '回头看这一轮全球债券市场定价重估，核心变量既不是单一通胀读数，也不是某一次会议措辞，而是财政赤字与央行缩表形成的中长期供需错配。';

    const sec4: RewriteChapterDraft = {
      id: 'ch-1',
      index: 1,
      title: financeTarget.title,
      format: '双人对谈',
      outline: ['财政部再融资节奏与一级交易商承压', '通胀预期与久期定价重估'],
      segments: [
        {
          id: '4-1',
          speaker: '主播',
          style: '展开',
          text: '先看货币市场基金把资金从隔夜逆回购迁往短期国库券的真实动因与收益率差额。',
        },
        { id: '4-2', speaker: '搭档', style: '核心分析', text: midTopic },
        {
          id: '4-3',
          speaker: '主播',
          style: '补充案例',
          text: '去年秋季三十年期美债拍卖出现明显尾部利差，正是买盘消化能力短暂吃紧的直接信号。',
        },
        { id: '4-4', speaker: '搭档', style: '阶段归纳', text: sec4Tail },
      ],
    };

    const sec5: RewriteChapterDraft = {
      id: 'ch-1',
      index: 1,
      title: financeTarget.title,
      format: '双人对谈',
      outline: [
        '财政部再融资节奏及一级交易商资产负债表承压', // paraphrased dup of sec4 outline[0]
        '养老金与险资在长端收益率高位时的配置回流',
      ],
      segments: [
        {
          id: '5-1',
          speaker: '主播',
          style: '自然衔接',
          text: '把镜头从拍卖大厅转向海外买家，主权财富基金的外汇对冲成本今年发生了显著抬升。',
        },
        {
          id: '5-2',
          speaker: '搭档',
          style: '追问细节',
          text: '当汇率对冲成本吃掉票息优势后，欧洲与日本寿险机构为什么更愿意把资金留在本土债市？',
        },
        {
          id: '5-3',
          speaker: '主播',
          style: '重复中段',
          text: midTopic, // non-adjacent repeat of sec4 mid-chapter topic (index 2, not boundary!)
        },
        {
          id: '5-4',
          speaker: '搭档',
          style: '新论点',
          text: '不过对没有外汇对冲压力的本土养老金而言，百分之五附近的无风险票息足以锁定未来十年的负债匹配。',
        },
        {
          id: '5-5',
          speaker: '主播',
          style: '照抄结语',
          text: sec4Tail, // copied sec4 closing at the very end of sec5 (#76->#96 pattern!)
        },
      ],
    };

    // 1. validateSectionContinuity with priorSegments catches sec5's mid/tail cross-section duplicate
    const crossIssues = validateSectionContinuity(sec5, 5, lockedBridge, 'dual', 5, sec4.segments);
    assert.ok(crossIssues.some((i) => i.rule === 'duplicate_content'));

    // 2. mergeChapterSections removes BOTH non-adjacent cross-section duplicates globally
    const merged = mergeChapterSections([sec4, sec5], financeTarget);
    assert.equal(merged.segments.filter((s) => s.text === midTopic).length, 1);
    assert.equal(merged.segments.filter((s) => s.text === sec4Tail).length, 1);
    assert.ok(merged.segments.some((s) => s.text.includes('本土养老金')));

    // 3. Bigram outline dedup collapses paraphrased duplicate bullet while preserving new ones
    assert.equal(merged.outline.length, 3);
    assert.ok(merged.outline.some((b) => b.includes('养老金与险资')));

    const dedupedBullets = dedupeOutlineBullets([
      '临床三期双盲试验设计与安慰剂对照组',
      '临床三期双盲试验设计及安慰剂对照组结果',
      '血脑屏障通透率与小分子给药窗口',
    ]);
    assert.equal(dedupedBullets.length, 2);
  });
});

describe('Writer Harness: Ultra-Short Isolated Segment Guard (TTS Stability)', () => {
  it('flags <15-char isolated questions/fillers in validateRewriteDraft and safely compacts them in post-merge', () => {
    const medicalDraft: RewriteDraft = {
      title: '免疫疗法临床进展深潜',
      mode: 'dual',
      modeReason: '医学机制复杂适合双人拆解',
      cast: [
        { role: '主播', voiceId: '白桦', persona: '医学科普编辑' },
        { role: '搭档', voiceId: '冰糖', persona: '提问搭档' },
      ],
      chapters: [
        {
          id: 'ch-1',
          index: 1,
          title: '免疫检查点抑制剂原理解析',
          format: '双人对谈',
          outline: ['免疫刹车机制', '联合用药临床数据'],
          segments: [
            {
              id: '1',
              speaker: '主播',
              style: '沉稳开场',
              text: '免疫细胞就像体内的巡逻警车，平时依靠表面蛋白刹车来防止误伤健康器官，而肿瘤细胞会偷偷踩住这个刹车逃避清扫。',
            },
            {
              id: '2',
              speaker: '搭档',
              style: '短促追问',
              text: '是什么倡议？', // 6 chars (< 15): destabilizes autoregressive TTS!
            },
            {
              id: '3',
              speaker: '主播',
              style: '清晰回应',
              text: '这就是临床肿瘤学会发起的生物标志物筛查规范，帮医生在用药前先识别最可能获益的患者群体，减少无效治疗带来的副作用与经济负担。',
            },
            {
              id: '4',
              speaker: '搭档',
              style: '自然追问',
              text: '那这项筛查在基层医院普及起来难度大吗？样本检测周期和费用普通家庭能不能承受得住？',
            },
          ],
        },
      ],
    };

    const issues = validateRewriteDraft(medicalDraft, {
      requestedMode: 'dual',
      sourceDetectedSpeakers: 1,
      sourceCharCount: 800,
      targetChapterMinutes: 10,
      minCharsOverride: 150,
    });
    assert.ok(
      issues.some((i) => i.rule === 'segment_hygiene' && i.message.includes('是什么倡议？')),
      'Validator must flag <15-char isolated segment'
    );

    const compacted = compactUltraShortSegments([
      ...medicalDraft.chapters[0].segments,
      { id: '5', speaker: '主播', style: '短应答', text: '没错。' }, // isolated micro-filler
      {
        id: '6',
        speaker: '搭档',
        style: '补充观点',
        text: '近年来伴随测序成本大幅下降，常规病理切片检测已经能在三天内给出清晰的免疫分型结果。',
      },
    ]);
    assert.ok(
      compacted.every((s) => s.text.length >= 15),
      `Expected no <15-char segment after compaction, got: ${JSON.stringify(compacted.map((s) => s.text))}`
    );
    assert.ok(
      compacted.some((s) => s.text.startsWith('是什么倡议？这就是临床肿瘤学会')),
      'Isolated short question should fold cleanly onto the next turn without losing meaning'
    );
    assert.equal(
      compacted.some((s) => s.text === '没错。'),
      false,
      'Isolated micro-filler should be dropped when speaker has other turns'
    );

    // Guard: never drop a speaker's ONLY turn
    const soloTurnPreserved: ScriptSegment[] = [
      {
        id: 'a',
        speaker: '主播',
        style: '讲述',
        text: '第一段详细拆解神经可塑性在成年大脑学习新语言时的突触重塑规律与训练方法。',
      },
      { id: 'b', speaker: '搭档', style: '应答', text: '确实很有趣。' }, // only turn for 搭档
      {
        id: 'c',
        speaker: '主播',
        style: '继续',
        text: '第二段进一步说明睡眠慢波阶段如何巩固白天形成的海马体短期记忆并转存皮层。',
      },
    ];
    const preserved = compactUltraShortSegments(soloTurnPreserved);
    assert.ok(preserved.some((s) => s.speaker === '搭档'));
  });

  it('never creates orphan <15-char tails when splitting >260-char segments and never creates >=3 consecutive same-speaker turns when compacting', () => {
    // Regression 1a: 255-char sentence + 6-char tail = 261 chars -> balanced split, no <15-char orphan
    const sentence255 = `${'央行货币政策传导路径涉及准备金利率走廊、商业银行信贷意愿以及实体企业融资成本三大核心环节，'.repeat(6).slice(0, 254)}。`;
    const overlongWithShortTail = `${sentence255}这就是关键。`;
    assert.equal(overlongWithShortTail.length, 261);
    const split1 = splitOverlongSegments(
      [{ id: 'o1', speaker: '主播', style: '拆解', text: overlongWithShortTail }],
      260
    );
    assert.ok(split1.length >= 2);
    assert.ok(
      split1.every((s) => s.text.length >= 15 && s.text.length <= 260),
      `Expected every split piece in [15, 260], got lengths: ${split1.map((s) => s.text.length).join(',')}`
    );

    // Regression 1a-head: 5-char opening sentence + 258-char second sentence -> no <15-char orphan head
    const overlongWithShortHead = `先看重点。${sentence255}`;
    assert.equal(overlongWithShortHead.length, 260);
    const overlongWithShortHead2 = `先看重点。${sentence255.slice(0, -1)}补充说明。`;
    assert.ok(overlongWithShortHead2.length > 260);
    const splitHead = splitOverlongSegments(
      [{ id: 'oh', speaker: '主播', style: '拆解', text: overlongWithShortHead2 }],
      260
    );
    assert.ok(
      splitHead.every((s) => s.text.length >= 15 && s.text.length <= 260),
      `Expected no <15-char orphan head, got lengths: ${splitHead.map((s) => s.text.length).join(',')}`
    );

    // Regression 1b: 270-char clause with a comma at index 255 -> avoids leaving 14-char orphan tail
    const longClauseWithLateComma = `${'历史贸易商队沿着绿洲驿站建立起横跨欧亚大陆的信用票据网络'.repeat(10).slice(0, 255)}，仅剩十四字来收尾这句话。`;
    assert.equal(longClauseWithLateComma.length, 268);
    const split2 = splitOverlongSegments(
      [{ id: 'o2', speaker: '主播', style: '拆解', text: longClauseWithLateComma }],
      260
    );
    assert.ok(
      split2.every((s) => s.text.length >= 15 && s.text.length <= 260),
      `Expected no <15-char comma orphan, got lengths: ${split2.map((s) => s.text.length).join(',')}`
    );

    // Regression 1c: compactUltraShortSegments respects <=260 cap (won't over-merge 250+12=262 to be re-split into [250,12])
    const seg250 =
      '临床双盲对照试验需要严格控制样本随机分组与基线特征一致，避免混杂变量干扰真实疗效判断。'
        .repeat(6)
        .slice(0, 250);
    const capped = compactUltraShortSegments([
      { id: 'c1', speaker: '主播', style: '讲述', text: seg250 },
      { id: 'c2', speaker: '主播', style: '补充', text: '这一点在临床中非常关键。' },
    ]);
    assert.equal(capped[0].text.length, 250);

    // Regression 2: cross-speaker short-turn removal must NEVER create >=3 consecutive same-speaker turns
    const streakCaseLeft: ScriptSegment[] = [
      {
        id: '1',
        speaker: '主播',
        style: '开场',
        text: '第一段拆解海底电缆铺设船如何在深海精准定位并避开海底断层地震带。',
      },
      {
        id: '2',
        speaker: '主播',
        style: '延伸',
        text: '第二段说明中继放大器每隔六十公里供电一次的直流高压供电设计原理。',
      },
      { id: '3', speaker: '搭档', style: '追问', text: '是什么倡议？' },
      {
        id: '4',
        speaker: '主播',
        style: '回应',
        text: '这是国际海缆保护委员会发起的渔船拖网避让与自动告警协作标准。',
      },
      {
        id: '5',
        speaker: '搭档',
        style: '补充',
        text: '听完才明白平时刷网页看视频背后全靠这些藏在海底几千米的光纤撑着。',
      },
    ];
    const compactedLeft = compactUltraShortSegments(streakCaseLeft);
    let maxStreak = 1;
    let streak = 1;
    for (let i = 1; i < compactedLeft.length; i++) {
      streak = compactedLeft[i].speaker === compactedLeft[i - 1].speaker ? streak + 1 : 1;
      maxStreak = Math.max(maxStreak, streak);
    }
    assert.ok(maxStreak <= 2, `Expected max consecutive speaker streak <= 2, got ${maxStreak}`);

    // Mirror case: [主播, 搭档(micro-filler), 主播, 主播] must also stay <= 2 streak
    const streakCaseRight: ScriptSegment[] = [
      {
        id: '1',
        speaker: '搭档',
        style: '开场',
        text: '今天我们来聊聊极地冰芯钻探如何帮气候学家读懂几十万年前的大气成分。',
      },
      {
        id: '2',
        speaker: '主播',
        style: '展开',
        text: '南极冰盖每年降雪层层压实后，会把当年的微小气泡完整封存在晶格深处。',
      },
      { id: '3', speaker: '搭档', style: '短应答', text: '确实。' },
      {
        id: '4',
        speaker: '主播',
        style: '深入',
        text: '科学家把三千米深的冰芯切段融化，就能直接测出冰河期二氧化碳浓度曲线。',
      },
      {
        id: '5',
        speaker: '主播',
        style: '案例',
        text: '结合氧同位素比值还能反推当时极地气温变化，误差甚至能压到一两度以内。',
      },
    ];
    const compactedRight = compactUltraShortSegments(streakCaseRight);
    let maxStreakR = 1;
    let streakR = 1;
    for (let i = 1; i < compactedRight.length; i++) {
      streakR = compactedRight[i].speaker === compactedRight[i - 1].speaker ? streakR + 1 : 1;
      maxStreakR = Math.max(maxStreakR, streakR);
    }
    assert.ok(maxStreakR <= 2, `Expected max consecutive speaker streak <= 2, got ${maxStreakR}`);
  });
});

describe('Writer Harness: Tiered Default Model (gemini-helium) & Closed-Loop Targeted Repair', () => {
  it('defaults writeChapterScript to gemini-helium while allowing explicit gemini-3.5-flash-lite override', async () => {
    const lines = makeTranscript(300, 20, 'Renewable energy grid storage');
    const chapter: ChapterOutlineEntry = {
      index: 1,
      title: '抽水蓄能与钠离子电池并网经济学',
      startSec: 0,
      endSec: 300,
      timeRange: '00:00:00 - 00:05:00',
      outline: ['抽水蓄能度电成本', '钠离子电池低温表现'],
      suggestedMode: 'solo',
    };

    const energyPoints = [
      '抽水蓄能电站把深夜多余风电变成高位水库势能，白天用电高峰再放水发电，单次度电折旧成本低至两毛出头；算上四十年超长土建寿命和成熟水轮机维护体系，它依然是目前电网最稳妥的长时压舱石。',
      '钠离子电池摆脱了对碳酸锂矿产的强依赖，在零下二十度严寒地区依然能保持近九成放电容量，为北方高寒风电与光伏场站彻底解决了冬日活性骤降与保温耗电过高的老大难问题。',
      '华东沿海的抽蓄站点靠近负荷中心，调峰调频响应只需短短几十秒，配合电网自动发电控制指令，能够瞬间抚平强对流天气导致的光伏云层遮挡功率骤降，稳住区域电网频率红线。',
      '西北戈壁大规模风电基地更看重建设周期，钠电集装箱方案从拿地审批到并网投运不到一年就能交付，省去了抽水蓄能动辄六七年的高山地质勘察、引水隧洞开挖与环保评估工期。',
      '如果把两类技术放在全生命周期账本里横向对比，抽蓄胜在近乎无限的充放电循环次数与极低衰减曲线，而钠电胜在选址灵活不受地形高差和水源枯水期制约，可以贴着变电站部署。',
      '电力现货市场推行峰谷分时电价之后，中午光伏大发阶段现货电价甚至频繁跌成负值，储能电站低买高卖的日内价差套利空间正在变得越来越清晰，直接改善了项目内部收益率。',
      '对于独立共享储能运营商来说，容量电价补偿与一次调频辅助服务收入决定了现金流安全垫，单纯指望现货市场峰谷价差很难稳定覆盖前期升压站、并网接入费与全生命周期运维开销。',
      '把不同时间尺度的储能组合拼在一起看，钠电负责秒级与分钟级高频平滑，抽蓄兜底跨时段数小时级别电量搬移，两者优势互补才是未来高比例绿电新型电力系统的务实解法。',
      '展望未来五年的电网调度演进，虚拟电厂还会把分散在工业园区与充换电站里的柔性负荷聚合成可调资源池，和抽蓄、钠电一起把绿电消纳率推向新的高度。',
    ];
    const makeEnergyDraft = (): RewriteDraft => ({
      title: '新型储能电网经济学',
      mode: 'solo',
      modeReason: '单人专题精讲清晰流畅',
      cast: [{ role: '主播', voiceId: '白桦', persona: '能源行业观察者' }],
      chapters: [
        {
          id: 'chapter-1',
          index: 1,
          title: chapter.title,
          timeRange: chapter.timeRange,
          format: '单人精讲',
          outline: chapter.outline,
          segments: energyPoints.map((text, idx) => ({
            id: `e-${idx + 1}`,
            speaker: '主播',
            style: idx === 0 ? '沉稳开场' : '深入拆解',
            text,
          })),
        },
      ],
    });

    const seenModels: string[] = [];
    const mockCaller: ChapterWriterCaller = async ({ model }) => {
      seenModels.push(model);
      return {
        rawJson: JSON.stringify(makeEnergyDraft()),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 4_000,
        outputTokens: 1_200,
        cachedTokens: 0,
      };
    };

    // 1. Default omitted -> gemini-helium when paid key is configured
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    process.env.GEMINI_PAID_API_KEY = 'test-paid-key-writer-default';
    let defaultRes: Awaited<ReturnType<typeof writeChapterScript>>;
    try {
      defaultRes = await writeChapterScript(
        {
          lines,
          videoTitle: 'Grid Storage Economics',
          allChapters: [chapter],
          targetChapter: chapter,
          mode: 'solo',
          targetChapterMinutes: 10,
          ttsEngine: 'gemini',
          recordUsageEnabled: false,
        },
        mockCaller
      );
    } finally {
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
    }
    assert.equal(
      defaultRes.qualityReport.passed,
      true,
      JSON.stringify(defaultRes.qualityReport.remainingIssues)
    );
    assert.equal(defaultRes.qualityReport.attempts, 1);
    assert.equal(defaultRes.modelUsed, 'gemini-helium');
    assert.equal(seenModels[0], 'gemini-helium');

    // 2. Explicit flash-lite override preserved
    const liteRes = await writeChapterScript(
      {
        lines,
        videoTitle: 'Grid Storage Economics',
        allChapters: [chapter],
        targetChapter: chapter,
        mode: 'solo',
        targetChapterMinutes: 10,
        model: 'gemini-3.5-flash-lite',
        ttsEngine: 'gemini',
        recordUsageEnabled: false,
      },
      mockCaller
    );
    assert.equal(
      liteRes.qualityReport.passed,
      true,
      JSON.stringify(liteRes.qualityReport.remainingIssues)
    );
    assert.equal(liteRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(seenModels[1], 'gemini-3.5-flash-lite');
  });

  it('heals residual duplicates/ultra-short turns programmatically post-merge and flags under-length when dedup drops below floor', async () => {
    const lines = makeTranscript(540, 15, 'Urban architecture and public transit');
    const chapter: ChapterOutlineEntry = {
      index: 1,
      title: '高密度城市轨道交通与步行街区设计',
      startSec: 0,
      endSec: 540,
      timeRange: '00:00:00 - 00:09:00',
      outline: ['站城一体化开发', '慢行街道尺度'],
      suggestedMode: 'dual',
    };

    const repeatedText =
      '站城一体化开发把地铁出入口直接接入周边商业和住宅地下连廊，让通勤者下车后不用绕行大马路就能在五分钟内走进办公楼或社区超市。';
    const alwaysShortAfterDedup: ChapterWriterCaller = async () => ({
      rawJson: JSON.stringify({
        title: '轨道交通与步行城市',
        mode: 'dual',
        modeReason: '城市规划案例适合双人对谈',
        cast: [
          { role: '主播', voiceId: '白桦', persona: '规划师' },
          { role: '搭档', voiceId: '冰糖', persona: '市民代表' },
        ],
        chapters: [
          {
            id: 'chapter-1',
            index: 1,
            title: chapter.title,
            timeRange: chapter.timeRange,
            format: '双人对谈',
            outline: chapter.outline,
            segments: [
              { id: '1', speaker: '主播', style: '开场', text: repeatedText },
              { id: '2', speaker: '搭档', style: '短问', text: '真的吗？' },
              {
                id: '3',
                speaker: '主播',
                style: '拆解',
                text: '确实如此，东京和香港多个枢纽站把客流留在地上步行层，既盘活了街区小店租金，也让早晚高峰换乘效率提升了一倍以上。',
              },
              { id: '4', speaker: '搭档', style: '复读', text: repeatedText },
              {
                id: '5',
                speaker: '搭档',
                style: '追问',
                text: '那对于已经建成的老城区来说，如何在不拆迁主干道的前提下拓宽人行道并改善过街安全呢？',
              },
            ],
          },
        ],
      } satisfies RewriteDraft),
      keyTier: 'paid',
      failoverFromFree: false,
      inputTokens: 3_000,
      outputTokens: 600,
      cachedTokens: 0,
    });

    const res = await writeChapterScript(
      {
        lines,
        videoTitle: 'Transit Oriented Urban Design',
        allChapters: [chapter],
        targetChapter: chapter,
        mode: 'dual',
        targetChapterMinutes: 10,
        ttsEngine: 'gemini',
        recordUsageEnabled: false,
      },
      alwaysShortAfterDedup
    );

    // Programmatic post-merge cleaned the duplicate AND folded the 4-char question
    assert.equal(res.segments.filter((s) => s.text.includes('站城一体化开发')).length, 1);
    assert.ok(res.segments.every((s) => s.text.length >= 15));
    // Holistic post-merge audit still accurately flags length_budget (not silently passing an under-length chapter)
    assert.equal(res.qualityReport.passed, false);
    assert.ok(res.qualityReport.remainingIssues.some((i) => i.rule === 'length_budget'));
    assert.equal(
      res.qualityReport.remainingIssues.some((i) => i.rule === 'duplicate_content'),
      false
    );
  });

  it('delivers targeted char-deficit & anti-premature-ending repair prompts and strips lingering fake closings before lastTwoLines', async () => {
    const lines = makeTranscript(3600, 20, 'Macroeconomic monetary policy and global trade');
    const chapter: ChapterOutlineEntry = {
      index: 1,
      title: '大宗商品周期与航运运价联动复盘',
      startSec: 0,
      endSec: 3600,
      timeRange: '00:00:00 - 01:00:00',
      outline: ['铜矿资本开支周期', '集装箱运价指数传导', '炼厂库存与汇率弹性'],
      suggestedMode: 'solo',
      recommendedMinutes: 30,
    };

    const secData = [
      {
        lead: [
          '铜矿资本开支滞后',
          '智利矿区品位下降',
          '冶炼加工费倒挂',
          '电网投资拉动需求',
          '再生铜回收瓶颈',
          '矿企并购估值锚',
          '南美矿业税制变化',
          '秘鲁运输走廊干扰',
          '高海拔开采能耗账',
          '绿氢冶炼中试进度',
          '精铜现货升贴水',
          '保税区显性库存',
          '新能源车单车用铜',
          '算力中心母线需求',
          '长单基准价谈判',
        ],
        body: [
          '新建大型铜矿从勘探到投产平均耗时长达十年',
          '老矿井原矿含铜比例跌破千分之五推高采选成本',
          '矿端偏紧迫使国内冶炼厂接受罕见负加工费报价',
          '特高压与配网改造每年带来数百万吨稳定增量',
          '废铜拆解高度依赖工业景气度难以凭空放大供给',
          '头部矿业巨头宁愿溢价收购成熟矿权也不盲目扩建',
          '资源国提高特许权使用费直接抬升了项目盈亏平衡线',
          '社区罢工与山路封堵频繁打断精矿发运港口排期',
          '海水淡化管线和柴油发电占据高原矿区大笔运维账',
          '低碳冶炼技术虽具环保潜力短期内仍未达到经济规模',
          '现货端持续高升水说明下游制造企业库存已接近底线',
          '上海与伦敦两地交易所显性库存双双处于多年低位',
          '单台纯电汽车用铜量接近传统燃油车型的三倍以上',
          '高密度数据中心供电母排成为过去两年意外的需求黑马',
          '年底矿山与冶炼厂谈判桌上的博弈直接定调来年利润',
        ],
        tail: [
          '这种长周期供给刚性决定了价格底部不断上移。',
          '矿商财务报表里折旧和资本支出压力一目了然。',
          '下游线缆厂只能咬牙接受原材料波动带来的资金占用。',
          '电网基础设施建设周期恰好与矿端缺口撞在一起。',
          '再生资源短期无法填补原生精炼铜的巨大缺口。',
          '二级市场估值逻辑正从单纯看产量转向看储量年限。',
          '地缘政策变动已经成为大宗研究员每天必盯的变量。',
          '物流中断一次就会在期货盘面上引发剧烈跨月价差。',
          '能源成本高企进一步锁定了边际矿山的现金成本线。',
          '绿色溢价目前更多停留在欧洲客户的长协试点阶段。',
          '贸易商趁机开展跨市搬砖套利迅速抹平区域价差。',
          '低库存格局下任何风吹草动都会被量化资金放大。',
          '电动化渗透率每提升一个百分点都意味着实打实的铜耗。',
          '算力基建把原本温和的工业金属变成了科技周期受益者。',
          '加工费走低最终倒逼高成本小炼厂主动停炉检修。',
        ],
      },
      {
        lead: [
          '集装箱船队交付潮',
          '红海绕行拉长航距',
          '苏伊士运河通行费',
          '美西码头自动化率',
          '欧线即期运价飙升',
          '班轮联盟航线重组',
          '甲醇双燃料新造船',
          '旧船拆解周期推迟',
          '空箱回流调度成本',
          '长协合同运价重签',
          '跨境电商包机分流',
          '港口拥堵滞期费用',
          '货代订舱违约条款',
          '近洋支线运力缺口',
          '海运碳税合规成本',
        ],
        body: [
          '前两年船东趁暴利下单的超大型箱船正密集下水交付',
          '改道好望角让亚欧单程航期硬生生拉长十四天左右',
          '运河管理局过境收入骤降折射出全球咽喉航道的脆弱',
          '劳资谈判与装卸设备升级节奏决定了美西港区吞吐上限',
          '红海局势叠加旺季提前出货把欧线即期运费推回高位',
          '几大航运巨头拆分重组联盟后正重新划分核心枢纽港',
          '绿色甲醇动力新船虽然减排亮眼但港口加注网络尚不完善',
          '高运价让船龄超过二十年的老旧货轮继续超期服役赚钱',
          '欧美卸货后空集装箱滞留内陆场站推高了亚洲缺箱溢价',
          '大型零售商在年度签约季被迫接受更高的固定运价底线',
          '高货值服饰与小家电纷纷转走航空包机避开海运延误',
          '鹿特丹与新加坡锚地排长队让船公司不得不加收拥堵费',
          '爆仓时期货代与船东围绕甩柜赔偿展开拉锯式博弈',
          '东南亚工厂承接转口贸易令区域内小船租金水涨船高',
          '欧洲航运碳排放配额收费正式计入每条航线的运营成本',
        ],
        tail: [
          '名义运力过剩就这样被拉长的航距暂时吸收掉了。',
          '每多绕行一周就意味着市场上凭空少掉一批有效舱位。',
          '全球供应链对少数海峡通道的依赖度再次暴露无遗。',
          '港口效率差一天就会像多米诺骨牌一样传遍内陆卡车。',
          '外贸工厂不得不把海运费波动重新写进出口报价单里。',
          '货主需要重新适应新联盟时代每周挂靠港口的微调。',
          '航运脱碳转型是一场需要万亿美元投入的漫长耐力赛。',
          '等运价回落到成本线以下老船拆解潮才会真正启动。',
          '箱管团队每天都在算怎么用最低成本把空箱运回华南。',
          '长协价与即期价倒挂时双方履约意愿都会经受严峻考验。',
          '跨境物流正在从单一拼便宜转向海空联运拼时效确定性。',
          '滞期费看似零碎攒在一起却能吃掉贸易商大半毛利。',
          '稳健的出口商开始把货量分散给三家以上船公司避险。',
          '亚洲区域产业链重构正在悄悄改写传统干支线运力配比。',
          '环保合规支出最终大概率会通过附加费转嫁给终端消费。',
        ],
      },
      {
        lead: [
          '成品油裂解价差',
          '亚洲炼厂检修旺季',
          '原油轻重质贴水',
          '页岩油单井衰减率',
          '海上浮仓套利窗口',
          '战略储备补库节奏',
          '航空煤油需求恢复',
          '化工轻烃原料替代',
          '船燃低硫油溢价',
          '汇率波动放大进口账',
          '资源国财政盈亏线',
          '主权基金逆周期投资',
          '通胀预期与利率联动',
          '套期保值保证金压力',
          '全章商品周期收官',
        ],
        body: [
          '汽油与柴油相对原油的加工利润直接指挥炼厂开工负荷',
          '春季集中停工检修短暂收紧了东亚成品油出口供应池',
          '重质含硫原油供应偏紧大幅收窄了不同油种之间的价差',
          '北美二叠纪盆地老井产量递减要求企业维持高频钻井',
          '当期货远月升水足够覆盖租船费时海上油轮秒变移动仓库',
          '主要消费国趁油价回调分批回补战略库存储备形成下方支撑',
          '国际长途航班班次全面回暖稳稳托住了航煤消费增速',
          '乙烷裂解路线凭借低成本持续挤压传统石脑油化工份额',
          '环保限硫令让低硫燃料油在新加坡加油港保持稳定升水',
          '美元指数走强会令新兴市场本币计价的能源进口账单暴涨',
          '中东产油国为了平衡财政预算对油价中枢存在天然诉求',
          '海湾主权财富基金正把能源顺差投向算力与新能源基建',
          '能源与工业金属同步涨价往往迫使央行推迟降息时间表',
          '剧烈单边行情里实体企业的期货套保账户面临追加保证金',
          '串联铜矿航运与能源三条主线就能看清实体经济的脉搏',
        ],
        tail: [
          '炼油厂每天都在根据裂解利润动态微调汽柴油收率。',
          '检修季结束后的复产斜率往往决定三季度库存拐点。',
          '复杂炼化装置吃粗粮的能力在此时展现出超额收益。',
          '资本纪律约束下美国页岩油已不再像过去那样盲目增产。',
          '贸易巨头靠精准测算储油成本在结构变化中稳赚无风险利差。',
          '这种托底买盘让原油市场很难长时间跌穿政策心理防线。',
          '出行消费韧性抵消了部分公路柴油需求放缓的压力。',
          '化工产业链的原料路线竞争归根到底拼的是上游资源禀赋。',
          '脱硫塔装机比例上升正在慢慢拉平高低硫燃料的价差曲线。',
          '汇率与商品价格的双重共振常常放大进口企业的财务波动。',
          '减产联盟内部的配额执行率依然是油市最敏感的风向标。',
          '资源财富跨代配置正在重塑全球长期资本的流向版图。',
          '宏观交易员因此把大宗商品指数视为通胀预期的温度计。',
          '风控成熟的龙头企业早已给套保头寸配齐了专项授信额度。',
          '希望今天这套跨品种拆解框架能帮你听懂未来的周期起伏。',
        ],
      },
    ];

    const makeCleanSection = (
      secIdx: number,
      opts?: { shortWithClose?: boolean }
    ): RewriteDraft => {
      const bank = secData[(secIdx - 1) % secData.length];
      const segs = opts?.shortWithClose
        ? [
            {
              id: 'bad-1',
              speaker: '主播',
              style: '匆忙收尾',
              text: '铜矿周期就简单说到这里，今天这章内容就全部讲完了，感谢大家收听，我们下期再见！',
            },
          ]
        : bank.lead.map((topic, i) => ({
            id: `sec-${secIdx}-${i + 1}`,
            speaker: '主播',
            style: i === 0 && secIdx === 1 ? '沉稳开场' : '深入分析',
            text: `先聚焦「${topic}」：第 ${secIdx}-${i + 1} 组一手统计指出，${bank.body[i]}，而且配合${bank.lead[(i + 4) % 15]}的同步变化来看，${bank.tail[i]}与此同时行业访谈还补充了关键背景，${bank.body[(i + 7) % 15]}，${bank.tail[(i + 5) % 15]}这也直接解释了跨季度产能与库存错配为何反复出现。`,
          }));
      return {
        title: '大宗商品周期与航运复盘',
        mode: 'solo',
        modeReason: '单人财经深度拆解',
        cast: [{ role: '主播', voiceId: '白桦', persona: '宏观大宗研究员' }],
        chapters: [
          {
            id: 'chapter-1',
            index: 1,
            title: chapter.title,
            timeRange: chapter.timeRange,
            format: '单人精讲',
            outline: [`第 ${secIdx} 节：${bank.lead[0]}`, `第 ${secIdx} 节：${bank.lead[1]}`],
            segments: segs,
          },
        ],
      };
    };

    const capturedTurns: Array<{ sec: number; input: string }> = [];
    const attemptsBySec = new Map<number, number>();
    const caller: ChapterWriterCaller = async ({ input }) => {
      const m = /当前为第 (\d+) \/ (\d+) 节/.exec(input);
      const sec = m ? Number(m[1]) : 1;
      const attempt = (attemptsBySec.get(sec) ?? 0) + 1;
      attemptsBySec.set(sec, attempt);
      capturedTurns.push({ sec, input });

      // Section 1 Turn 1: under-length AND premature closing -> triggers targeted repair!
      if (sec === 1 && attempt === 1) {
        return {
          rawJson: JSON.stringify(makeCleanSection(1, { shortWithClose: true })),
          keyTier: 'paid',
          failoverFromFree: false,
          inputTokens: 10_000,
          outputTokens: 300,
          cachedTokens: 0,
        };
      }
      return {
        rawJson: JSON.stringify(makeCleanSection(sec)),
        keyTier: 'paid',
        failoverFromFree: false,
        inputTokens: 12_000,
        outputTokens: 2_500,
        cachedTokens: 8_000,
      };
    };

    const res = await writeChapterScript(
      {
        lines,
        videoTitle: 'Commodity Cycles & Freight Rates',
        allChapters: [chapter],
        targetChapter: chapter,
        mode: 'solo',
        ttsEngine: 'gemini',
        recordUsageEnabled: false,
      },
      caller
    );

    assert.equal(res.sectionCount, 3);
    assert.equal(attemptsBySec.get(1), 2);
    assert.equal(res.qualityReport.passed, true, JSON.stringify(res.qualityReport.remainingIssues));

    // Verify targeted repair prompt on Section 1 Turn 2 included exact char-deficit & anti-premature-ending directives
    const sec1RepairTurn = capturedTurns.filter((t) => t.sec === 1)[1]?.input ?? '';
    assert.ok(sec1RepairTurn.includes('字数补足：当前仅'));
    assert.ok(sec1RepairTurn.includes('防提前收尾：当前是第 1/3 节'));

    // Verify Section 2 never saw any fake closing in lastTwoLines
    const sec2Input = capturedTurns.find((t) => t.sec === 2)?.input ?? '';
    assert.equal(sec2Input.includes('感谢大家收听'), false);
  });

  it('sets thinking_level: medium ONLY on gemini-helium (never flash-lite) with store: true, respects free-only policy, and falls back helium -> flash-lite on 429', async () => {
    // 1. SDK payload verification: thinking_level='medium' ONLY for gemini-helium, store: true for both
    const heliumParams = buildChapterInteractionParams({
      model: 'gemini-helium',
      systemInstruction: 'SYS',
      input: 'INP',
      enableSearch: false,
      schema: { type: 'object' },
    });
    assert.equal(heliumParams.store, true);
    assert.deepEqual(heliumParams.generation_config, { thinking_level: 'medium' });

    const liteParams = buildChapterInteractionParams({
      model: 'gemini-3.5-flash-lite',
      systemInstruction: 'SYS',
      input: 'INP',
      enableSearch: false,
      schema: { type: 'object' },
    });
    assert.equal(liteParams.store, true);
    assert.equal('generation_config' in liteParams, false);

    // 2. free-only policy defaults unpinned writer to flash-lite; explicit pin still respected
    const lines = makeTranscript(300, 20, 'Marine biology coral restoration');
    const chapter: ChapterOutlineEntry = {
      index: 1,
      title: '珊瑚礁白化修复与耐热藻类共生机制',
      startSec: 0,
      endSec: 300,
      timeRange: '00:00:00 - 00:05:00',
      outline: ['虫黄藻共生关系', '人工苗圃移植'],
      suggestedMode: 'solo',
    };
    const coralSegments = [
      '珊瑚虫本身几乎是透明的，绚丽色彩其实来自细胞内共生的虫黄藻，它们通过光合作用为整座礁盘提供超过九成的日常营养补给。',
      '海水持续升温超过阈值后，虫黄藻代谢会产生过量活性氧，珊瑚虫为了自保不得不把房客赶出体外，露出的白色钙质骨骼就是珊瑚白化。',
      '海洋生物学家在大堡礁和南海分别筛选天然耐高温株系，通过控制水温梯度在室内培养耐热藻类，帮助幼苗提前适应更暖的洋流环境。',
      '人工苗圃常采用海底绳网悬浮架，让断枝远离底部沉积淤泥与捕食螺类，成活率相比自然断枝翻了两倍以上且方便潜水员定期维护。',
      '在选址移植阶段，团队优先挑水交换充分且渔业干扰较少的礁坡，用海洋专用环保水泥把成长半年以上的珊瑚苗稳稳固定在基岩上。',
      '声学诱导技术是近年的有趣突破，研究船在水下回放健康珊瑚礁特有的鱼群虾类声景，能吸引漂流幼体主动游来定居并加快生态恢复。',
      '当然人工修复无法单独抵消全球碳排放带来的持续暖化，科学家强调移植工程本质是在为海洋生态系统争取宝贵的喘息与演化时间。',
      '结合社区渔民参与巡护与生态旅游收益分成，越来越多沿海小镇开始把保护活珊瑚礁视为比短期捕捞更可持续的长期生计资产。',
      '此外遥感卫星与水下摄影机器人正在把每周一次的礁盘体检自动化，一旦监测到局部水温异常就能第一时间启动遮阳帆与降温泵应急预案。',
      '科研团队还建立了跨海域珊瑚基因库，把关键造礁物种的配子液氮冷冻保存，确保即使极端厄尔尼诺反复冲击也能保住演化多样性火种。',
      '从海洋化学到渔村经济，珊瑚礁修复是一场多学科接力赛，每一次成功产卵都在提醒我们自然系统的韧性依然值得全力守护。',
      '普通潜水爱好者也能通过公民科学项目上传水下白化照片与水温记录，帮助科研机构以极低成本拼出实时海域健康地图。',
    ];
    const validCoralDraft = (): RewriteDraft => ({
      title: '珊瑚礁生态修复前沿',
      mode: 'solo',
      modeReason: '科普纪实适合单人讲述',
      cast: [{ role: '主播', voiceId: '白桦', persona: '海洋科普作者' }],
      chapters: [
        {
          id: 'chapter-1',
          index: 1,
          title: chapter.title,
          timeRange: chapter.timeRange,
          format: '单人精讲',
          outline: chapter.outline,
          segments: coralSegments.map((text, idx) => ({
            id: `c-${idx + 1}`,
            speaker: '主播',
            style: idx === 0 ? '沉稳开场' : '生动讲述',
            text,
          })),
        },
      ],
    });

    const freeOnlyModels: string[] = [];
    const freeOnlyRes = await writeChapterScript(
      {
        lines,
        videoTitle: 'Coral Reef Restoration',
        allChapters: [chapter],
        targetChapter: chapter,
        mode: 'solo',
        keyPolicy: 'free-only',
        ttsEngine: 'gemini',
        recordUsageEnabled: false,
      },
      async ({ model }) => {
        freeOnlyModels.push(model);
        return {
          rawJson: JSON.stringify(validCoralDraft()),
          keyTier: 'free',
          failoverFromFree: false,
        };
      }
    );
    assert.equal(freeOnlyRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.deepEqual(freeOnlyModels, ['gemini-3.5-flash-lite']);

    // 3. Unpinned gemini-helium gracefully falls back to gemini-3.5-flash-lite on HTTP 429 / quota exhaustion
    const fallbackCalls: string[] = [];
    const prevPaid = process.env.GEMINI_PAID_API_KEY;
    process.env.GEMINI_PAID_API_KEY = 'test-paid-key-writer-429';
    let fallbackRes: Awaited<ReturnType<typeof writeChapterScript>>;
    try {
      fallbackRes = await writeChapterScript(
        {
          lines,
          videoTitle: 'Coral Reef Restoration',
          allChapters: [chapter],
          targetChapter: chapter,
          mode: 'solo',
          keyPolicy: 'free-first-fallback-paid',
          ttsEngine: 'gemini',
          recordUsageEnabled: false,
        },
        async ({ model }) => {
          fallbackCalls.push(model);
          if (model === 'gemini-helium') {
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: daily quota reached'), {
              status: 429,
            });
          }
          return {
            rawJson: JSON.stringify(validCoralDraft()),
            keyTier: 'free',
            failoverFromFree: false,
          };
        }
      );
    } finally {
      if (prevPaid === undefined) delete process.env.GEMINI_PAID_API_KEY;
      else process.env.GEMINI_PAID_API_KEY = prevPaid;
    }
    assert.deepEqual(fallbackCalls, ['gemini-helium', 'gemini-3.5-flash-lite']);
    assert.equal(fallbackRes.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(fallbackRes.qualityReport.passed, true);

    // 4. Explicitly pinned model: 'gemini-helium' does NOT silently downgrade on 429
    await assert.rejects(
      () =>
        writeChapterScript(
          {
            lines,
            videoTitle: 'Coral Reef Restoration',
            allChapters: [chapter],
            targetChapter: chapter,
            mode: 'solo',
            model: 'gemini-helium',
            ttsEngine: 'gemini',
            recordUsageEnabled: false,
          },
          async () => {
            throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
          }
        ),
      /429 RESOURCE_EXHAUSTED/
    );
  });
});
