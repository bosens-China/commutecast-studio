import {
  isNearDuplicateSegmentText,
  MIN_SEGMENT_CHARS,
  type RewriteChapterDraft,
  type RewriteDraft,
  type ValidationIssue,
} from '../scriptValidator.ts';
import type { ScriptSegment } from '../types.ts';
import type { ChapterOutlineEntry, SectionContinuityBridge } from './chapterPrompts.ts';
import { diceBigramSimilarity, normalizeForSimilarity } from './glossaryExtractor.ts';
import { formatTimeRange } from './transcriptSlice.ts';

const REPEATED_OPENING_REGEX =
  /^(?:大家好|各位(?:听众|朋友)?大家好|哈喽大家好|欢迎(?:回到|收听|来到)|早上好[，,！!]?\s*欢迎收听|你好[，,！!]?\s*欢迎收听)/;

const PREMATURE_CLOSING_REGEX =
  /感谢(?:大家的?|各位)?收听|谢谢(?:大家|各位)?收听|今天(?:这期|这章|的分享|的节目|的内容|咱们)?就(?:聊|讲|先聊|先讲|分享)?到这(?:里|儿)|今天(?:这期|这章|的内容|的分享)?就(?:全部)?(?:讲|聊)完(?:了)?|(?:本|这一?)章(?:的内容)?就(?:聊|讲|先)?到这(?:里|儿)|以上就是(?:今天|本期|本章)(?:的)?(?:全部|所有)?内容|下(?:一)?期(?:节目|咱们|我们)?再见|(?:咱们|我们)下(?:一)?(?:期|章|次)再见|祝(?:大家|各位)(?:通勤|开车|一路|工作|生活)?(?:愉快|顺利|平安)|(?:回顾今天(?:这)?(?:一整章|整期|全部)|今天(?:这一整章|整章)的核心(?:就|可以)?(?:总结|归纳)为)|(?:总而言之|综上所述)[^。！？!?]{0,16}(?:今天|这期|本期|这章|本章|全部内容|收尾|结束|聊到这里)/;

const CONTINUATION_TRANSITION_REGEX =
  /^[，,、；;：:\s]*(?:接下来|下面|紧接着|再来看看|我们再|咱们再|马上看|继续看|接着聊)/;

export function hasPrematureClosing(text: string): boolean {
  const re = new RegExp(PREMATURE_CLOSING_REGEX.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 18);
    if (!CONTINUATION_TRANSITION_REGEX.test(after)) return true;
  }
  return false;
}

export function validateSectionContinuity(
  chapter: RewriteChapterDraft,
  sectionIndex: number,
  continuity?: SectionContinuityBridge,
  actualMode?: RewriteDraft['mode'],
  totalSections?: number,
  priorSegments?: ScriptSegment[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  // Guard non-final sections (including Section 1/N) against premature chapter wrap-ups
  if (totalSections && totalSections > 1 && sectionIndex < totalSections) {
    const tailSegs = chapter.segments.slice(-2);
    const prematureHit = tailSegs.find((s) => hasPrematureClosing(s.text));
    if (prematureHit) {
      issues.push({
        rule: 'section_continuity',
        message: `当前为第 ${sectionIndex}/${totalSections} 节（非收官节），末尾出现提前收尾/告别表述（「${prematureHit.text.slice(0, 32)}...」）；请删除全章总结与告别语，改为自然过渡到下一节。`,
      });
    }
  }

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

  // Cross-section duplicate guard against ALL prior segments (plus tighter boundary match)
  const history =
    priorSegments && priorSegments.length > 0 ? priorSegments : continuity.lastTwoLines;
  if (history.length > 0) {
    const historyNorms = history.map((s) => normalizeForSimilarity(s.text));
    const recentBoundaryNorms = historyNorms.slice(-3);
    outerCross: for (let i = 0; i < chapter.segments.length; i++) {
      const norm = normalizeForSimilarity(chapter.segments[i].text);
      const hitBoundary =
        i < 3 && recentBoundaryNorms.some((prev) => isNearDuplicateSegmentText(norm, prev, true));
      const hitGlobal = historyNorms.some((prev) => isNearDuplicateSegmentText(norm, prev, false));
      if (hitBoundary || hitGlobal) {
        issues.push({
          rule: 'duplicate_content',
          message: `第 ${sectionIndex} 节第 ${i + 1} 段与前序小节内容高度重复（「${chapter.segments[i].text.slice(0, 28)}...」），请删除复读并展开本节切片的新内容。`,
        });
        break outerCross;
      }
    }
  }

  return issues;
}

export function dedupeOutlineBullets(items: string[], maxItems = 10, threshold = 0.58): string[] {
  const kept: Array<{ raw: string; norm: string }> = [];
  for (const rawItem of items) {
    const raw = rawItem.trim();
    if (!raw) continue;
    const norm = normalizeForSimilarity(raw);
    if (!norm) continue;
    const isDup = kept.some(
      (k) =>
        k.norm === norm ||
        diceBigramSimilarity(norm, k.norm) >= threshold ||
        (norm.length >= 8 && k.norm.length >= 8 && (norm.includes(k.norm) || k.norm.includes(norm)))
    );
    if (!isDup) kept.push({ raw, norm });
    if (kept.length >= maxItems) break;
  }
  return kept.map((k) => k.raw);
}

export function stripPrematureClosingFromTail(segments: ScriptSegment[]): ScriptSegment[] {
  const out = segments.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => s.text.length > 0);
  for (let pass = 0; pass < 2 && out.length > 1; pass++) {
    const last = out[out.length - 1];
    if (!PREMATURE_CLOSING_REGEX.test(last.text)) break;
    const sentences = last.text.match(/[^。！？!?\n]+[。！？!?\n]*/g) ?? [last.text];
    const cutIdx = sentences.findIndex((sent) => PREMATURE_CLOSING_REGEX.test(sent));
    const keptSentences = cutIdx >= 0 ? sentences.slice(0, cutIdx) : [];
    const cleaned = keptSentences.join('').trim();
    if (cleaned.length < MIN_SEGMENT_CHARS) out.pop();
    else {
      out[out.length - 1] = { ...last, text: cleaned };
      break;
    }
  }
  return out;
}

function stripRepeatedOpeningPrefix(text: string): string {
  const trimmed = text.trim();
  if (!REPEATED_OPENING_REGEX.test(trimmed)) return trimmed;
  const sentences = trimmed.match(/[^。！？!?\n]+[。！？!?\n]*/g) ?? [trimmed];
  return sentences.length > 1 ? sentences.slice(1).join('').trim() : '';
}

function wouldCreateSameSpeakerStreak(
  out: ScriptSegment[],
  working: ScriptSegment[],
  idx: number,
  maxStreak = 2
): boolean {
  const prev = out[out.length - 1];
  const next = working[idx + 1];
  if (!prev || !next || prev.speaker !== next.speaker) return false;
  const spk = prev.speaker;
  let left = 0;
  for (let j = out.length - 1; j >= 0 && out[j].speaker === spk; j--) left += 1;
  let right = 0;
  for (let j = idx + 1; j < working.length && working[j].speaker === spk; j++) right += 1;
  return left + right > maxStreak;
}

export function compactUltraShortSegments(
  segments: ScriptSegment[],
  minChars = MIN_SEGMENT_CHARS,
  maxChars = 260
): ScriptSegment[] {
  const working = segments.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => s.text);
  const speakerCounts = new Map<string, number>();
  for (const s of working) speakerCounts.set(s.speaker, (speakerCounts.get(s.speaker) ?? 0) + 1);

  const out: ScriptSegment[] = [];
  for (let i = 0; i < working.length; i++) {
    const seg = working[i];
    if (seg.text.length >= minChars) {
      out.push(seg);
      continue;
    }
    const prev = out[out.length - 1];
    const next = working[i + 1];
    const spkCount = speakerCounts.get(seg.speaker) ?? 1;
    const prevJoinSep = prev && /[。！？!?]$/.test(prev.text) ? '' : '，';
    const segJoinSep = /[。！？!?]$/.test(seg.text) ? '' : '，';
    if (
      prev &&
      prev.speaker === seg.speaker &&
      prev.text.length + prevJoinSep.length + seg.text.length <= maxChars
    ) {
      prev.text = `${prev.text}${prevJoinSep}${seg.text}`;
      speakerCounts.set(seg.speaker, spkCount - 1);
    } else if (
      next &&
      next.speaker === seg.speaker &&
      seg.text.length + segJoinSep.length + next.text.length <= maxChars
    ) {
      next.text = `${seg.text}${segJoinSep}${next.text}`;
      speakerCounts.set(seg.speaker, spkCount - 1);
    } else if (
      next &&
      /[?？]$/.test(seg.text) &&
      seg.text.length + next.text.length <= maxChars &&
      spkCount > 1 &&
      !wouldCreateSameSpeakerStreak(out, working, i)
    ) {
      next.text = `${seg.text}${next.text}`;
      speakerCounts.set(seg.speaker, spkCount - 1);
    } else if (
      seg.text.length <= 12 &&
      working.length > 2 &&
      spkCount > 1 &&
      !wouldCreateSameSpeakerStreak(out, working, i)
    ) {
      speakerCounts.set(seg.speaker, spkCount - 1);
    } else {
      out.push(seg);
    }
  }
  return out;
}

function findBalancedSplitPoint(text: string, maxChars: number, minTail: number): number {
  const maxLeft = Math.min(maxChars - 10, text.length - minTail);
  const minLeft = Math.max(minTail, Math.min(80, Math.floor(text.length * 0.35)));
  const candidates = ['。', '！', '？', '；', '，', ',', '、', ' '];
  for (const sep of candidates) {
    const idx = text.lastIndexOf(sep, maxLeft);
    if (idx >= minLeft) return idx + 1;
  }
  return Math.max(minTail, Math.min(maxLeft, Math.floor(text.length / 2)));
}

export function splitOverlongSegments(segments: ScriptSegment[], maxChars = 260): ScriptSegment[] {
  const out: ScriptSegment[] = [];
  for (const seg of segments) {
    const text = seg.text.trim();
    if (text.length <= maxChars) {
      out.push({ ...seg, text });
      continue;
    }
    const sentences = text.match(/[^。！？；.!?\n]+[。！？；.!?\n]*/g) ?? [text];
    const parts: string[] = [];
    let buf = '';
    for (const raw of sentences) {
      const part = raw.trim();
      if (!part) continue;
      if (buf.length >= MIN_SEGMENT_CHARS && buf.length + part.length > maxChars - 20) {
        parts.push(buf.trim());
        buf = part;
      } else {
        buf = buf ? `${buf}${part}` : part;
      }
      while (buf.length > maxChars) {
        const splitAt = findBalancedSplitPoint(buf, maxChars, MIN_SEGMENT_CHARS);
        parts.push(buf.slice(0, splitAt).trim());
        buf = buf.slice(splitAt).trim();
      }
    }
    if (buf.trim()) parts.push(buf.trim());

    // Rebalance if the final split piece is an orphan < MIN_SEGMENT_CHARS
    if (parts.length >= 2 && parts[parts.length - 1].length < MIN_SEGMENT_CHARS) {
      const tail = parts.pop()!;
      const combined = `${parts.pop()!}${tail}`;
      if (combined.length <= maxChars) {
        parts.push(combined);
      } else {
        const midTarget = Math.min(maxChars, Math.ceil(combined.length / 2) + 20);
        const splitAt = findBalancedSplitPoint(combined, midTarget, MIN_SEGMENT_CHARS);
        parts.push(combined.slice(0, splitAt).trim(), combined.slice(splitAt).trim());
      }
    }

    for (const p of parts) {
      if (p) out.push({ ...seg, text: p });
    }
  }
  return out.map((seg, idx) => ({ ...seg, id: `seg-${idx + 1}` }));
}

export function mergeChapterSections(
  sections: RewriteChapterDraft[],
  target: ChapterOutlineEntry
): RewriteChapterDraft {
  const first = sections[0];
  const fallbackRange = target.timeRange || formatTimeRange(target.startSec, target.endSec);
  const dedupedSegments: ScriptSegment[] = [];
  const keptNorms: string[] = [];

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const rawSegs =
      sections.length > 1 && sIdx < sections.length - 1
        ? stripPrematureClosingFromTail(sections[sIdx].segments)
        : sections[sIdx].segments;

    for (let i = 0; i < rawSegs.length; i++) {
      const seg = rawSegs[i];
      const text = sIdx > 0 && i === 0 ? stripRepeatedOpeningPrefix(seg.text) : seg.text.trim();
      if (!text) continue;

      const norm = normalizeForSimilarity(text);
      const isBoundary = sIdx > 0 && i < 3;
      const hitBoundary =
        isBoundary &&
        keptNorms.slice(-3).some((prev) => isNearDuplicateSegmentText(norm, prev, true));
      const hitGlobal = keptNorms.some((prev) => isNearDuplicateSegmentText(norm, prev, false));
      if (hitBoundary || hitGlobal) continue;

      dedupedSegments.push({ ...seg, text });
      keptNorms.push(norm);
    }
  }

  const compacted = compactUltraShortSegments(dedupedSegments, MIN_SEGMENT_CHARS, 260);
  const allSegments = splitOverlongSegments(compacted, 260);
  const mergedOutline = dedupeOutlineBullets(
    sections.flatMap((s) => s.outline),
    10
  );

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
