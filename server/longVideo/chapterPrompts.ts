import type { RewriteChapterDraft, RewriteDraft } from '../scriptValidator.ts';
import { formatChapterTargetGuidance } from '../skillExport.ts';
import type { ChapterTargetMinutes, PodcastMode } from '../types.ts';
import { formatTimeRange } from './transcriptSlice.ts';

export interface ChapterOutlineEntry {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary?: string;
  outline: string[];
  suggestedMode?: PodcastMode;
}

export interface ChapterWriterTurn {
  role: 'user' | 'model';
  content: string;
}

const MODE_INSTRUCTIONS: Record<PodcastMode, string> = {
  auto: '按本章内容本质与规划建议自动判断：单人演讲默认 solo；概念密集适合追问拆解可选 dual；严禁单人素材强行编造 multi！',
  solo: '必须输出 solo（单人电台精讲）：严格 1 位角色（如「主播」）。',
  dual: '必须输出 dual（双人深度对谈）：严格 2 位角色（如「主播」与「搭档」）。',
  multi: '必须输出 multi（多人圆桌访谈）：2 至 4 位清晰角色。',
};

const STATIC_SYSTEM_RULES = [
  '你是 CommuteCast Studio 资深中文播客总编与质量总监，听众正在开车通勤、做家务、健身运动或散步，完全不看屏幕。必须严格遵循下方 Skill v2 协议输出符合 JSON Schema 的结构化结果。',
  '核心硬性约束：',
  '1. 严格忠实原作者原意与事实，完整保留核心观点、论证主线与关键数据，严禁编造或歪曲。',
  '2. 去除所有视觉指代词（看屏幕/如图/点击按钮）、Markdown 符号（**、```）、URL 与舞台动作括号（（笑声）/[鼓掌]）。',
  '3. 代码演示讲「输入→转换→解决的痛点」；架构图按「数据从入口到出口」顺次口播；性能图转为「快了多少倍 + 体感类比」。',
  '4. 首次出现生僻技术词/缩写时，用 1 句大白话交代背景与作用；如开启联网搜索，优先核实不确定术语与人名。',
  '5. 深度本地化与发音友好：避免让 TTS 读劈叉的符号堆叠；每段只讲透 1 个小点（70–150 字，硬上限 ≤ 240 字），每 2–3 个要点穿插一句听觉回顾锚点。',
  '6. 角色名纯净不含〔〕括号；原素材为单人演讲时严禁编造多人圆桌（multi）。',
  '7. 当前为长视频「按章精写」任务：chapters 数组必须仅输出当前指定的 1 个目标章节，按目标成片时长写饱满，不要重复写其他章节内容。',
].join('\n');

export function buildChapterWriterPrompts(params: {
  skillProtocol: string;
  catalogMarkdown: string;
  videoTitle: string;
  videoDescription?: string;
  allChapters: ChapterOutlineEntry[];
  targetChapter: ChapterOutlineEntry;
  targetTimeRange: string;
  requestedMode: PodcastMode;
  sourceDetectedSpeakers: number;
  targetMinutes: ChapterTargetMinutes;
  customNote?: string;
  paddingSec: number;
  sliceTimestampedText: string;
}): { systemInstruction: string; initialUserInput: string } {
  const systemInstruction = `${STATIC_SYSTEM_RULES}\n---\n${params.skillProtocol.trim()}`;

  const outlineTable = params.allChapters
    .map((ch) => {
      const num = String(ch.index).padStart(2, '0');
      const range = ch.timeRange || formatTimeRange(ch.startSec, ch.endSec);
      const summary = ch.summary?.trim() ? `｜${ch.summary.trim()}` : '';
      return `- 章节 ${num}｜${range}｜${ch.title}${summary}`;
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

  const dynamicChapterTail = [
    '## 当前目标章节任务（仅本段随章节变化）',
    `- 目标章节序号：第 ${params.targetChapter.index} 章`,
    `- 目标章节标题：${params.targetChapter.title}`,
    `- 目标时间范围：${params.targetTimeRange}`,
    params.targetChapter.suggestedMode
      ? `- 规划建议形式：${params.targetChapter.suggestedMode}`
      : '',
    params.targetChapter.summary ? `- 章节概要：${params.targetChapter.summary}` : '',
    params.targetChapter.outline.length > 0
      ? `- 规划要点：\n${params.targetChapter.outline.map((b) => `  - ${b}`).join('\n')}`
      : '',
    `- 播客形式要求：${MODE_INSTRUCTIONS[params.requestedMode]}`,
    `- 原素材片段实测说话人数：${params.sourceDetectedSpeakers} 人`,
    `- 单章目标音频时长与字数预算：${formatChapterTargetGuidance(params.targetMinutes)}`,
    params.customNote?.trim() ? `- 用户额外偏好：${params.customNote.trim()}` : '',
    `- 输出要求：请仅针对「第 ${params.targetChapter.index} 章」输出 1 个饱满章节（chapters 数组长度严格为 1，index=${params.targetChapter.index}，timeRange="${params.targetTimeRange}"），保留该时间段内全部干货细节与案例，忽略片段中可能出现的中场音乐标记（如 [music] / Heat.）。`,
    `### 本章带时间戳原始字幕切片（含前后 ${params.paddingSec} 秒衔接缓冲，无删词）\n---\n${params.sliceTimestampedText}\n---`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    systemInstruction,
    initialUserInput: `${staticProjectPrefix}\n\n---\n\n${dynamicChapterTail}`,
  };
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
