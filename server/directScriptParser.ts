import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES } from './mimoTts.ts';
import type { ScriptSegment, SpeakerBinding, TtsEngine, VoiceProfile } from './types.ts';

export interface CastHint {
  role: string;
  voiceId?: string;
  persona?: string;
}

export interface ParsedChapterDraft {
  title: string;
  outline: string[];
  segments: ScriptSegment[];
}

export interface ParsedDirectScript {
  title: string;
  cast: CastHint[];
  chapters: ParsedChapterDraft[];
}

function unquoteScalar(raw: string): string {
  const s = raw.trim();
  return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))
    ? s.slice(1, -1).trim()
    : s;
}

function applyCastKv(target: CastHint, line: string): void {
  const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(line);
  if (!kv) return;
  const val = unquoteScalar(kv[2]);
  if (kv[1] === 'role') target.role = val;
  else if (kv[1] === 'voice_id' || kv[1] === 'voiceId') target.voiceId = val;
  else if (kv[1] === 'persona') target.persona = val;
}

/**
 * Lightweight server-side Skill v2 / dialogue / plain-text parser for `text` tasks with `skipRewrite: true`.
 */
export function parseDirectPodcastScript(
  rawText: string,
  fallbackTitle: string
): ParsedDirectScript {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const cast: CastHint[] = [];
  let title = '';
  let body = normalized;

  const fmMatch = /^---\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(normalized);
  if (fmMatch) {
    body = fmMatch[2];
    let inCast = false;
    let cur: CastHint | null = null;
    const flush = () => {
      if (cur?.role) cast.push(cur);
      cur = null;
    };
    for (const line of fmMatch[1].split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      if (inCast) {
        if (/^-\s+/.test(t)) {
          flush();
          cur = { role: '' };
          applyCastKv(cur, t.replace(/^-\s+/, ''));
          continue;
        }
        if (/^\s+/.test(line) && cur) {
          applyCastKv(cur, t);
          continue;
        }
        flush();
        inCast = false;
      }
      if (/^cast\s*:\s*$/.test(t)) {
        inCast = true;
        continue;
      }
      const kv = /^([a-zA-Z_]+)\s*:\s*(.*)$/.exec(t);
      if (kv && kv[1] === 'title') title = unquoteScalar(kv[2]);
    }
    flush();
  }

  const roleStyleMap = new Map(cast.filter((c) => c.persona).map((c) => [c.role, c.persona!]));
  const chapters: ParsedChapterDraft[] = [];
  let current: ParsedChapterDraft | null = null;
  let seq = 1;

  const ensureChapter = () => {
    if (!current) {
      current = { title: title || fallbackTitle || '粘贴文本播客', outline: [], segments: [] };
      chapters.push(current);
    }
    return current;
  };

  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[-=]{3,}$/.test(trimmed) || /^```/.test(trimmed)) continue;

    const h1 = /^#\s*(?:播客标题\s*[:：]\s*)?(.+)$/.exec(trimmed);
    if (h1 && !trimmed.startsWith('##')) {
      if (!title) title = h1[1].trim();
      continue;
    }
    const h2 = /^##\s*(?:章节\s*)?(.+)$/.exec(trimmed);
    if (h2) {
      const parts = h2[1]
        .split(/[｜|]/)
        .map((p) => p.trim())
        .filter(Boolean);
      current = {
        title: parts[parts.length - 1] || `章节 ${chapters.length + 1}`,
        outline: [],
        segments: [],
      };
      chapters.push(current);
      continue;
    }
    if (trimmed.startsWith('>')) {
      const bullet = /^[-*•]\s*(.+)$/.exec(trimmed.replace(/^>\s*/, '').trim());
      if (bullet && !/^[^:：]+[:：].+$/.test(bullet[1]))
        ensureChapter().outline.push(bullet[1].trim());
      continue;
    }

    const cleaned = trimmed.replace(/^[-*•]\s+/, '').trim();
    const canon =
      /^〔\s*([^〕]{1,20}?)\s*〕(?:\s*[（(]([^）)]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/.exec(cleaned);
    const bracket = !canon
      ? /^(?:【([^】]{1,20}?)】|\[([^\]]{1,20}?)\])(?:\s*[（(]([^）)]{1,28}?)[）)])?\s*[:：]?\s*(.+)$/.exec(
          cleaned
        )
      : null;
    const colon =
      !canon && !bracket
        ? /^(?:\*\*)?([^\s:：\]】〕*<>]{1,16})(?:\*\*)?\s*[:：]\s*(.+)$/.exec(cleaned)
        : null;

    let speaker = '主播';
    let style = '自然清晰';
    let text = cleaned.replace(/\*\*/g, '').trim();
    if (canon) {
      speaker = canon[1].trim();
      style = canon[2]?.trim() || roleStyleMap.get(speaker) || '自然清晰';
      text = canon[3].replace(/\*\*/g, '').trim();
    } else if (bracket) {
      const candidate = (bracket[1] || bracket[2] || '').trim();
      if (candidate && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(candidate)) {
        speaker = candidate;
        style = bracket[3]?.trim() || roleStyleMap.get(speaker) || '自然清晰';
        text = bracket[4].replace(/\*\*/g, '').trim();
      }
    } else if (
      colon &&
      !/^https?$/i.test(colon[1]) &&
      !colon[2].startsWith('//') &&
      !/^\d+$/.test(colon[1])
    ) {
      speaker = colon[1].trim();
      style = roleStyleMap.get(speaker) || '自然清晰';
      text = colon[2].replace(/\*\*/g, '').trim();
    }
    if (text) ensureChapter().segments.push({ id: `seg-${seq++}`, speaker, style, text });
  }

  return {
    title: title || fallbackTitle || '粘贴文本播客',
    cast,
    chapters: chapters.filter((c) => c.segments.length > 0),
  };
}

export function buildBindingsForSpeakers(
  speakers: string[],
  ttsEngine: TtsEngine,
  customVoices: VoiceProfile[],
  cast: CastHint[] = []
): SpeakerBinding[] {
  const castMap = new Map(cast.map((c) => [c.role, c]));
  const voiceIds = new Set(customVoices.map((v) => v.id));
  const mimoIds = new Set(MIMO_PRESET_VOICES.map((v) => v.id));
  const geminiIds = new Set(GEMINI_PRESET_VOICES.map((v) => v.id));

  return speakers.map((speaker, idx) => {
    const hint = castMap.get(speaker);
    if (hint?.voiceId) {
      if (hint.voiceId.startsWith('library:')) {
        const vid = hint.voiceId.slice('library:'.length);
        if (voiceIds.has(vid))
          return { speaker, source: 'voice-library', voiceId: vid, style: hint.persona };
      } else if (ttsEngine === 'mimo' && mimoIds.has(hint.voiceId)) {
        return { speaker, source: 'mimo-preset', voiceId: hint.voiceId, style: hint.persona };
      } else if (ttsEngine === 'gemini' && geminiIds.has(hint.voiceId)) {
        return { speaker, source: 'gemini-preset', voiceId: hint.voiceId, style: hint.persona };
      }
    }
    if ((ttsEngine === 'local' || ttsEngine === 'mimo') && customVoices[idx]) {
      return { speaker, source: 'voice-library', voiceId: customVoices[idx].id };
    }
    if (ttsEngine === 'mimo')
      return { speaker, source: 'mimo-preset', voiceId: idx === 0 ? '白桦' : '冰糖' };
    if (ttsEngine === 'gemini')
      return { speaker, source: 'gemini-preset', voiceId: idx === 0 ? 'Kore' : 'Puck' };
    return { speaker, source: 'local-default', voiceId: 'default' };
  });
}
