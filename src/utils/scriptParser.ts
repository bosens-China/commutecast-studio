import type {
  ChapterRoleHint,
  ParsedPodcastDocument,
  PodcastCastMember,
  PodcastChapter,
  PodcastMode,
  ScriptSegment,
} from '../types';

export const DEFAULT_VOICE_SPEAKER = '默认音色';

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").trim();
  }
  return trimmed;
}

interface ParsedFrontmatter {
  protocol?: string;
  title?: string;
  mode?: Exclude<PodcastMode, 'auto'>;
  modeReason?: string;
  engineHint?: string;
  targetMinutes?: number;
  cast: PodcastCastMember[];
  body: string;
}

function parseSkillFrontmatter(text: string): ParsedFrontmatter {
  const match = /^---\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  if (!match) {
    return { cast: [], body: text };
  }

  const yamlLines = match[1].split('\n');
  const out: ParsedFrontmatter = { cast: [], body: match[2] };
  let inCast = false;
  let currentCast: Partial<PodcastCastMember> | null = null;

  const flushCast = () => {
    if (currentCast && currentCast.role?.trim()) {
      out.cast.push({
        role: currentCast.role.trim(),
        voiceId: currentCast.voiceId?.trim() || '',
        persona: currentCast.persona?.trim() || '',
        voiceDesignPrompt: currentCast.voiceDesignPrompt?.trim() || undefined,
      });
    }
    currentCast = null;
  };

  for (const line of yamlLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (inCast) {
      if (/^-\s+/.test(trimmed)) {
        flushCast();
        currentCast = {};
        const afterDash = trimmed.replace(/^-\s+/, '');
        const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(afterDash);
        if (kv) applyCastField(currentCast, kv[1], unquoteYamlScalar(kv[2]));
        continue;
      }
      if (/^\s+/.test(line) && currentCast) {
        const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(trimmed);
        if (kv) applyCastField(currentCast, kv[1], unquoteYamlScalar(kv[2]));
        continue;
      }
      flushCast();
      inCast = false;
    }

    if (/^cast\s*:\s*$/.test(trimmed)) {
      inCast = true;
      continue;
    }

    const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const key = kv[1];
    const value = unquoteYamlScalar(kv[2]);
    if (key === 'protocol') out.protocol = value;
    else if (key === 'title') out.title = value;
    else if (key === 'mode' && (value === 'solo' || value === 'dual' || value === 'multi')) {
      out.mode = value;
    } else if (key === 'mode_reason') out.modeReason = value;
    else if (key === 'engine_hint') out.engineHint = value;
    else if (key === 'target_minutes') {
      const n = Number.parseInt(value, 10);
      if (Number.isFinite(n) && n > 0) out.targetMinutes = n;
    }
  }
  flushCast();
  return out;
}

function applyCastField(target: Partial<PodcastCastMember>, key: string, value: string): void {
  if (key === 'role') target.role = value;
  else if (key === 'voice_id' || key === 'voiceId') target.voiceId = value;
  else if (key === 'persona') target.persona = value;
  else if (key === 'voice_design_prompt' || key === 'voiceDesignPrompt') {
    target.voiceDesignPrompt = value;
  }
}

function defaultStyleForSpeaker(speaker: string, index: number): string {
  if (speaker === DEFAULT_VOICE_SPEAKER) return '清晰自然、适合通勤收听的默认主播音色';
  const lower = speaker.toLowerCase();
  if (lower.includes('主播') || lower.includes('host') || lower.includes('主持')) {
    return '沉稳清晰、节奏感强的播客主讲';
  }
  if (lower.includes('搭档') || lower.includes('co-host') || lower.includes('副')) {
    return '轻松好奇、自然互动的对话搭档';
  }
  if (lower.includes('嘉宾') || lower.includes('guest')) {
    return '专业干练、逻辑清晰的受邀嘉宾';
  }
  return index % 2 === 0 ? '自然清晰、有亲和力的播客主播' : '好奇敏锐、语调生动的对谈搭档';
}

function parseDialogueLine(
  line: string,
  segId: string,
  segIndex: number,
  roleStyleMap: Map<string, string>
): ScriptSegment | null {
  const cleanedLine = line.replace(/^[-*•]\s+/, '').trim();
  if (!cleanedLine) return null;

  const canonicalRegex =
    /^〔\s*([^〕\n]{1,20}?)\s*〕(?:\s*[（(]([^）)\n]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/;
  const canonicalMatch = canonicalRegex.exec(cleanedLine);
  if (canonicalMatch) {
    const speaker = canonicalMatch[1].trim();
    const explicitStyle = canonicalMatch[2]?.trim();
    const text = canonicalMatch[3].replace(/\*\*/g, '').trim();
    if (!text) return null;
    return {
      id: segId,
      speaker,
      style: explicitStyle || roleStyleMap.get(speaker) || defaultStyleForSpeaker(speaker, segIndex),
      text,
    };
  }

  const bracketRegex =
    /^(?:【([^】\n]{1,20}?)】|\[([^\]\n]{1,20}?)\]|<([^>\n]{1,20}?)>)(?:\s*[（(]([^）)\n]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/;
  const bracketMatch = bracketRegex.exec(cleanedLine);
  if (bracketMatch) {
    const candidate = (bracketMatch[1] || bracketMatch[2] || bracketMatch[3] || '').trim();
    const explicitStyle = bracketMatch[4]?.trim();
    const rest = bracketMatch[5].replace(/\*\*/g, '').trim();
    if (candidate && rest && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(candidate)) {
      return {
        id: segId,
        speaker: candidate,
        style:
          explicitStyle || roleStyleMap.get(candidate) || defaultStyleForSpeaker(candidate, segIndex),
        text: rest,
      };
    }
  }

  const colonRegex = /^(?:\*\*)?([^\s:：\]】〕*<>]{1,16})(?:\*\*)?\s*[:：]\s*(.+)$/;
  const colonMatch = colonRegex.exec(cleanedLine);
  if (colonMatch) {
    const candidate = colonMatch[1].trim();
    const rest = colonMatch[2];
    if (candidate && !/^https?$/i.test(candidate) && !rest.startsWith('//') && !/^\d+$/.test(candidate)) {
      const text = rest.replace(/\*\*/g, '').trim();
      if (text) {
        return {
          id: segId,
          speaker: candidate,
          style: roleStyleMap.get(candidate) || defaultStyleForSpeaker(candidate, segIndex),
          text,
        };
      }
    }
  }

  const plainText = cleanedLine.replace(/\*\*/g, '').trim();
  if (!plainText) return null;
  return {
    id: segId,
    speaker: DEFAULT_VOICE_SPEAKER,
    style:
      roleStyleMap.get(DEFAULT_VOICE_SPEAKER) || defaultStyleForSpeaker(DEFAULT_VOICE_SPEAKER, 0),
    text: plainText,
  };
}

function normalizeChapterTitleForMerge(title: string): string {
  return title
    .replace(/[（(]\s*(?:上半|下半|上篇|下篇|续写?|part\s*[12])\s*[）)]/gi, '')
    .replace(/\s+/g, '')
    .trim();
}

function parseChapterHeading(headingBody: string, fallbackIndex: number) {
  const parts = headingBody.split(/[｜|]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    return { index: fallbackIndex, title: `章节 ${String(fallbackIndex).padStart(2, '0')}` };
  }
  const numMatch = parts[0].match(/(\d+)/);
  const index = numMatch ? Number.parseInt(numMatch[1], 10) : fallbackIndex;
  if (parts.length >= 3) return { index, timeRange: parts[1], title: parts.slice(2).join('｜') };
  if (parts.length === 2) {
    return /\d{1,2}:\d{2}/.test(parts[1])
      ? { index, timeRange: parts[1], title: parts[0] }
      : { index, title: parts[1] };
  }
  return { index, title: parts[0] };
}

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
  const explicitTitleRegex = /^#\s*(?:播客标题|标题)\s*[:：]\s*(.+)$/;
  const firstCanonicalIdx = allLines.findIndex((l) => {
    const t = l.trim();
    return explicitTitleRegex.test(t) || chapterHeadingRegex.test(t);
  });
  const rawLines = firstCanonicalIdx > 0 && fm.cast.length === 0 ? allLines.slice(firstCanonicalIdx) : allLines;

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

    const titleMatch = /^#\s*(?:播客标题\s*[:：]\s*)?(.+)$/.exec(trimmed);
    if (titleMatch && !trimmed.startsWith('##')) {
      if (!podcastTitle) podcastTitle = titleMatch[1].trim();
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
        normalizeChapterTitleForMerge(prev.title) === normalizeChapterTitleForMerge(parsedHeading.title);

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
