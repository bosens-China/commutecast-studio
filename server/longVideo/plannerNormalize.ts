import type { ResolvedPodcastMode } from '../scriptValidator.ts';
import type { ChapterTargetMinutes, SpeechPacingPreset, TranscriptLine } from '../types.ts';
import {
  MAX_LONG_MINUTES,
  MIN_LONG_MINUTES,
  resolveAdaptiveChapterBudget,
  resolveSpeechPacingProfile,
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
            description: '建议播客成片时长（分钟，长章 30–60）',
          },
          densityReason: { type: 'string', description: '1 句中文说明推荐该时长的密度依据' },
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

export function buildPlannerSystemInstruction(pacing?: SpeechPacingPreset): string {
  const profile = resolveSpeechPacingProfile(pacing);
  const cpm = profile.charsPerMin;
  return [
    '你是 CommuteCast Studio 的长视频播客目录规划专家（Planner Agent）。',
    '阅读带真实 [HH:MM:SS] 时间戳锚点的完整字幕，规划完整覆盖起止时间、不漏后半程的中文播客章节目录，并为每章给出科学成片时长建议（recommendedMinutes）。',
    `当前科学语速档位：「${profile.label}」（${cpm} 字/分，含停顿）：30 分钟约 ${Math.round(30 * cpm).toLocaleString('en-US')} 字、45 分钟约 ${Math.round(45 * cpm).toLocaleString('en-US')} 字、60 分钟约 ${Math.round(60 * cpm).toLocaleString('en-US')} 字。`,
    '硬性规则：',
    '1. 所有 startSec/endSec（整数秒）必须严格取自输入字幕真实 [HH:MM:SS] 锚点，严禁编造、估算或照抄示例时间戳！',
    '2. **时间轴与大纲严格对齐铁律**：每章的 title、summary、outline 必须 100% 仅来自该章节 [startSec, endSec] 区间内真实出现的字幕与演讲！严禁把视频简介其他时间段的议程/版本号或相邻章节的主题张冠李戴写进本章！',
    '3. 自主识别并忽略中场音乐/噪音（如 [music]、Heat.），将章节起止点对齐真实演讲边界。',
    '4. 章节按时间严格递增、互不重叠，完整覆盖全片时间跨度，绝不遗漏后半程！',
    '5. 超长视频（> 60 分钟）必须将相邻相关演讲归组为「厚实主题大章」（每章覆盖约 60–100 分钟原素材，如 10 小时大会合并为 7–9 章），严禁切碎成 15–20 分钟小章。',
    '6. 依真实素材跨度与信息密度给 recommendedMinutes（整数）与简洁 densityReason：长章节 30–60 分钟（35–55m 综述约 30–38m；60–85m 架构/案例约 40–50m；85–110m 高密硬核约 52–60m）；不足 25 分钟素材按原长比例不注水。',
    '7. 标题/概要/看点用自然中文并准确保留框架名、版本号与演讲者专有名词；suggestedMode 依内容驱动（硬核底层/编译器/内存/架构优先 dual 便于搭档替听众追问，轻松单人综述选 solo，多演讲合集用固定 1–2 主播串讲，仅真实圆桌/访谈选 multi）。',
  ].join('\n');
}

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
  speechPacing?: SpeechPacingPreset;
}): { minutes: number; defaultReason: string } {
  const validNum = (v?: number) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
  const rawCandidate = validNum(params.rawRecommended) ?? validNum(params.rawEstimated);
  const approxChars = Math.round((params.chapterSpanSec / 60) * 750);
  const isWholeVideoShort = params.totalSpanSec > 0 && params.totalSpanSec < 1500;
  const budget = resolveAdaptiveChapterBudget({
    sourceDurationSec: isWholeVideoShort
      ? params.chapterSpanSec
      : Math.max(params.chapterSpanSec, 1800),
    sourceCharCount: isWholeVideoShort ? approxChars : Math.max(16_000, approxChars),
    speechPacing: params.speechPacing,
    aiRecommendedMinutes: rawCandidate,
    fallbackTargetMinutes: params.targetMinutes,
  });
  const minutes = isWholeVideoShort
    ? budget.targetMinutes
    : Math.max(MIN_LONG_MINUTES, Math.min(MAX_LONG_MINUTES, budget.targetMinutes));
  return {
    minutes,
    defaultReason: `原片段约 ${Math.max(1, Math.round(params.chapterSpanSec / 60))} 分钟，${budget.strategyReason}`,
  };
}

export function normalizeChapters(
  rawList: RawPlannedChapter[],
  minSec: number,
  maxSec: number,
  targetMinutes: ChapterTargetMinutes,
  speechPacing?: SpeechPacingPreset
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
        speechPacing,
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
  speechPacing?: SpeechPacingPreset;
  maxGapSec?: number;
}): PlannedChapter[] {
  const { chapters, fallbackSegments, lines, totalDurationSec, targetMinutes, speechPacing } =
    params;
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
    : normalizeChapters(
        [...chapters, ...recovered],
        0,
        totalDurationSec,
        targetMinutes,
        speechPacing
      );
}
