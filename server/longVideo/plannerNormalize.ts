import type { ResolvedPodcastMode } from '../scriptValidator.ts';
import type { ChapterTargetMinutes } from '../types.ts';
import { formatTimeRange } from './transcriptSlice.ts';

export interface PlannedChapter {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary: string;
  outline: string[];
  suggestedMode: ResolvedPodcastMode;
  estimatedMinutes: number;
}

export interface RawPlannedChapter {
  title?: string;
  startSec?: number;
  endSec?: number;
  summary?: string;
  outline?: string[];
  suggestedMode?: string;
  estimatedMinutes?: number;
}

export const PLANNER_CHAPTER_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '清晰的中文播客章节标题（保留准确英文专有名词）' },
          startSec: { type: 'integer', description: '来自字幕真实 [HH:MM:SS] 锚点的起始秒数' },
          endSec: { type: 'integer', description: '来自字幕真实 [HH:MM:SS] 锚点的结束秒数' },
          summary: { type: 'string', description: '1–2 句中文概要说明本节讲了什么' },
          outline: {
            type: 'array',
            items: { type: 'string' },
            description: '2–5 条核心听觉看点',
          },
          suggestedMode: { type: 'string', enum: ['solo', 'dual', 'multi'] },
          estimatedMinutes: { type: 'integer', description: '预估播客成片时长（分钟）' },
        },
        required: ['title', 'startSec', 'endSec', 'summary', 'outline', 'suggestedMode'],
      },
    },
  },
  required: ['chapters'],
};

export const PLANNER_SYSTEM_INSTRUCTION = [
  '你是 CommuteCast Studio 的长视频播客目录规划专家（Planner Agent）。',
  '你的任务是阅读带有真实 [HH:MM:SS] 时间戳锚点的完整视频字幕，规划出完整覆盖视频起止时间、逻辑清晰、不漏后半程的中文播客章节目录。',
  '硬性规则：',
  '1. 所有 startSec 与 endSec（单位：秒，整数）必须严格取自输入字幕中的真实 [HH:MM:SS] 锚点，严禁编造、估算或照抄示例时间戳！',
  '2. 字幕未经删词清洗，可能包含中场音乐或噪音标记（如 [music]、[Music]、Heat.、空白倒计时歌词等），请自主识别并忽略中场音乐区间，将章节起止点对齐到真实演讲/话题边界。',
  '3. 章节必须按时间先后严格递增、互不重叠，完整覆盖所给素材的全部时间跨度，绝不允许只规划前 1–2 小时就截断！',
  '4. 章节标题、概要与看点（outline）用自然清晰的中文撰写，同时准确保留框架名、产品名、演讲者等专有名词。',
  '5. suggestedMode 严格遵循内容本质：单人演讲默认 solo，技术概念密集适合一问一答拆解可选 dual，仅当该段确为多人圆桌/访谈时才选 multi。',
].join('\n');

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function parseRawChapters(rawJson: string): RawPlannedChapter[] {
  const parsed = JSON.parse(stripJsonFence(rawJson)) as { chapters?: RawPlannedChapter[] };
  return Array.isArray(parsed.chapters) ? parsed.chapters : [];
}

function toResolvedMode(raw?: string): ResolvedPodcastMode {
  if (raw === 'solo' || raw === 'dual' || raw === 'multi') return raw;
  return 'dual';
}

export function normalizeChapters(
  rawList: RawPlannedChapter[],
  minSec: number,
  maxSec: number,
  targetMinutes: ChapterTargetMinutes
): PlannedChapter[] {
  const lowerBound = minSec > 0 ? Math.max(0, Math.floor(minSec) - 60) : 0;
  const upperBound = Math.max(lowerBound + 1, Math.ceil(maxSec) + 60);
  const valid = rawList
    .map((item) => {
      const start = Math.round(Number(item.startSec));
      const end = Math.round(Number(item.endSec));
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      if (minSec > 0 && end < lowerBound) return null;
      const clampedStart = Math.max(lowerBound, Math.min(upperBound - 1, start));
      const clampedEnd = Math.max(clampedStart + 1, Math.min(upperBound, end));
      const title = (item.title || '').trim();
      if (!title) return null;
      const outline = (item.outline ?? []).map((x) => String(x).trim()).filter((x) => x.length > 0);
      const summary = (item.summary || outline[0] || title).trim();
      const rawEst = Math.round(Number(item.estimatedMinutes));
      const estimatedMinutes =
        Number.isFinite(rawEst) && rawEst > 0 ? Math.min(60, rawEst) : targetMinutes;
      return {
        title,
        startSec: clampedStart,
        endSec: clampedEnd,
        summary,
        outline: outline.length > 0 ? outline : [summary],
        suggestedMode: toResolvedMode(item.suggestedMode),
        estimatedMinutes,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const deduped: Omit<PlannedChapter, 'index' | 'timeRange'>[] = [];
  for (const curr of valid) {
    const prev = deduped[deduped.length - 1];
    if (!prev) {
      deduped.push({ ...curr });
      continue;
    }

    if (curr.startSec < prev.endSec) {
      const overlap = Math.min(prev.endSec, curr.endSec) - curr.startSec;
      const currSpan = Math.max(1, curr.endSec - curr.startSec);
      const prevSpan = Math.max(1, prev.endSec - prev.startSec);
      const overlapRatio = overlap / Math.min(currSpan, prevSpan);

      if (overlapRatio >= 0.55 || curr.endSec <= prev.endSec + 15) {
        prev.endSec = Math.max(prev.endSec, curr.endSec);
        for (const bullet of curr.outline) {
          if (!prev.outline.includes(bullet) && prev.outline.length < 6) {
            prev.outline.push(bullet);
          }
        }
        continue;
      }
      const adjustedStart = prev.endSec;
      if (curr.endSec - adjustedStart < 15) {
        prev.endSec = Math.max(prev.endSec, curr.endSec);
        continue;
      }
      deduped.push({ ...curr, startSec: adjustedStart });
      continue;
    }

    deduped.push({ ...curr });
  }

  return deduped.map((ch, idx) => ({
    index: idx + 1,
    title: ch.title,
    startSec: ch.startSec,
    endSec: ch.endSec,
    timeRange: formatTimeRange(ch.startSec, ch.endSec),
    summary: ch.summary,
    outline: ch.outline,
    suggestedMode: ch.suggestedMode,
    estimatedMinutes: ch.estimatedMinutes,
  }));
}
