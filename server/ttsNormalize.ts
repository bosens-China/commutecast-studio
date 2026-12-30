import type { PronunciationHint } from './scriptValidator.ts';
import type { TtsEngine } from './types.ts';

export type SanityAnomalyKind =
  | 'empty_audio'
  | 'dead_silence'
  | 'truncated'
  | 'runaway'
  | 'abnormal_silence';

const ENGLISH_WORDS = new Set('DIM MID LID MIX MILL MILD DILL CIVIL VIVID LIVID MIMIC'.split(' '));
const ORDINAL_PREFIX =
  /(?:part|chapter|phase|stage|type|class|grade|tier|act|book|vol(?:ume)?|war|century|king|queen|pope|henry|louis|charles|edward|george|richard|elizabeth|apollo|mark|mk|gen(?:eration)?|series|version|level|factor|trimester|basel|section|article|title|episode|season|rule|exhibit|case|annex|clause|appendix|amendment|schedule|edition|release|第)\s*$/i;
const ORDINAL_SUFFIX = /^\s*(?:世|代|期|型|级|章|部|卷|类|度)/;
const ROMAN_TOKEN_RE = /(?<![A-Za-z])([IVXLCDM]{2,5})(?![A-Za-z0-9])/g;
const IPA_HINT_RE = /[/[\]ɪʊɛɔæʌəʃʒθðŋˈˌː]/;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const formatRomanAcronym = (token: string) => token.split('').join(' ');

function applyPronunciationHints(text: string, hints?: PronunciationHint[]): string {
  if (!hints?.length) return text;
  const safe = hints
    .map((h) => ({ term: (h?.term || '').trim(), spoken: (h?.spoken || '').trim() }))
    .filter((h) => h.term.length >= 2 && h.spoken.length > 0 && !IPA_HINT_RE.test(h.spoken))
    .sort((a, b) => b.term.length - a.term.length);
  if (safe.length === 0) return text;

  // Single-pass alternation (longest-first) prevents nested chained overwrites;
  // terms containing uppercase letters require exact-case match so "WHO" never alters "who".
  const exactMap = new Map<string, string>();
  const ciMap = new Map<string, string>();
  const uniqueTerms: string[] = [];
  const seenPattern = new Set<string>();
  for (const { term, spoken } of safe) {
    if (/[A-Z]/.test(term)) {
      if (!exactMap.has(term)) exactMap.set(term, spoken);
    } else {
      const lower = term.toLowerCase();
      if (!ciMap.has(lower)) ciMap.set(lower, spoken);
    }
    const patKey = term.toLowerCase();
    if (!seenPattern.has(patKey)) {
      seenPattern.add(patKey);
      uniqueTerms.push(escapeRegex(term));
    }
  }
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${uniqueTerms.join('|')})(?![A-Za-z0-9])`, 'gi');
  return text.replace(
    re,
    (match) => exactMap.get(match) ?? ciMap.get(match.toLowerCase()) ?? match
  );
}

/** Domain-agnostic, engine-aware TTS input normalization (never mutates displayed script). */
export function normalizeTextForTts(
  rawText: string,
  opts: {
    engine: TtsEngine;
    stabilizeRetry?: boolean;
    retryAttempt?: number;
    previousAnomalies?: SanityAnomalyKind[];
    pronunciationHints?: PronunciationHint[];
  }
): string {
  let text = [...rawText]
    .map((ch) => (ch === '\n' || ch === '\t' || ch.charCodeAt(0) >= 32 ? ch : ' '))
    .join('')
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`/g, '$1$2$3')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return '';
  // Local Qwen3 benefits from spoken-only English respelling hints; Cloud Gemini already handles English natively
  if (opts.engine === 'local' && opts.pronunciationHints?.length) {
    text = applyPronunciationHints(text, opts.pronunciationHints);
  }
  // Normalize technical/brand plus-suffixes ("C++", "C++20", "Disney+") for spoken pronunciation
  text = text
    .replace(/\bC\+\+(?=\d)/g, 'C plus plus ')
    .replace(/\bC\+\+(?![A-Za-z0-9+])/g, 'C plus plus')
    .replace(/\b([A-Za-z][A-Za-z0-9-]{1,20})\+(?![A-Za-z0-9+])/g, '$1 plus');
  if (opts.engine === 'local') {
    text = text.replace(ROMAN_TOKEN_RE, (m, tok: string, off: number) => {
      if (ENGLISH_WORDS.has(tok) || /^I{2,3}$/.test(tok)) return m;
      const before = text.slice(Math.max(0, off - 32), off);
      const after = text.slice(off + m.length, off + m.length + 8);
      if (ORDINAL_PREFIX.test(before) || ORDINAL_SUFFIX.test(after)) return m;
      return `${off > 0 && /\d/.test(text[off - 1]) ? ' ' : ''}${formatRomanAcronym(tok)}`;
    });
  }
  if (opts.stabilizeRetry) {
    text = text
      .replace(/(?:[？！?!]){2,}/g, (s) => (s.includes('？') || s.includes('?') ? '？' : '！'))
      .replace(/…{2,}|\.{3,}|[—-]{2,}\s*$/g, '。')
      .trim();
    // Autoregressive TTS occasionally answers short trailing questions instead of stopping
    const hadRunaway = opts.previousAnomalies?.some(
      (a) => a === 'runaway' || a === 'abnormal_silence'
    );
    if (hadRunaway && (opts.retryAttempt ?? 1) >= 2 && text.length <= 60) {
      text = text.replace(/[？?]$/, '。');
    }
  }
  return text;
}
