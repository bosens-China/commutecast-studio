import type { TranscriptLine, TranscriptWindow } from './types.ts';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (parsed.pathname === '/watch') {
    candidate = parsed.searchParams.get('v');
  } else if (
    parsed.pathname.startsWith('/shorts/') ||
    parsed.pathname.startsWith('/embed/') ||
    parsed.pathname.startsWith('/live/')
  ) {
    candidate = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
  }

  if (!candidate || !/^[a-zA-Z0-9_-]{11}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function parseYouTubeCaptionXml(xml: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];

  const textTagRegex = /<text\b[^>]*start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = textTagRegex.exec(xml)) !== null) {
    const startSec = Number.parseFloat(match[1]) || 0;
    const raw = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (raw) {
      lines.push({ startSec, text: raw });
    }
  }

  if (lines.length === 0) {
    const pTagRegex = /<p\b[^>]*t="(\d+)"[^>]*>([\s\S]*?)<\/p>/gi;
    while ((match = pTagRegex.exec(xml)) !== null) {
      const startSec = (Number.parseInt(match[1], 10) || 0) / 1000;
      const raw = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (raw) {
        lines.push({ startSec, text: raw });
      }
    }
  }

  const deduped: TranscriptLine[] = [];
  for (const line of lines) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === line.text) continue;
    deduped.push(line);
  }
  return deduped;
}

export function parseVttCaptions(vtt: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const blocks = vtt.replace(/\r\n/g, '\n').split(/\n{2,}/);
  const timeRegex =
    /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;

  for (const block of blocks) {
    const rawLines = block.split('\n').map((l) => l.trim());
    const timeIdx = rawLines.findIndex((l) => timeRegex.test(l));
    if (timeIdx === -1) continue;

    const m = timeRegex.exec(rawLines[timeIdx]);
    if (!m) continue;
    const hrs = Number.parseInt(m[1] || '0', 10);
    const mins = Number.parseInt(m[2] || '0', 10);
    const secs = Number.parseInt(m[3] || '0', 10);
    const ms = Number.parseInt(m[4] || '0', 10);
    const startSec = hrs * 3600 + mins * 60 + secs + ms / 1000;

    const text = decodeHtmlEntities(
      rawLines
        .slice(timeIdx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;
    const prev = lines[lines.length - 1];
    if (prev && (prev.text === text || prev.text.endsWith(text))) continue;
    lines.push({ startSec, text });
  }

  return lines;
}

export function extractShortDescriptionFromHtml(html: string): string | undefined {
  const marker = '"shortDescription":"';
  const start = html.indexOf(marker);
  if (start === -1) return undefined;

  let cursor = start + marker.length;
  let escaped = false;
  while (cursor < html.length) {
    const ch = html[cursor];
    if (escaped) {
      escaped = false;
      cursor++;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      cursor++;
      continue;
    }
    if (ch === '"') break;
    cursor++;
  }

  if (cursor >= html.length) return undefined;
  try {
    const decoded = JSON.parse(html.slice(start + marker.length - 1, cursor + 1)) as string;
    const trimmed = decoded.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTranscriptLines(lines: TranscriptLine[]): {
  cleanText: string;
  timestampedText: string;
} {
  const timestampedText = lines
    .map((line) => `[${formatTimestamp(line.startSec)}] ${line.text}`)
    .join('\n');

  const paragraphs: string[] = [];
  let buffer: string[] = [];
  for (const line of lines) {
    buffer.push(line.text);
    const joined = buffer.join(' ');
    if (buffer.length >= 4 || joined.length >= 180 || /[。！？.!?]$/.test(line.text)) {
      paragraphs.push(joined);
      buffer = [];
    }
  }
  if (buffer.length > 0) {
    paragraphs.push(buffer.join(' '));
  }

  return {
    cleanText: paragraphs.join('\n\n'),
    timestampedText,
  };
}

const NON_SPEAKER_PREFIXES = new Set(
  'http https note notes example examples summary title url source chapter section time date step tip warning info fig figure table ref link audio video topic part episode scene q a'.split(
    ' '
  )
);

export function estimateSpeakerCount(text: string): number {
  const explicit = new Set<string>();
  const explicitRegex =
    /^(?:说话人\s*\d+|Speaker\s*\d+|主播|主持人|搭档|嘉宾[A-Za-z0-9\u4e00-\u9fa5]?)\s*[:：]/gm;
  let m: RegExpExecArray | null;
  while ((m = explicitRegex.exec(text)) !== null) {
    explicit.add(m[0].replace(/[:：\s]+$/g, ''));
  }

  // Also detect repeated named speaker turns (e.g. "Alex:", "Dr. Chen:", "张教授:")
  const namedCounts = new Map<string, number>();
  const namedRegex =
    /^([A-Z][A-Za-z.\-']{1,18}(?:\s+[A-Z][A-Za-z.\-']{1,16})?|[\u4e00-\u9fa5]{2,6})\s*[:：]\s+\S/gm;
  while ((m = namedRegex.exec(text)) !== null) {
    const label = m[1].trim();
    const lower = label.toLowerCase();
    if (NON_SPEAKER_PREFIXES.has(lower) || /^\d+$/.test(label)) continue;
    namedCounts.set(lower, (namedCounts.get(lower) ?? 0) + 1);
  }
  const repeatedNamed = Array.from(namedCounts.entries()).filter(([, count]) => count >= 2).length;
  return Math.max(1, explicit.size, repeatedNamed);
}

function isSentenceBoundary(text: string): boolean {
  return /[。！？.!?…]["'”’）)]*$/.test(text.trim());
}

/**
 * Splits timestamped transcript lines into sentence-safe windows (default 45 min, clamped 15-90 min).
 */
export function splitTranscriptIntoWindows(
  lines: TranscriptLine[],
  windowMinutes = 45
): TranscriptWindow[] {
  if (lines.length === 0) return [];

  const clampedMin = Math.min(90, Math.max(15, Math.round(windowMinutes)));
  const targetWindowSec = clampedMin * 60;
  const minTailSec = Math.min(300, Math.round(targetWindowSec * 0.15));
  const searchMarginSec = 90;

  const totalEndSec = lines[lines.length - 1].startSec;
  const totalStartSec = lines[0].startSec;

  if (totalEndSec - totalStartSec <= targetWindowSec + minTailSec) {
    const formatted = formatTranscriptLines(lines);
    return [
      {
        index: 0,
        startSec: Math.floor(totalStartSec),
        endSec: Math.ceil(totalEndSec),
        label: `窗口 01｜${formatTimestamp(totalStartSec)} - ${formatTimestamp(totalEndSec)}`,
        charCount: formatted.cleanText.length,
        text: formatted.cleanText,
        timestampedText: formatted.timestampedText,
      },
    ];
  }

  const windows: TranscriptWindow[] = [];
  let startIdx = 0;

  while (startIdx < lines.length) {
    const winStartSec = lines[startIdx].startSec;
    const remainingSec = totalEndSec - winStartSec;
    if (remainingSec <= targetWindowSec + minTailSec) {
      const slice = lines.slice(startIdx);
      const formatted = formatTranscriptLines(slice);
      const endSec = slice[slice.length - 1].startSec;
      const idx = windows.length;
      windows.push({
        index: idx,
        startSec: Math.floor(winStartSec),
        endSec: Math.ceil(endSec),
        label: `窗口 ${String(idx + 1).padStart(2, '0')}｜${formatTimestamp(winStartSec)} - ${formatTimestamp(endSec)}`,
        charCount: formatted.cleanText.length,
        text: formatted.cleanText,
        timestampedText: formatted.timestampedText,
      });
      break;
    }

    const targetCutSec = winStartSec + targetWindowSec;
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = startIdx; i < lines.length - 1; i++) {
      const t = lines[i].startSec;
      if (t < targetCutSec - searchMarginSec) continue;
      if (t > targetCutSec + searchMarginSec) break;

      const distPenalty = Math.abs(t - targetCutSec) / searchMarginSec;
      const sentenceBonus = isSentenceBoundary(lines[i].text) ? 2.0 : 0;
      const gap = lines[i + 1].startSec - t;
      const gapBonus = gap >= 2.5 ? 1.2 : gap >= 1.2 ? 0.5 : 0;
      const score = sentenceBonus + gapBonus - distPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) {
      bestIdx = lines.findIndex((l, i) => i >= startIdx && l.startSec >= targetCutSec);
      if (bestIdx === -1 || bestIdx >= lines.length - 1) {
        bestIdx = lines.length - 1;
      }
    }

    const slice = lines.slice(startIdx, bestIdx + 1);
    const formatted = formatTranscriptLines(slice);
    const endSec = slice[slice.length - 1].startSec;
    const idx = windows.length;
    windows.push({
      index: idx,
      startSec: Math.floor(winStartSec),
      endSec: Math.ceil(endSec),
      label: `窗口 ${String(idx + 1).padStart(2, '0')}｜${formatTimestamp(winStartSec)} - ${formatTimestamp(endSec)}`,
      charCount: formatted.cleanText.length,
      text: formatted.cleanText,
      timestampedText: formatted.timestampedText,
    });

    startIdx = bestIdx + 1;
  }

  return windows;
}
