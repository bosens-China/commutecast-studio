export interface GlossarySourceInput {
  videoTitle: string;
  videoDescription?: string;
  allChapters: Array<{ title: string; summary?: string; outline: string[] }>;
}

const STOP_WORDS = new Set(
  'THE AND FOR WITH FROM INTO THIS THAT WHAT WHEN WHERE WHY HOW ALL ARE NOT BUT NOW NEW LIVE DAY PART FULL OFFICIAL STREAM TALK KEYNOTE SESSION VIDEO DEMO INTRO UPDATE BUILDING INTRODUCING WELCOME USING ABOUT YOUR OUR YOU WILL CAN GET MAKE MORE MOST VERY JUST ONLY ALSO THAN THEN HTTP HTTPS WWW COM ORG NET YOUTUBE WATCH DURING BECAUSE HOWEVER PEOPLE HISTORY MARKET HEALTH CRISIS GLOBAL WORLD MODERN FUTURE SYSTEM MODEL STUDY RESEARCH REPORT ANALYSIS CHANGE GROWTH VALUE POWER STATE PUBLIC SOCIAL ECONOMIC FINANCIAL MEDICAL CLINICAL HUMAN BRAIN ENERGY CLIMATE POLICY THEORY SCIENCE NATURE CULTURE SOCIETY STORY SERIES EPISODE QUESTION ANSWER PROBLEM SOLUTION LESSON SECRET TRUTH GUIDE REVIEW SUMMARY'.split(
    ' '
  )
);

const VERSIONED_TERM_REGEX = /\b[A-Z][A-Za-z0-9+.-]{1,20}\s+v?\d+(?:\.\d+){0,2}\b/g;
const BRAND_TECH_REGEX =
  /\b(?:[A-Z][A-Za-z0-9-]{1,18}\+(?!\w)|[A-Z][a-z]+[A-Z][A-Za-z0-9.-]*\b|[A-Z]{2,8}(?:\d+)?\b|[A-Z][a-z]{2,18}(?:\.js|\.ts|\.rs)?\b)/g;
const TWO_WORD_NAME_REGEX = /\b([A-Z][a-z]{1,16}\s+[A-Z][a-z]{1,16})\b/g;

/** Common acronyms frequently translated naturally into Chinese; exclude from strict English-literal coverage checks. */
const TRANSLATABLE_ACRONYMS = new Set(
  'AI US UK EU UN USA USD RMB CNY GDP CPI FED IMF CEO CFO CTO COO IPO API LLM GPU CPU RAM SSD OS WHO FDA CDC NATO ECB SEC ETF ESG ROI DNA RNA MRI WTO OPEC'.split(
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

interface ScoredTerm {
  canonical: string;
  score: number;
  occurrences: number;
  authoritative: boolean;
}

function collectFromText(
  text: string,
  weight: number,
  authoritative: boolean,
  scores: Map<string, ScoredTerm>
): void {
  if (!text) return;
  const add = (raw: string, bonus = 0) => {
    const term = raw.replace(/[.,;:!?()[\]{}"'`]+$/g, '').trim();
    if (!isUsefulTerm(term)) return;
    const key = term.toLowerCase();
    const prev = scores.get(key);
    if (prev) {
      prev.score += weight + bonus;
      prev.occurrences += 1;
      if (authoritative && !prev.authoritative) {
        prev.authoritative = true;
        prev.canonical = term;
      } else if (
        prev.authoritative === authoritative &&
        term.length > prev.canonical.length &&
        /[A-Z+]/.test(term)
      ) {
        prev.canonical = term;
      }
    } else {
      scores.set(key, { canonical: term, score: weight + bonus, occurrences: 1, authoritative });
    }
  };
  for (const m of text.matchAll(VERSIONED_TERM_REGEX)) add(m[0], 4);
  for (const m of text.matchAll(TWO_WORD_NAME_REGEX)) add(m[1], 2);
  for (const m of text.matchAll(BRAND_TECH_REGEX)) {
    if (/[A-Z].*[A-Z]|\+|\.js|\.ts|\d/.test(m[0]) || m[0].length >= 4) add(m[0], 1);
  }
}

function splitTermVersion(term: string): { stem: string; version: string; major: string } {
  const match = /^(.+?)\s+v?(\d+(?:\.\d+){0,2})$/i.exec(term.trim());
  if (!match) return { stem: term.trim(), version: '', major: '' };
  const version = match[2];
  return { stem: match[1].trim(), version, major: version.split('.')[0] };
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

function isSubsequence(shorter: string, longer: string): boolean {
  let i = 0;
  for (let j = 0; j < longer.length && i < shorter.length; j++) {
    if (shorter[i] === longer[j]) i += 1;
  }
  return i === shorter.length;
}

/**
 * Domain-agnostic near-spelling detector used to purge ASR/auto-caption typos copied by Planner
 * when an authoritative metadata form (or stronger canonical form) exists.
 */
function isNearSpellingVariant(candidate: string, canonical: string): boolean {
  const candParts = splitTermVersion(candidate);
  const canonParts = splitTermVersion(canonical);
  if (candParts.major !== canonParts.major) return false;

  const candNorm = candParts.stem.toLowerCase().replace(/[^a-z0-9+]/g, '');
  const canonNorm = canonParts.stem.toLowerCase().replace(/[^a-z0-9+]/g, '');
  if (!candNorm || !canonNorm) return false;
  if (candNorm === canonNorm) {
    return (
      candParts.version === canonParts.version ||
      canonParts.version.startsWith(`${candParts.version}.`) ||
      candParts.version.startsWith(`${canonParts.version}.`)
    );
  }
  if (candNorm.includes('+') !== canonNorm.includes('+')) return false;

  // Protect distinct multi-capital acronyms / camelCase brands (e.g. OpenAI vs OpenAPI, GitHub vs GitLab).
  const candCaps = (candParts.stem.match(/[A-Z]/g) ?? []).join('');
  const canonCaps = (canonParts.stem.match(/[A-Z]/g) ?? []).join('');
  if (candCaps.length >= 2 && canonCaps.length >= 2 && candCaps !== canonCaps) return false;

  const minLen = Math.min(candNorm.length, canonNorm.length);
  const maxLen = Math.max(candNorm.length, canonNorm.length);
  const dist = levenshteinDistance(candNorm, canonNorm);
  if (dist === 0 || dist > 2) return false;

  if (candParts.major) {
    if (minLen < 3 || dist / maxLen > 0.36) return false;
    if (dist === 1) return true;
    const [shorter, longer] =
      candNorm.length <= canonNorm.length ? [candNorm, canonNorm] : [canonNorm, candNorm];
    return (
      candNorm[0] === canonNorm[0] &&
      candNorm[candNorm.length - 1] === canonNorm[canonNorm.length - 1] &&
      (minLen >= 5 || isSubsequence(shorter, longer))
    );
  }

  if (minLen >= 5 && dist === 1) return true;
  return minLen >= 6 && dist === 2 && dist / maxLen <= 0.25 && candNorm[0] === canonNorm[0];
}

function partitionGlossaryTerms(
  input: GlossarySourceInput,
  maxTerms = 28
): { authoritative: string[]; plannerCandidates: string[] } {
  const scores = new Map<string, ScoredTerm>();
  collectFromText(input.videoTitle, 8, true, scores);
  if (input.videoDescription)
    collectFromText(input.videoDescription.slice(0, 4000), 5, true, scores);
  for (const ch of input.allChapters) {
    collectFromText(ch.title, 3, false, scores);
    if (ch.summary) collectFromText(ch.summary, 1, false, scores);
    for (const item of ch.outline) collectFromText(item, 2, false, scores);
  }

  const all = Array.from(scores.values());
  const authoritative = all
    .filter((t) => t.authoritative)
    .sort((a, b) => b.score - a.score || a.canonical.localeCompare(b.canonical))
    .slice(0, maxTerms)
    .map((t) => t.canonical);

  const remainingSlots = Math.max(0, maxTerms - authoritative.length);
  const plannerSorted = all
    .filter((t) => !t.authoritative)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.occurrences - a.occurrences ||
        b.canonical.length - a.canonical.length ||
        a.canonical.localeCompare(b.canonical)
    );

  const plannerCandidates: string[] = [];
  for (const item of plannerSorted) {
    if (plannerCandidates.length >= remainingSlots) break;
    if (authoritative.some((auth) => isNearSpellingVariant(item.canonical, auth))) continue;
    if (plannerCandidates.some((kept) => isNearSpellingVariant(item.canonical, kept))) continue;
    plannerCandidates.push(item.canonical);
  }
  return { authoritative, plannerCandidates };
}

export function extractGlossaryTerms(input: GlossarySourceInput, maxTerms = 28): string[] {
  const { authoritative, plannerCandidates } = partitionGlossaryTerms(input, maxTerms);
  return [...authoritative, ...plannerCandidates].slice(0, maxTerms);
}

const HARD_OUTLINE_ENTITY_RE = /(?:[A-Z]{2,}|[a-z][A-Z]|\d|\+|\.(?:js|ts|rs|py|go|io)\b)/;

export function extractOutlineEntities(title: string, outline: string[]): string[] {
  const scores = new Map<string, ScoredTerm>();
  collectFromText(title, 5, true, scores);
  for (const item of outline) collectFromText(item, 3, false, scores);
  return Array.from(scores.values())
    .filter(
      (x) =>
        x.canonical.length >= 3 &&
        !TRANSLATABLE_ACRONYMS.has(x.canonical.toUpperCase()) &&
        HARD_OUTLINE_ENTITY_RE.test(x.canonical)
    )
    .sort((a, b) => b.score - a.score || b.canonical.length - a.canonical.length)
    .slice(0, 12)
    .map((x) => x.canonical);
}

export function buildGlossaryLockMarkdown(input: GlossarySourceInput): string {
  const { authoritative, plannerCandidates } = partitionGlossaryTerms(input);
  const lines = ['### 本片术语与专有名词锁定表（Glossary Lock）'];
  if (authoritative.length > 0) {
    lines.push(
      `- 官方元数据锁定专有名词（以标题与简介为准，高可信，严禁拼错、拆词或生硬半英半中音译）：${authoritative.map((t) => `\`${t}\``).join('、')}`
    );
  }
  if (plannerCandidates.length > 0) {
    lines.push(
      `- 大纲提取候选专有名词（来自自动字幕规划，可能含同音/近音误识别，仅供参考；请结合上下文与领域常识核验后再采用，绝不盲目照抄明显错拼）：${plannerCandidates.map((t) => `\`${t}\``).join('、')}`
    );
  }
  if (authoritative.length === 0 && plannerCandidates.length === 0) {
    lines.push('- 请严格保留原文出现的人名、机构名、产品名与版本号，严禁随意音译或拆词。');
  }
  lines.push(
    '- 同一核心术语、品牌或人物在全集内锁定单一叫法与译名，切勿在同一集里来回切换近义译法。',
    '- 自动字幕常出现人名、品牌、版本号与专业术语的同音/近音错词，请结合视频主题与上下文主动纠偏，注意多义词按所属行业准确翻译（避免直译腔或跨领域串义），严禁出现明显错别字影响 TTS 朗读。'
  );
  return lines.join('\n');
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
