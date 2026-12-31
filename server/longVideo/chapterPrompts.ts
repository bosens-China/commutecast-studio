import type {
  CastMember,
  ResolvedPodcastMode,
  RewriteChapterDraft,
  RewriteDraft,
} from '../scriptValidator.ts';
import { CANONICAL_MODE_INSTRUCTIONS } from '../skillExport.ts';
import type { PodcastMode, ScriptSegment } from '../types.ts';
import { dedupeOutlineBullets } from './chapterContinuity.ts';
import type { AdaptiveChapterBudget } from './durationBudget.ts';
import { type ChapterTranscriptSection, formatTimeRange } from './transcriptSlice.ts';

export { mergeChapterSections, splitOverlongSegments } from './chapterContinuity.ts';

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

const STATIC_SYSTEM_RULES = [
  '你是 CommuteCast Studio 资深中文播客总编与质量总监。请严格遵循下方完整 Skill v2 协议，并仅输出符合 JSON Schema 的结构化结果。',
  '按章精写补充硬约束：',
  '1. chapters 数组仅输出当前指定的 1 个目标章节，严格遵循 Glossary Lock 术语表，充分展开本节切片内的核心逻辑、推导与案例，严禁压缩成几百字大纲摘要。',
  '2. 每段只讲透 1 个小点（70–160 字，硬范围 15–240 字），严禁输出 < 15 字的孤立极短问句/应答词；严禁念出任何内部提示词或分节元术语（如「听觉小锚点/分节进度/下一节/上一节」）。',
  '3. 若正文出现冷门/非常规拼读英文专名，可在可选 pronunciation_hints 字段给出纯英文拼读或连字符拆读提示（严禁 IPA 音标 `/.../`）。',
].join('\n');

export function buildStaticProjectContext(params: {
  skillProtocol: string;
  catalogMarkdown: string;
  glossaryLockMarkdown?: string;
  listenerProfile?: string;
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

  const listenerProfileText = params.listenerProfile?.trim() ?? '';
  const staticProjectPrefix = [
    '## 项目共享静态上下文（全片通用，禁止随章节变动）',
    params.catalogMarkdown,
    params.glossaryLockMarkdown?.trim() || '',
    listenerProfileText
      ? `### 听众背景与讲解偏好（Listener Profile）\n以下为听众长期偏好，请在不违背原作者原意与事实的前提下，据此校准科普深度、因果铺垫与信息密度：\n${listenerProfileText}`
      : '',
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
  omitStaticPrefix?: boolean;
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
      `- 本节字数硬目标：请输出约 ${budget.targetCharsPerSection.toLocaleString('en-US')} 中文字（最低不少于 ${budget.minCharsPerSection.toLocaleString('en-US')} 字），全章 ${n} 节合计约 ${budget.targetChars.toLocaleString('en-US')} 字（约 ${budget.targetMinutes} 分钟真实成片音频，实测语速 ~${budget.charsPerMin} 字/分）。`,
      `- **严格切片范围铁律（防剧透/防越界）**：本节只能展开「下方第 ${k}/${n} 节原始字幕切片（${section!.timeRange}）」里实际出现的人物、观点、故事与数据；凡是只出现在全章背景路线图、尚未进入本节切片的后续讲者或议题，一律留给后续小节，严禁提前剧透或总结！`
    );
    if (isFirst) {
      sectionRoleRules.push(
        `- 本节定位（开篇节 1/${n}）：先做自然有吸引力的全章开场导入，然后只深入讲透**本节时间片内**的核心细节与案例；**严禁提前总结整章或剧透后续人物/议题，本节末尾严禁收官告别（如"综上所述/今天就聊到这里/感谢收听/下期见"），也严禁在台词中出现"下一节/上一节"等分节元术语**，自然停在当前要点即可。`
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
        `- 前序已讲要点（严禁复述、同义改写或再讲一遍）：\n${coveredText}`,
        `- 上一节最后两句台词（**仅用于承接语气与上下文参考，严禁重复、复述或同义改写这两句的内容！**）：\n${lastLinesText}`,
        '- **严禁重复开场白**：本节第一句严禁出现"大家好"、"欢迎收听"、"今天我们来聊"等开场寒暄！直接顺着上一节结尾切入本节新内容。'
      );
      if (isLast) {
        sectionRoleRules.push(
          `- 本节定位（收官节 ${n}/${n}）：先充分讲透本节原字幕切片内的新细节与案例（严禁复述前 ${n - 1} 节已讲过的主题或结语），最后用 2–3 段自然温暖的口语回顾与收束结束全章。`
        );
      } else {
        sectionRoleRules.push(
          `- 本节定位（中段节 ${k}/${n}）：**只讲透本节时间片内的新内容，严禁复述前序内容、严禁提前剧透后续议题，本节末尾严禁做全章总结或任何收官告别（如"综上所述/回顾今天/以上就是全部内容/感谢收听/下期见"），也严禁在台词里念出"下一节/上一节/这一节"**，讲完本片最后一个要点直接自然收住即可。`
        );
      }
    }
  } else {
    sectionRoleRules.push(
      `- 单章目标音频时长与字数预算：预计约 ${budget.targetMinutes} 分钟（按实测语速 ~${budget.charsPerMin} 字/分，目标约 ${budget.targetChars.toLocaleString('en-US')} 中文字，最低不少于 ${budget.minAcceptableChars.toLocaleString('en-US')} 字；${budget.strategyReason}）`
    );
  }

  const chapterOverviewLines = isMultiSection
    ? [
        params.targetChapter.summary
          ? `- 全章大背景概要（仅供定位语境，非本节必须覆盖清单）：${params.targetChapter.summary}`
          : '',
        params.targetChapter.outline.length > 0
          ? `- 全章参考路线图（**仅供背景定位，严禁在本节提前剧透、总结或硬塞未出现在下方本节字幕切片里的主题与人物**）：\n${params.targetChapter.outline.map((b) => `  - ${b}`).join('\n')}`
          : '',
      ]
    : [
        params.targetChapter.summary ? `- 章节概要：${params.targetChapter.summary}` : '',
        params.targetChapter.outline.length > 0
          ? `- 规划要点：\n${params.targetChapter.outline.map((b) => `  - ${b}`).join('\n')}`
          : '',
      ];

  const dynamicChapterTail = [
    '## 当前目标章节任务（仅本段随章节变化）',
    `- 目标章节序号：第 ${params.targetChapter.index} 章`,
    `- 目标章节标题：${params.targetChapter.title}`,
    `- 目标时间范围：${params.targetTimeRange}`,
    params.targetChapter.suggestedMode
      ? `- 规划建议形式：${params.targetChapter.suggestedMode}`
      : '',
    ...chapterOverviewLines,
    params.targetChapter.densityReason
      ? `- 时长密度依据：${params.targetChapter.densityReason}`
      : '',
    `- 播客形式要求：${CANONICAL_MODE_INSTRUCTIONS[continuity?.lockedMode ?? params.requestedMode]}`,
    `- 原素材片段实测说话人数：${params.sourceDetectedSpeakers} 人`,
    ...sectionRoleRules,
    params.customNote?.trim() ? `- 用户额外偏好：${params.customNote.trim()}` : '',
    `- 输出要求：请仅针对「第 ${params.targetChapter.index} 章」输出 1 个饱满章节（chapters 数组长度严格为 1，index=${params.targetChapter.index}，timeRange="${params.targetTimeRange}"），${isMultiSection ? `本节仅覆盖第 ${k}/${n} 节切片（${section!.timeRange}）内的真实细节、推导与案例，切勿提前总结整章，` : '保留该时间段内全部干货细节、推导过程与案例，'}忽略片段中可能出现的中场音乐标记（如 [music] / [applause]）。`,
    `### ${isMultiSection ? `本章第 ${k}/${n} 节带时间戳原始字幕切片（含边界衔接缓冲，无删词）` : `本章带时间戳原始字幕切片（含前后 ${params.paddingSec} 秒衔接缓冲，无删词）`}\n---\n${params.sliceTimestampedText}\n---`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return params.omitStaticPrefix
    ? dynamicChapterTail
    : `${params.staticProjectPrefix}\n\n---\n\n${dynamicChapterTail}`;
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
  const mergedOutline = dedupeOutlineBullets(
    draft.chapters.flatMap((c) => c.outline),
    8
  );
  return {
    ...first,
    index: target.index,
    title: target.title || first.title,
    timeRange: fallbackRange,
    outline: mergedOutline.length > 0 ? mergedOutline : first.outline,
    segments: draft.chapters.flatMap((c) => c.segments),
  };
}
