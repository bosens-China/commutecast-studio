import type { ScriptSegment } from '../types';

export const DEFAULT_VOICE_SPEAKER = '默认音色';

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

export function parseDialogueLine(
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
      style:
        explicitStyle || roleStyleMap.get(speaker) || defaultStyleForSpeaker(speaker, segIndex),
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
          explicitStyle ||
          roleStyleMap.get(candidate) ||
          defaultStyleForSpeaker(candidate, segIndex),
        text: rest,
      };
    }
  }

  const colonRegex = /^(?:\*\*)?([^\s:：\]】〕*<>]{1,16})(?:\*\*)?\s*[:：]\s*(.+)$/;
  const colonMatch = colonRegex.exec(cleanedLine);
  if (colonMatch) {
    const candidate = colonMatch[1].trim();
    const rest = colonMatch[2];
    if (
      candidate &&
      !/^https?$/i.test(candidate) &&
      !rest.startsWith('//') &&
      !/^\d+$/.test(candidate)
    ) {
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

export function normalizeChapterTitleForMerge(title: string): string {
  return title
    .replace(/[（(]\s*(?:上半|下半|上篇|下篇|续写?|part\s*[12])\s*[）)]/gi, '')
    .replace(/\s+/g, '')
    .trim();
}

export function parseChapterHeading(headingBody: string, fallbackIndex: number) {
  const parts = headingBody
    .split(/[｜|]/)
    .map((p) => p.trim())
    .filter(Boolean);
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
