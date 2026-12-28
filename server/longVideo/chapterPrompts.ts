import type {
  CastMember,
  ResolvedPodcastMode,
  RewriteChapterDraft,
  RewriteDraft,
  ValidationIssue,
} from '../scriptValidator.ts';
import type { PodcastMode, ScriptSegment } from '../types.ts';
import type { AdaptiveChapterBudget } from './durationBudget.ts';
import { type ChapterTranscriptSection, formatTimeRange } from './transcriptSlice.ts';

export interface ChapterOutlineEntry {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary?: string;
  outline: string[];
  suggestedMode?: PodcastMode;
  estimatedMinutes?: number;
  recommendedMinutes?: number;
  densityReason?: string;
}

export interface ChapterWriterTurn {
  role: 'user' | 'model';
  content: string;
}

export interface SectionContinuityBridge {
  lockedMode: ResolvedPodcastMode;
  lockedCast: CastMember[];
  coveredBullets: string[];
  lastTwoLines: ScriptSegment[];
}

const MODE_INSTRUCTIONS: Record<PodcastMode, string> = {
  auto: '按本章内容本质与规划建议自动判断：单人演讲默认 solo；概念密集适合追问拆解可选 dual；严禁单人素材强行编造 multi！',
  solo: '必须输出 solo（单人电台精讲）：严格 1 位角色（如「主播」）。',
  dual: '必须输出 dual（双人深度对谈）：严格 2 位角色（如「主播」与「搭档」）。',
  multi: '必须输出 multi（多人圆桌访谈）：2 至 4 位清晰角色。',
};

const REPEATED_OPENING_REGEX =
  /^(?:大家好|各位(?:听众|朋友)?大家好|哈喽大家好|欢迎(?:回到|收听|来到)|早上好[，,！!]?\s*欢迎收听|你好[，,！!]?\s*欢迎收听)/;

const STATIC_SYSTEM_RULES = [
  '你是 CommuteCast Studio 资深中文播客总编与质量总监，听众正在开车通勤、做家务、健身运动或散步，完全不看屏幕。必须严格遵循下方 Skill v2 协议输出符合 JSON Schema 的结构化结果。',
  '核心硬性约束：',
  '1. 严格忠实原作者原意与事实，完整保留核心观点、论证主线与关键数据，严禁编造或歪曲。',
  '2. 去除所有视觉指代词（看屏幕/如图/点击按钮）、Markdown 符号（**、```）、URL 与舞台动作括号（（笑声）/[鼓掌]）。',
  '3. 代码演示讲「输入→转换→解决的痛点」；架构图按「数据从入口到出口」顺次口播；性能图转为「快了多少倍 + 体感类比」。',
  '4. 首次出现生僻技术词/缩写时，用 1 句大白话交代背景与作用；如开启联网搜索，优先核实不确定术语与人名。',
  '5. 深度本地化与发音友好：避免让 TTS 读劈叉的符号堆叠；每段只讲透 1 个小点（70–160 字，硬上限 ≤ 240 字），每 2–3 个要点穿插一句听觉回顾锚点。',
  '6. 角色名纯净不含〔〕括号；原素材为单人演讲时严禁编造多人圆桌（multi）。',
  '7. 当前为长视频「按章精写」任务：chapters 数组必须仅输出当前指定的 1 个目标章节，充分展开细节、案例、推导与类比，严禁浓缩成几百字大纲摘要！',
].join('\n');

export function buildStaticProjectContext(params: {
  skillProtocol: string;
  catalogMarkdown: string;
  videoTitle: string;
  videoDescription?: string;
  allChapters: ChapterOutlineEntry[];
}): { systemInstruction: string; staticProjectPrefix: string } {
  const systemInstruction = `${STATIC_SYSTEM_RULES}\n---\n${params.skillProtocol.trim()}`;

  const outlineTable = params.allChapters
    .map((ch) => {
      const num = String(ch.index).padStart(2, '0');
      const range = ch.timeRange || formatTimeRange(ch.startSec, ch.endSec);
      const mins = ch.recommendedMinutes ?? ch.estimatedMinutes;
      const minNote = mins ? `｜预计约 ${Math.round(mins)} 分钟` : '';
      const summary = ch.summary?.trim() ? `｜${ch.summary.trim()}` : '';
      return `- 章节 ${num}｜${range}｜${ch.title}${minNote}${summary}`;
    })
    .join('\n');

  const staticProjectPrefix = [
    '## 项目共享静态上下文（全片通用，禁止随章节变动）',
    params.catalogMarkdown,
    `### 视频总标题\n${params.videoTitle.trim()}`,
    params.videoDescription?.trim()
      ? `### 视频简介\n---\n${params.videoDescription.trim().slice(0, 6000)}\n---`
      : '',
    `### 全片已规划章节总目录（共 ${params.allChapters.length} 章）\n${outlineTable}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, staticProjectPrefix };
}

export function buildChapterSectionInput(params: {
  staticProjectPrefix: string;
  targetChapter: ChapterOutlineEntry;
  targetTimeRange: string;
  requestedMode: PodcastMode;
  sourceDetectedSpeakers: number;
  budget: AdaptiveChapterBudget;
  customNote?: string;
  paddingSec: number;
  section?: ChapterTranscriptSection;
  sliceTimestampedText: string;
  continuity?: SectionContinuityBridge;
}): string {
  const { budget, section, continuity } = params;
  const isMultiSection = Boolean(section && section.totalSections > 1);
  const k = section?.sectionIndex ?? 1;
  const n = section?.totalSections ?? 1;
  const isFirst = k === 1;
  const isLast = k === n;

  const sectionRoleRules: string[] = [];
  if (isMultiSection) {
    sectionRoleRules.push(
      `- 分节精写进度：当前为第 ${k} / ${n} 节（对应本节字幕时间轴 ${section!.timeRange}）`,
      `- 本节字数硬目标：请输出约 ${budget.targetCharsPerSection.toLocaleString('en-US')} 中文字（最低不少于 ${budget.minCharsPerSection.toLocaleString('en-US')} 字），全章 ${n} 节合计约 ${budget.targetChars.toLocaleString('en-US')} 字（约 ${budget.targetMinutes} 分钟真实成片音频，实测语速 ~${budget.charsPerMin} 字/分）。`
    );
    if (isFirst) {
      sectionRoleRules.push(
        '- 本节定位（开篇节 1/' +
          n +
          '）：先做自然有吸引力的全章开场导入，然后深入讲透本节全部技术细节与案例；**本节末尾严禁收官告别或说"感谢收听/下期见"**，自然过渡引出下一节内容即可。'
      );
    } else {
      const castDesc = continuity!.lockedCast
        .map((c) => `${c.role}（voice_id: ${c.voiceId}｜${c.persona}）`)
        .join('；');
      const lastLinesText = continuity!.lastTwoLines
        .map((s) => `  〔${s.speaker}〕${s.text}`)
        .join('\n');
      const coveredText =
        continuity!.coveredBullets.length > 0
          ? continuity!.coveredBullets.map((b) => `  - ${b}`).join('\n')
          : '  - 已完成前序小节核心铺垫';

      sectionRoleRules.push(
        `- 角色与形式锁定（必须严格延续第 1 节）：mode="${continuity!.lockedMode}"，cast=${castDesc}，严禁更改角色名或增减说话人！`,
        `- 前序已讲要点（切勿重复赘述）：\n${coveredText}`,
        `- 上一节最后两句台词（请无缝紧接此语境往下聊）：\n${lastLinesText}`,
        '- **严禁重复开场白**：本节第一句严禁出现"大家好"、"欢迎收听"、"今天我们来聊"等开场寒暄！直接顺着上一节结尾自然接话切入本节干货。'
      );
      if (isLast) {
        sectionRoleRules.push(
          '- 本节定位（收官节 ' +
            n +
            '/' +
            n +
            '）：先充分讲透本节原字幕细节，最后用 2–3 段自然温暖的听觉要点回顾与收束结束全章。'
        );
      } else {
        sectionRoleRules.push(
          '- 本节定位（中段节 ' +
            k +
            '/' +
            n +
            '）：保持深入节奏，本节末尾严禁说"感谢收听/下期见/以上就是全部内容"，自然过渡到下一节。'
        );
      }
    }
  } else {
    sectionRoleRules.push(
      `- 单章目标音频时长与字数预算：预计约 ${budget.targetMinutes} 分钟（按实测语速 ~${budget.charsPerMin} 字/分，目标约 ${budget.targetChars.toLocaleString('en-US')} 中文字，最低不少于 ${budget.minAcceptableChars.toLocaleString('en-US')} 字；${budget.strategyReason}）`
    );
  }

  const dynamicChapterTail = [
    '## 当前目标章节任务（仅本段随章节变化）',
    `- 目标章节序号：第 ${params.targetChapter.index} 章`,
    `- 目标章节标题：${params.targetChapter.title}`,
    `- 目标时间范围：${params.targetTimeRange}`,
    params.targetChapter.suggestedMode
      ? `- 规划建议形式：${params.targetChapter.suggestedMode}`
      : '',
    params.targetChapter.summary ? `- 章节概要：${params.targetChapter.summary}` : '',
    params.targetChapter.densityReason
      ? `- 时长密度依据：${params.targetChapter.densityReason}`
      : '',
    params.targetChapter.outline.length > 0
      ? `- 规划要点：\n${params.targetChapter.outline.map((b) => `  - ${b}`).join('\n')}`
      : '',
    `- 播客形式要求：${MODE_INSTRUCTIONS[continuity?.lockedMode ?? params.requestedMode]}`,
    `- 原素材片段实测说话人数：${params.sourceDetectedSpeakers} 人`,
    ...sectionRoleRules,
    params.customNote?.trim() ? `- 用户额外偏好：${params.customNote.trim()}` : '',
    `- 输出要求：请仅针对「第 ${params.targetChapter.index} 章」输出 1 个饱满章节（chapters 数组长度严格为 1，index=${params.targetChapter.index}，timeRange="${params.targetTimeRange}"），保留该时间段内全部干货细节、推导过程与案例，忽略片段中可能出现的中场音乐标记（如 [music] / Heat.）。`,
    `### ${isMultiSection ? `本章第 ${k}/${n} 节带时间戳原始字幕切片（含边界衔接缓冲，无删词）` : `本章带时间戳原始字幕切片（含前后 ${params.paddingSec} 秒衔接缓冲，无删词）`}\n---\n${params.sliceTimestampedText}\n---`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return `${params.staticProjectPrefix}\n\n---\n\n${dynamicChapterTail}`;
}

export function composeTurnsInput(turns: ChapterWriterTurn[]): string {
  if (turns.length === 1) return turns[0].content;
  return turns
    .map((t, idx) =>
      t.role === 'model'
        ? `【上一轮生成草稿 #${idx}】\n${t.content}`
        : idx === 0
          ? t.content
          : `【质检返工修复指令】\n${t.content}`
    )
    .join('\n\n---\n\n');
}

export function consolidateSingleChapter(
  draft: RewriteDraft,
  target: ChapterOutlineEntry
): RewriteChapterDraft {
  const first = draft.chapters[0];
  const fallbackRange = target.timeRange || formatTimeRange(target.startSec, target.endSec);
  if (!first) {
    return {
      id: `ch-${target.index}`,
      index: target.index,
      title: target.title || draft.title,
      timeRange: fallbackRange,
      format: draft.mode,
      outline: target.outline,
      segments: [],
    };
  }
  if (draft.chapters.length === 1) {
    return { ...first, index: target.index, timeRange: first.timeRange || fallbackRange };
  }
  const mergedOutline = Array.from(new Set(draft.chapters.flatMap((c) => c.outline))).slice(0, 8);
  return {
    ...first,
    index: target.index,
    title: target.title || first.title,
    timeRange: fallbackRange,
    outline: mergedOutline.length > 0 ? mergedOutline : first.outline,
    segments: draft.chapters.flatMap((c) => c.segments),
  };
}

export function validateSectionContinuity(
  chapter: RewriteChapterDraft,
  sectionIndex: number,
  continuity?: SectionContinuityBridge,
  actualMode?: RewriteDraft['mode']
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (sectionIndex <= 1 || !continuity) return issues;

  if (actualMode && actualMode !== continuity.lockedMode) {
    issues.push({
      rule: 'role_mode_compliance',
      message: `第 ${sectionIndex} 节播客模式为 ${actualMode}，与第 1 节锁定的 ${continuity.lockedMode} 不一致，请保持同一模式继续。`,
    });
  }

  const firstText = chapter.segments[0]?.text.trim() ?? '';
  if (firstText && REPEATED_OPENING_REGEX.test(firstText)) {
    issues.push({
      rule: 'audio_hygiene',
      message: `当前为第 ${sectionIndex} 节续写，首句出现重复开场白（「${firstText.slice(0, 20)}...」），请删除寒暄直接紧接上一节结尾继续讲述。`,
    });
  }

  const allowedSpeakers = new Set(continuity.lockedCast.map((c) => c.role.trim()));
  const presentSpeakers = new Set(chapter.segments.map((s) => s.speaker.trim()).filter(Boolean));
  const unexpected = Array.from(presentSpeakers).find((spk) => !allowedSpeakers.has(spk));
  if (unexpected) {
    issues.push({
      rule: 'role_mode_compliance',
      message: `第 ${sectionIndex} 节出现未在第 1 节定义的角色「${unexpected}」，必须严格沿用已锁定角色：${Array.from(allowedSpeakers).join('、')}。`,
    });
  }
  if (continuity.lockedMode === 'dual' && presentSpeakers.size < 2) {
    issues.push({
      rule: 'role_mode_compliance',
      message: `第 ${sectionIndex} 节已锁定 dual（双人对谈），必须包含全部 2 位角色互动（${Array.from(allowedSpeakers).join('、')}）。`,
    });
  }

  return issues;
}

export function mergeChapterSections(
  sections: RewriteChapterDraft[],
  target: ChapterOutlineEntry
): RewriteChapterDraft {
  const first = sections[0];
  const fallbackRange = target.timeRange || formatTimeRange(target.startSec, target.endSec);
  const allSegments = sections
    .flatMap((s) => s.segments)
    .map((seg, idx) => ({
      ...seg,
      id: `seg-${idx + 1}`,
    }));
  const mergedOutline = Array.from(
    new Set(
      sections
        .flatMap((s) => s.outline)
        .map((o) => o.trim())
        .filter(Boolean)
    )
  ).slice(0, 10);

  return {
    ...first,
    id: `chapter-${target.index}`,
    index: target.index,
    title: target.title || first.title,
    timeRange: fallbackRange,
    outline: mergedOutline.length > 0 ? mergedOutline : first.outline,
    segments: allSegments,
  };
}
