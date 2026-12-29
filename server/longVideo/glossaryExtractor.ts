export interface GlossarySourceInput {
  videoTitle: string;
  videoDescription?: string;
  allChapters: Array<{ title: string; summary?: string; outline: string[] }>;
}

const STOP_WORDS = new Set(
  'THE AND FOR WITH FROM INTO THIS THAT WHAT WHEN WHERE WHY HOW ALL ARE NOT BUT NOW NEW LIVE DAY PART FULL OFFICIAL STREAM TALK KEYNOTE SESSION VIDEO DEMO INTRO UPDATE BUILDING INTRODUCING WELCOME USING ABOUT YOUR OUR YOU WILL CAN GET MAKE MORE MOST VERY JUST ONLY ALSO THAN THEN HTTP HTTPS WWW COM ORG NET YOUTUBE WATCH'.split(
    ' '
  )
);

const VERSIONED_TERM_REGEX = /\b[A-Z][A-Za-z0-9+.-]{1,20}\s+v?\d+(?:\.\d+){0,2}\b/g;
const BRAND_TECH_REGEX =
  /\b(?:[A-Z][A-Za-z0-9-]{1,18}\+(?!\w)|[A-Z][a-z]+[A-Z][A-Za-z0-9.-]*\b|[A-Z]{2,8}(?:\d+)?\b|[A-Z][a-z]{2,18}(?:\.js|\.ts|\.rs)?\b)/g;
const TWO_WORD_NAME_REGEX = /\b([A-Z][a-z]{1,16}\s+[A-Z][a-z]{1,16})\b/g;

/** Common acronyms frequently translated naturally into Chinese; exclude from strict English-literal coverage checks. */
const TRANSLATABLE_ACRONYMS = new Set(
  'AI US UK EU UN USA USD RMB CNY GDP CPI FED IMF CEO CFO CTO COO IPO API LLM GPU CPU RAM SSD OS'.split(
    ' '
  )
);

function isUsefulTerm(term: string): boolean {
  if (term.length < 2 || term.length > 36 || /^\d+$/.test(term)) return false;
  if (STOP_WORDS.has(term.toUpperCase())) return false;
  const parts = term.split(/\s+/);
  return !(
    parts.length === 2 &&
    (STOP_WORDS.has(parts[0].toUpperCase()) || STOP_WORDS.has(parts[1].toUpperCase()))
  );
}

function collectFromText(
  text: string,
  weight: number,
  scores: Map<string, { canonical: string; score: number }>
): void {
  if (!text) return;
  const add = (raw: string, bonus = 0) => {
    const term = raw.replace(/[.,;:!?()[\]{}"'`]+$/g, '').trim();
    if (!isUsefulTerm(term)) return;
    const key = term.toLowerCase();
    const prev = scores.get(key);
    if (prev) {
      prev.score += weight + bonus;
      if (term.length > prev.canonical.length && /[A-Z+]/.test(term)) prev.canonical = term;
    } else {
      scores.set(key, { canonical: term, score: weight + bonus });
    }
  };
  for (const m of text.matchAll(VERSIONED_TERM_REGEX)) add(m[0], 4);
  for (const m of text.matchAll(TWO_WORD_NAME_REGEX)) add(m[1], 2);
  for (const m of text.matchAll(BRAND_TECH_REGEX)) {
    if (/[A-Z].*[A-Z]|\+|\.js|\.ts|\d/.test(m[0]) || m[0].length >= 4) add(m[0], 1);
  }
}

export function extractGlossaryTerms(input: GlossarySourceInput, maxTerms = 28): string[] {
  const scores = new Map<string, { canonical: string; score: number }>();
  collectFromText(input.videoTitle, 5, scores);
  if (input.videoDescription) collectFromText(input.videoDescription.slice(0, 4000), 2, scores);
  for (const ch of input.allChapters) {
    collectFromText(ch.title, 4, scores);
    if (ch.summary) collectFromText(ch.summary, 2, scores);
    for (const item of ch.outline) collectFromText(item, 3, scores);
  }
  return Array.from(scores.values())
    .sort((a, b) => b.score - a.score || a.canonical.localeCompare(b.canonical))
    .slice(0, maxTerms)
    .map((x) => x.canonical);
}

export function extractOutlineEntities(title: string, outline: string[]): string[] {
  const scores = new Map<string, { canonical: string; score: number }>();
  collectFromText(title, 5, scores);
  for (const item of outline) collectFromText(item, 3, scores);
  return Array.from(scores.values())
    .filter((x) => x.canonical.length >= 3 && !TRANSLATABLE_ACRONYMS.has(x.canonical.toUpperCase()))
    .sort((a, b) => b.score - a.score || b.canonical.length - a.canonical.length)
    .slice(0, 12)
    .map((x) => x.canonical);
}

export function buildGlossaryLockMarkdown(input: GlossarySourceInput): string {
  const terms = extractGlossaryTerms(input);
  const termsLine =
    terms.length > 0
      ? `- 本片锁定核心专有名词（以标题与简介为准，严禁拼错、拆词或生硬半英半中音译）：${terms.map((t) => `\`${t}\``).join('、')}`
      : '- 请严格保留原文出现的人名、机构名、产品名与版本号，严禁随意音译或拆词。';

  return [
    '### 本片术语与专有名词锁定表（Glossary Lock）',
    termsLine,
    '- 同一核心术语、品牌或人物在全集内锁定单一叫法与译名，切勿在同一集里来回切换近义译法。',
    '- 结合视频主题与上下文校验自动字幕中的同音错词，注意多义词按所属行业准确翻译（避免直译腔或跨领域串义），严禁出现明显错别字影响 TTS 朗读。',
  ].join('\n');
}

export function normalizeForSimilarity(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

export function diceBigramSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeForSimilarity(aRaw);
  const b = normalizeForSimilarity(bRaw);
  if (a.length < 2 || b.length < 2) return a === b && a.length > 0 ? 1 : 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cur = counts.get(bg) ?? 0;
    if (cur > 0) {
      overlap += 1;
      counts.set(bg, cur - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

export function hasLongCommonSubstring(a: string, b: string, minLen = 24): boolean {
  if (a.length < minLen || b.length < minLen) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  for (let i = 0; i <= shorter.length - minLen; i += 4) {
    if (longer.includes(shorter.slice(i, i + minLen))) return true;
  }
  return longer.includes(shorter.slice(shorter.length - minLen));
}
