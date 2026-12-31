import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getCommuteCastHome } from './appPaths.ts';
import { getEnhancedEnv } from './envPath.ts';
import type { CookiesBrowser, TranscriptLine } from './types.ts';
import {
  extractShortDescriptionFromHtml,
  parseVttCaptions,
  parseYouTubeCaptionXml,
} from './windowing.ts';

const execFileAsync = promisify(execFile);

const ALLOWED_CAPTION_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'video.google.com',
]);

const ALLOWED_COOKIES_BROWSERS = new Set<CookiesBrowser>([
  'none',
  'chrome',
  'safari',
  'edge',
  'firefox',
  'arc',
]);

export interface RawCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
}

interface InnertubeClientConfig {
  id: 'innertube-android' | 'innertube-ios';
  clientName: 'ANDROID' | 'IOS';
  clientVersion: string;
  userAgent: string;
}

export const INNERTUBE_CLIENTS: InnertubeClientConfig[] = [
  {
    id: 'innertube-android',
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
  },
  {
    id: 'innertube-ios',
    clientName: 'IOS',
    clientVersion: '20.10.4',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
  },
];

export interface PlayerDetails {
  tracks: RawCaptionTrack[];
  durationSec?: number;
  title?: string;
  author?: string;
  description?: string;
  sourceEngine?: 'innertube-android' | 'innertube-ios' | 'watch-html';
  needsCookiesHint?: boolean;
}

export function getTrackDisplayName(track: RawCaptionTrack): string {
  if (track.name?.simpleText) return track.name.simpleText;
  if (Array.isArray(track.name?.runs)) {
    return track.name.runs
      .map((r) => r.text ?? '')
      .join('')
      .trim();
  }
  return track.languageCode || '未知语言';
}

export function selectPreferredTrack(
  tracks: RawCaptionTrack[],
  preferredLang?: string
): RawCaptionTrack | null {
  if (tracks.length === 0) return null;
  const score = (t: RawCaptionTrack): number => {
    let s = 0;
    const lang = (t.languageCode || '').toLowerCase();
    const isManual = t.kind !== 'asr';
    if (isManual) s += 20;
    if (preferredLang && lang.startsWith(preferredLang.toLowerCase())) s += 50;
    if (lang.startsWith('zh')) s += 30;
    else if (lang.startsWith('en')) s += 20;
    return s;
  };
  return [...tracks].sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function isSafeCaptionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_CAPTION_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export async function fetchYouTubeOEmbed(videoId: string): Promise<{
  title: string;
  author: string;
  thumbnailUrl: string;
}> {
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
  try {
    const res = await fetch(oembedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CommuteCastStudio/2.0)' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return {
        title: data.title?.trim() || `YouTube 视频 (${videoId})`,
        author: data.author_name?.trim() || 'YouTube 频道',
        thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    }
  } catch {
    // Fall back to default metadata
  }
  return {
    title: `YouTube 视频 (${videoId})`,
    author: 'YouTube 频道',
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

export async function fetchViaInnertube(
  videoId: string,
  client: InnertubeClientConfig
): Promise<PlayerDetails> {
  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': client.userAgent,
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: client.clientName,
          clientVersion: client.clientVersion,
          hl: 'en',
          gl: 'US',
        },
      },
      videoId,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    return { tracks: [] };
  }

  const json = (await res.json()) as {
    playabilityStatus?: { status?: string; reason?: string };
    videoDetails?: {
      title?: string;
      author?: string;
      lengthSeconds?: string;
      shortDescription?: string;
    };
    captions?: {
      playerCaptionsTracklistRenderer?: {
        captionTracks?: RawCaptionTrack[];
      };
    };
  };

  const playStatus = json.playabilityStatus?.status ?? '';
  const needsCookiesHint =
    playStatus === 'LOGIN_REQUIRED' ||
    playStatus === 'AGE_VERIFICATION_REQUIRED' ||
    /sign in|bot|cookies/i.test(json.playabilityStatus?.reason ?? '');

  const tracks = json.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  return {
    tracks,
    durationSec: json.videoDetails?.lengthSeconds
      ? Number.parseInt(json.videoDetails.lengthSeconds, 10)
      : undefined,
    title: json.videoDetails?.title,
    author: json.videoDetails?.author,
    description: json.videoDetails?.shortDescription?.trim() || undefined,
    sourceEngine: tracks.length > 0 ? client.id : undefined,
    needsCookiesHint,
  };
}

export async function fetchViaWatchHtml(videoId: string): Promise<PlayerDetails> {
  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!watchRes.ok) {
    return { tracks: [] };
  }

  const html = await watchRes.text();
  const description = extractShortDescriptionFromHtml(html);

  const marker = '"captionTracks":';
  const idx = html.indexOf(marker);
  if (idx === -1) return { tracks: [], description };

  const arrayStart = html.indexOf('[', idx);
  if (arrayStart === -1) return { tracks: [], description };

  let depth = 0;
  let inString = false;
  let escaped = false;
  let arrayEnd = -1;
  for (let i = arrayStart; i < html.length; i++) {
    const ch = html[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          arrayEnd = i + 1;
          break;
        }
      }
    }
  }

  if (arrayEnd === -1) return { tracks: [], description };

  try {
    const tracks = JSON.parse(html.slice(arrayStart, arrayEnd)) as RawCaptionTrack[];
    return { tracks, description, sourceEngine: tracks.length > 0 ? 'watch-html' : undefined };
  } catch {
    return { tracks: [], description };
  }
}

export async function resolveYtDlpCookieArgs(cookiesBrowser?: CookiesBrowser): Promise<string[]> {
  const cookieFile = path.join(getCommuteCastHome(), 'youtube-cookies.txt');
  try {
    const stat = await fs.stat(cookieFile);
    if (stat.isFile() && stat.size > 0) return ['--cookies', cookieFile];
  } catch {
    // No local cookies.txt file; fall back to browser option
  }
  if (cookiesBrowser && cookiesBrowser !== 'none' && ALLOWED_COOKIES_BROWSERS.has(cookiesBrowser)) {
    return ['--cookies-from-browser', cookiesBrowser];
  }
  return [];
}

export async function tryYtDlpSubtitlesFallback(params: {
  videoId: string;
  jobDir: string;
  preferredLang?: string;
  cookiesBrowser?: CookiesBrowser;
}): Promise<{ lines: TranscriptLine[]; language: string; isAutoGenerated: boolean } | null> {
  const subDir = path.join(params.jobDir, 'ytdlp-subs');
  await fs.mkdir(subDir, { recursive: true });
  const subLangs = params.preferredLang
    ? `${params.preferredLang}.*,en-orig,en,zh.*`
    : 'en-orig,en,zh-Hans,zh-Hant,zh.*';
  const args = [
    '--ignore-errors',
    '--skip-download',
    '--write-sub',
    '--write-auto-sub',
    '--sub-format',
    'srv1/vtt/best',
    '--sub-langs',
    subLangs,
    '-o',
    path.join(subDir, '%(id)s.%(ext)s'),
    ...(await resolveYtDlpCookieArgs(params.cookiesBrowser)),
    `https://www.youtube.com/watch?v=${params.videoId}`,
  ];

  try {
    // `--ignore-errors` may still exit non-zero if an auto-translated track returns HTTP 429,
    // so check downloaded files even when execFileAsync rejects.
    await execFileAsync('yt-dlp', args, { timeout: 60000, env: getEnhancedEnv() }).catch(
      () => undefined
    );
    const files = (await fs.readdir(subDir)).filter(
      (f) => f.endsWith('.srv1') || f.endsWith('.vtt')
    );
    const pref = params.preferredLang?.trim().toLowerCase();
    const fileScore = (f: string): number => {
      const lower = f.toLowerCase();
      if (pref && lower.includes(`.${pref}`)) return 4;
      if (
        lower.includes('.zh-hans.') ||
        lower.includes('.zh-hant.') ||
        lower.includes('.zh-cn.') ||
        lower.includes('.zh-tw.') ||
        lower.includes('.zh-hk.') ||
        lower.includes('.zh.')
      ) {
        return 3;
      }
      if (lower.includes('.en-orig.')) return 2;
      if (lower.includes('.en.')) return 1;
      return 0;
    };
    const subFile = files.sort((a, b) => fileScore(b) - fileScore(a))[0];
    if (!subFile) return null;

    const raw = await fs.readFile(path.join(subDir, subFile), 'utf8');
    const lines = subFile.endsWith('.srv1') ? parseYouTubeCaptionXml(raw) : parseVttCaptions(raw);
    if (lines.length === 0) return null;

    const parts = subFile.split('.');
    const lang = parts.length >= 3 ? parts[parts.length - 2] : 'unknown';
    return { lines, language: lang, isAutoGenerated: true };
  } catch {
    return null;
  }
}
