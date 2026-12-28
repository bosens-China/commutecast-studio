import type { TranscriptLine } from '../types';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

/**
 * Validates and extracts an 11-character YouTube video ID from standard YouTube URLs.
 */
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

export function isValidYouTubeUrl(rawUrl: string): boolean {
  return extractYouTubeVideoId(rawUrl) !== null;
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

/**
 * Parses YouTube timedtext XML (<text start="1.23" dur="2.0">...</text> or <p t="1230">...</p>)
 * into clean deduplicated transcript lines.
 */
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

/**
 * Safely extracts the YouTube `shortDescription` JSON string from watch page HTML.
 */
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
    if (ch === '"') {
      break;
    }
    cursor++;
  }

  if (cursor >= html.length) return undefined;
  const jsonStringLiteral = html.slice(start + marker.length - 1, cursor + 1);
  try {
    const decoded = JSON.parse(jsonStringLiteral) as string;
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
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
