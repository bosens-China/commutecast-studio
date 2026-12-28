import type { ChapterRoleHint, ParsedPodcastDocument, PodcastChapter } from '../types';
import { parseSkillFrontmatter } from './scriptFrontmatter';
import {
  DEFAULT_VOICE_SPEAKER,
  normalizeChapterTitleForMerge,
  parseChapterHeading,
  parseDialogueLine,
} from './scriptLineParser';

export { DEFAULT_VOICE_SPEAKER };

/**
 * Parses Skill v2 (`---` YAML Frontmatter + Markdown chapters) while remaining
 * 100% backwards-compatible with v1 (`# 播客标题：`, `> 形式/摘要/角色`) and plain text.
 */
export function parseChapterPodcastScript(rawText: string): ParsedPodcastDocument {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { podcastTitle: '', chapters: [], hasChapters: false };

  // Strip accidental thinking preamble before frontmatter `---` OR first canonical heading
  const fmIdx = normalized.search(/(?:^|\n)---\n[\s\S]*?(?:protocol|title|mode|cast)\s*:/);
  const slicedForFm = fmIdx >= 0 ? normalized.slice(fmIdx).trimStart() : normalized;
  const fm = parseSkillFrontmatter(slicedForFm);
  const castHints: ChapterRoleHint[] = fm.cast.map((c) => ({
    speaker: c.role,
    style: c.persona,
    voiceId: c.voiceId || undefined,
    voiceDesignPrompt: c.voiceDesignPrompt,
  }));

  const allLines = fm.body.split('\n');
  const chapterHeadingRegex = /^##\s*(?:章节\s*)?(.+)$/;
  const explicitTitleRegex = /^#(?!#)\s*(?:播客标题|标题)\s*[:：]\s*(.+)$/;
  const markdownH1Regex = /^#\s+(?!#)(.+)$/;
  const firstCanonicalIdx = allLines.findIndex((l) => {
    const t = l.trim();
    return (
      explicitTitleRegex.test(t) ||
      (!t.startsWith('##') && markdownH1Regex.test(t)) ||
      chapterHeadingRegex.test(t)
    );
  });
  const rawLines =
    firstCanonicalIdx > 0 && fm.cast.length === 0 ? allLines.slice(firstCanonicalIdx) : allLines;

  let podcastTitle = fm.title || '';
  const hasChapters = rawLines.some((l) => chapterHeadingRegex.test(l.trim()));

  const chapters: PodcastChapter[] = [];
  let currentChapter: PodcastChapter | null = null;
  let currentRoleMap = new Map(castHints.map((c) => [c.speaker, c.style]));
  let quoteSection: 'none' | 'outline' | 'roles' = 'none';
  let segSeq = 1;

  const ensureChapter = () => {
    if (!currentChapter) {
      currentChapter = {
        id: `ch-${chapters.length + 1}`,
        index: chapters.length + 1,
        title: podcastTitle || '默认章节',
        outline: [],
        roleHints: [...castHints],
        segments: [],
      };
      currentRoleMap = new Map(castHints.map((c) => [c.speaker, c.style]));
      chapters.push(currentChapter);
    }
    return currentChapter;
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[-=]{3,}$/.test(trimmed) || /^```/.test(trimmed)) {
      if (!trimmed) quoteSection = 'none';
      continue;
    }

    const titleMatch =
      explicitTitleRegex.exec(trimmed) ??
      (!trimmed.startsWith('##') ? markdownH1Regex.exec(trimmed) : null);
    if (titleMatch) {
      const cleanedTitle = titleMatch[1].replace(/\s+#+\s*$/, '').trim();
      if (!podcastTitle && cleanedTitle) podcastTitle = cleanedTitle;
      quoteSection = 'none';
      continue;
    }

    const chapterMatch = chapterHeadingRegex.exec(trimmed);
    if (chapterMatch) {
      const parsedHeading = parseChapterHeading(chapterMatch[1].trim(), chapters.length + 1);
      const prev = chapters[chapters.length - 1];
      const sameChapterContinuation =
        prev &&
        prev.index === parsedHeading.index &&
        normalizeChapterTitleForMerge(prev.title) ===
          normalizeChapterTitleForMerge(parsedHeading.title);

      if (sameChapterContinuation) {
        currentChapter = prev;
        currentRoleMap = new Map(prev.roleHints.map((r) => [r.speaker, r.style]));
      } else {
        currentChapter = {
          id: `ch-${chapters.length + 1}`,
          index: parsedHeading.index,
          title: parsedHeading.title,
          timeRange: parsedHeading.timeRange,
          outline: [],
          roleHints: [...castHints],
          segments: [],
        };
        currentRoleMap = new Map(castHints.map((c) => [c.speaker, c.style]));
        chapters.push(currentChapter);
      }
      quoteSection = 'none';
      continue;
    }

    if (trimmed.startsWith('>')) {
      const ch = ensureChapter();
      const body = trimmed.replace(/^>\s*/, '').trim();
      const formatMatch = /^形式\s*[:：]\s*(.+)$/.exec(body);
      if (formatMatch) {
        ch.format = formatMatch[1].trim();
        quoteSection = 'none';
        continue;
      }
      if (/^摘要\s*[:：]\s*$/.test(body)) {
        quoteSection = 'outline';
        continue;
      }
      const inlineOutline = /^摘要\s*[:：]\s*(.+)$/.exec(body);
      if (inlineOutline) {
        if (!ch.outline.includes(inlineOutline[1].trim())) ch.outline.push(inlineOutline[1].trim());
        quoteSection = 'outline';
        continue;
      }
      if (/^角色\s*[:：]\s*$/.test(body)) {
        quoteSection = 'roles';
        continue;
      }
      const bulletMatch = /^[-*•]\s*(.+)$/.exec(body);
      if (bulletMatch) {
        const item = bulletMatch[1].trim();
        if (quoteSection === 'roles') {
          const rolePair = /^([^:：]+)\s*[:：]\s*(.+)$/.exec(item);
          if (rolePair) {
            const hint: ChapterRoleHint = {
              speaker: rolePair[1].trim(),
              style: rolePair[2].trim(),
            };
            const existingIdx = ch.roleHints.findIndex((h) => h.speaker === hint.speaker);
            if (existingIdx >= 0) {
              ch.roleHints[existingIdx] = { ...ch.roleHints[existingIdx], style: hint.style };
            } else {
              ch.roleHints.push(hint);
            }
            currentRoleMap.set(hint.speaker, hint.style);
          }
        } else if (!ch.outline.includes(item)) {
          ch.outline.push(item);
        }
      }
      continue;
    }

    quoteSection = 'none';
    const ch = ensureChapter();
    const seg = parseDialogueLine(trimmed, `seg-${segSeq}`, ch.segments.length, currentRoleMap);
    if (seg) {
      segSeq += 1;
      ch.segments.push(seg);
    }
  }

  const nonEmptyChapters = chapters.filter((ch) => ch.segments.length > 0 || hasChapters);
  return {
    protocol: fm.protocol,
    podcastTitle,
    mode: fm.mode,
    modeReason: fm.modeReason,
    engineHint: fm.engineHint,
    targetMinutes: fm.targetMinutes,
    cast: fm.cast.length > 0 ? fm.cast : undefined,
    chapters: nonEmptyChapters,
    hasChapters,
  };
}

/**
 * Resolves the title for direct pasted text/Markdown/Skill v2 scripts:
 * manual title input > YAML frontmatter `title` > first Markdown `# ` H1 heading > fallback.
 */
export function resolveDirectScriptTitle(
  rawText: string,
  explicitTitle?: string,
  fallbackTitle = '直接文本播客'
): string {
  const manual = explicitTitle?.trim();
  if (manual) return manual;
  const extracted = parseChapterPodcastScript(rawText).podcastTitle.trim();
  if (extracted) return extracted;
  return fallbackTitle.trim() || '直接文本播客';
}
