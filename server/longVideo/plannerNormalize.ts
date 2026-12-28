import type { ResolvedPodcastMode } from '../scriptValidator.ts';
import type { ChapterTargetMinutes, TranscriptLine } from '../types.ts';
import {
  MAX_LONG_MINUTES,
  MIN_LONG_MINUTES,
  resolveAdaptiveChapterBudget,
} from './durationBudget.ts';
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
  recommendedMinutes: number;
  densityReason: string;
}

export interface RawPlannedChapter {
  title?: string;
  startSec?: number;
  endSec?: number;
  summary?: string;
  outline?: string[];
  suggestedMode?: string;
  estimatedMinutes?: number;
  recommendedMinutes?: number;
  densityReason?: string;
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
          recommendedMinutes: {
            type: 'integer',
            description:
              'AI 依真实成片语速与内容密度决定的建议播客成片时长（分钟）：长视频章节 30–60 分钟，短素材按原长比例不注水',
          },
          densityReason: {
            type: 'string',
            description:
              '1 句简短中文说明为何推荐该成片时长（如：原片段 78 分钟且涵盖 3 场硬核架构演讲，适合 48 分钟深度拆解）',
          },
          estimatedMinutes: {
            type: 'integer',
            description: '兼容字段，与 recommendedMinutes 一致',
          },
        },
        required: [
          'title',
          'startSec',
          'endSec',
          'summary',
          'outline',
          'suggestedMode',
          'recommendedMinutes',
          'densityReason',
        ],
      },
    },
  },
  required: ['chapters'],
};

export const PLANNER_SYSTEM_INSTRUCTION = [
  '你是 CommuteCast Studio 的长视频播客目录规划专家（Planner Agent）。',
  '你的任务是阅读带有真实 [HH:MM:SS] 时间戳锚点的完整视频字幕，规划出完整覆盖视频起止时间、逻辑清晰、不漏后半程的中文播客章节目录，并为每一章给出科学的成片音频时长建议（recommendedMinutes）。',
  '实测中文成片语速基准（含停顿）：Gemini/本地克隆 TTS 约 295 字/分、MiMo 约 255 字/分（跨引擎均值 ~280 字/分）。即 30 分钟音频约 8,000–8,900 字，45 分钟约 11,500–13,300 字，60 分钟约 15,300–17,700 字。',
  '硬性规则：',
  '1. 所有 startSec 与 endSec（单位：秒，整数）必须严格取自输入字幕中的真实 [HH:MM:SS] 锚点，严禁编造、估算或照抄示例时间戳！',
  '2. 字幕未经删词清洗，可能包含中场音乐或噪音标记（如 [music]、[Music]、Heat.、空白倒计时歌词等），请自主识别并忽略中场音乐区间，将章节起止点对齐到真实演讲/话题边界。',
  '3. 章节必须按时间先后严格递增、互不重叠，完整覆盖所给素材的全部时间跨度，绝不允许只规划前 1–2 小时就截断！',
  '4. 超长视频（> 60 分钟，如 10 小时技术大会）必须将相邻相关演讲归组为「厚实主题大章」（每章覆盖约 60–100 分钟原始素材，例如 10 小时大会合并为约 7–9 个饱满主题章，严禁切成十几分钟一个的碎章导致无法撑起 30–60 分钟深度播客！）。',
  '5. 每章必须根据真实原素材跨度与信息密度给出 recommendedMinutes（整数）与简洁 densityReason：',
  '   - 长章节落在 30–60 分钟区间：原素材 35–55 分钟或综述向 -> 约 30–38 分钟；原素材 60–85 分钟且含架构/案例/对比 -> 约 40–50 分钟；原素材 85–110 分钟且高密硬核/多场深度分享 -> 约 52–60 分钟。',
  '   - 若原视频本身不足 25 分钟，则按原长比例给出 10–25 分钟，严禁为凑时长注水。',
  '6. 章节标题、概要与看点（outline）用自然清晰的中文撰写，同时准确保留框架名、产品名、演讲者等专有名词。',
  '7. suggestedMode 严格遵循内容本质：单人演讲默认 solo，技术概念密集适合一问一答拆解可选 dual，仅当该段确为多人圆桌/访谈时才选 multi。',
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

function resolveChapterRecommendedMinutes(params: {
  rawRecommended?: number;
  rawEstimated?: number;
  chapterSpanSec: number;
  totalSpanSec: number;
  targetMinutes: ChapterTargetMinutes;
}): { minutes: number; defaultReason: string } {
  const rawCandidate =
    typeof params.rawRecommended === 'number' &&
    Number.isFinite(params.rawRecommended) &&
    params.rawRecommended > 0
      ? Math.round(params.rawRecommended)
      : typeof params.rawEstimated === 'number' &&
          Number.isFinite(params.rawEstimated) &&
          params.rawEstimated > 0
        ? Math.round(params.rawEstimated)
        : undefined;

  // Estimate proportional source chars (~750 chars/min typical transcript) for budget calibration
  const approxChars = Math.round((params.chapterSpanSec / 60) * 750);
  const isWholeVideoShort = params.totalSpanSec > 0 && params.totalSpanSec < 1500;
  const effectiveDurationSec = isWholeVideoShort
    ? params.chapterSpanSec
    : Math.max(params.chapterSpanSec, 1800);

  const budget = resolveAdaptiveChapterBudget({
    sourceDurationSec: effectiveDurationSec,
    sourceCharCount: isWholeVideoShort ? approxChars : Math.max(16_000, approxChars),
    aiRecommendedMinutes: rawCandidate,
    fallbackTargetMinutes: params.targetMinutes,
  });

  const clamped = isWholeVideoShort
    ? budget.targetMinutes
    : Math.max(MIN_LONG_MINUTES, Math.min(MAX_LONG_MINUTES, budget.targetMinutes));

  return {
    minutes: clamped,
    defaultReason: `原片段约 ${Math.max(1, Math.round(params.chapterSpanSec / 60))} 分钟，${budget.strategyReason}`,
  };
}

export function normalizeChapters(
  rawList: RawPlannedChapter[],
  minSec: number,
  maxSec: number,
  targetMinutes: ChapterTargetMinutes
): PlannedChapter[] {
  const lowerBound = minSec > 0 ? Math.max(0, Math.floor(minSec) - 60) : 0;
  const upperBound = Math.max(lowerBound + 1, Math.ceil(maxSec) + 60);
  const totalSpanSec = Math.max(0, maxSec - minSec);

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
      const resolved = resolveChapterRecommendedMinutes({
        rawRecommended: item.recommendedMinutes,
        rawEstimated: item.estimatedMinutes,
        chapterSpanSec: clampedEnd - clampedStart,
        totalSpanSec,
        targetMinutes,
      });
      const densityReason = (item.densityReason || '').trim() || resolved.defaultReason;
      return {
        title,
        startSec: clampedStart,
        endSec: clampedEnd,
        summary,
        outline: outline.length > 0 ? outline : [summary],
        suggestedMode: toResolvedMode(item.suggestedMode),
        estimatedMinutes: resolved.minutes,
        recommendedMinutes: resolved.minutes,
        densityReason,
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
        prev.recommendedMinutes = Math.max(prev.recommendedMinutes, curr.recommendedMinutes);
        prev.estimatedMinutes = prev.recommendedMinutes;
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
    recommendedMinutes: ch.recommendedMinutes,
    densityReason: ch.densityReason,
  }));
}

const NOISE_ONLY_REGEX = /\[(?:music|applause|laughter|silence)\]|heat\.|♪/gi;
const MIN_SPOKEN_CHARS_FOR_GAP = 400;
const MAX_MERGED_GAP_CHAPTER_SEC = 5400; // 90 min raw footage cap per recovered chapter

function inspectGapSpokenContent(
  lines: TranscriptLine[],
  startSec: number,
  endSec: number
): { spokenChars: number; firstSec: number; lastSec: number } {
  let spokenChars = 0;
  let firstSec = -1;
  let lastSec = -1;
  for (const line of lines) {
    if (line.startSec < startSec || line.startSec > endSec) continue;
    const cleaned = line.text.replace(NOISE_ONLY_REGEX, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    spokenChars += cleaned.length;
    if (firstSec === -1) firstSec = line.startSec;
    lastSec = line.startSec;
  }
  return { spokenChars, firstSec, lastSec };
}

function mergeFallbackSegmentsForGap(
  segments: PlannedChapter[],
  gapStart: number,
  gapEnd: number
): RawPlannedChapter[] {
  const clipped = segments
    .map((seg) => ({
      ...seg,
      startSec: Math.max(gapStart, seg.startSec),
      endSec: Math.min(gapEnd, seg.endSec),
    }))
    .filter((seg) => seg.endSec - seg.startSec >= 60)
    .sort((a, b) => a.startSec - b.startSec);

  if (clipped.length === 0) return [];

  const groups: PlannedChapter[][] = [];
  let current: PlannedChapter[] = [];
  for (const seg of clipped) {
    if (current.length > 0 && seg.endSec - current[0].startSec > MAX_MERGED_GAP_CHAPTER_SEC) {
      groups.push(current);
      current = [];
    }
    current.push(seg);
  }
  if (current.length > 0) groups.push(current);

  return groups.map((group) => {
    const startSec = group[0].startSec;
    const endSec = group[group.length - 1].endSec;
    const titles = Array.from(new Set(group.map((g) => g.title.trim()).filter(Boolean)));
    const title =
      titles.length <= 2 ? titles.join(' 与 ') : `${titles[0]} 等 ${titles.length} 场主题分享`;
    const outline = Array.from(new Set(group.flatMap((g) => g.outline))).slice(0, 6);
    const summary = group
      .map((g) => g.summary.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join('；');
    return {
      title,
      startSec,
      endSec,
      summary: summary || title,
      outline: outline.length > 0 ? outline : [title],
      suggestedMode: group.some((g) => g.suggestedMode === 'dual')
        ? 'dual'
        : group[0].suggestedMode,
    };
  });
}

export function fillChapterTimelineGaps(params: {
  chapters: PlannedChapter[];
  fallbackSegments: PlannedChapter[];
  lines: TranscriptLine[];
  totalDurationSec: number;
  targetMinutes: ChapterTargetMinutes;
  maxGapSec?: number;
}): PlannedChapter[] {
  const { chapters, fallbackSegments, lines, totalDurationSec, targetMinutes } = params;
  const maxGapSec = params.maxGapSec ?? 600;
  if (chapters.length === 0 || totalDurationSec <= maxGapSec) return chapters;

  const gaps: Array<{ startSec: number; endSec: number }> = [];
  if (chapters[0].startSec >= maxGapSec) gaps.push({ startSec: 0, endSec: chapters[0].startSec });
  for (let i = 0; i < chapters.length - 1; i++) {
    if (chapters[i + 1].startSec - chapters[i].endSec >= maxGapSec) {
      gaps.push({ startSec: chapters[i].endSec, endSec: chapters[i + 1].startSec });
    }
  }
  const lastEnd = chapters[chapters.length - 1].endSec;
  if (totalDurationSec - lastEnd >= maxGapSec) {
    gaps.push({ startSec: lastEnd, endSec: totalDurationSec });
  }
  if (gaps.length === 0) return chapters;

  const recovered: RawPlannedChapter[] = [];
  for (const gap of gaps) {
    const stats = inspectGapSpokenContent(lines, gap.startSec, gap.endSec);
    if (stats.spokenChars < MIN_SPOKEN_CHARS_FOR_GAP) continue;
    const fromFallback = mergeFallbackSegmentsForGap(fallbackSegments, gap.startSec, gap.endSec);
    if (fromFallback.length > 0) {
      recovered.push(...fromFallback);
      continue;
    }
    const startSec = Math.max(gap.startSec, Math.floor(stats.firstSec));
    const endSec = Math.min(gap.endSec, Math.ceil(stats.lastSec) + 10);
    if (endSec - startSec >= 120) {
      const rangeLabel = formatTimeRange(startSec, endSec);
      recovered.push({
        title: `完整补录主题段（${rangeLabel}）`,
        startSec,
        endSec,
        summary: `自动补齐汇总阶段遗漏的 ${Math.round((endSec - startSec) / 60)} 分钟真实演讲内容。`,
        outline: [`完整覆盖 ${rangeLabel} 区间核心演讲与讨论`],
        suggestedMode: 'dual',
      });
    }
  }

  return recovered.length === 0
    ? chapters
    : normalizeChapters([...chapters, ...recovered], 0, totalDurationSec, targetMinutes);
}
