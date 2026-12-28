import type { RadarSource, RadarVideoItem } from './radarTypes.ts';
import { INNERTUBE_CLIENTS, fetchViaInnertube } from './youtubeClients.ts';

const CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;
const PLAYLIST_ID_REGEX = /^(PL|UU|FL|RD|OLAK5uy_)[a-zA-Z0-9_-]{10,}$/;
const HANDLE_REGEX = /^@[a-zA-Z0-9._-]{2,64}$/;
const ALLOWED_YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);

const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return NAMED_XML_ENTITIES[body] ?? match;
  });
}

async function fetchYouTubeSafe(initialUrl: string, maxRedirects = 3): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('已拦截非官方 YouTube 重定向地址');
    }
    const res = await fetch(currentUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('YouTube 请求重定向次数过多');
}

function extractTag(block: string, tagName: string): string {
  const escaped = tagName.replace(':', '\\:');
  const match = block.match(
    new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i')
  );
  return match ? decodeXmlEntities(match[1].trim()) : '';
}

function extractAttr(block: string, tagName: string, attrName: string): string {
  const escaped = tagName.replace(':', '\\:');
  const tagMatch = block.match(new RegExp(`<${escaped}\\s+[^>]*>`, 'i'));
  if (!tagMatch) return '';
  const attrMatch = tagMatch[0].match(new RegExp(`${attrName}=["']([^"']+)["']`, 'i'));
  return attrMatch ? decodeXmlEntities(attrMatch[1].trim()) : '';
}

export function buildRadarFeedUrl(
  source: Pick<RadarSource, 'kind' | 'channelId' | 'playlistId'>
): string {
  if (source.kind === 'playlist' && source.playlistId) {
    return `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(source.playlistId)}`;
  }
  if (source.channelId) {
    return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(source.channelId)}`;
  }
  throw new Error('订阅源缺少有效的 channelId 或 playlistId');
}

export function parseYouTubeAtomFeed(
  xml: string,
  source: Pick<RadarSource, 'id' | 'name' | 'group'>,
  fetchedAt = Date.now()
): { feedTitle: string; items: RadarVideoItem[] } {
  const feedTitle = extractTag(xml, 'title') || source.name;
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  const items: RadarVideoItem[] = [];

  for (const entry of entries) {
    const videoId = extractTag(entry, 'yt:videoId');
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;

    const rawTitle = extractTag(entry, 'title') || extractTag(entry, 'media:title');
    if (!rawTitle) continue;

    const altLink = extractAttr(entry, 'link', 'href');
    const isShort = altLink.includes('/shorts/');
    const publishedStr = extractTag(entry, 'published') || extractTag(entry, 'updated');
    const publishedAt = Number.isFinite(Date.parse(publishedStr))
      ? Date.parse(publishedStr)
      : fetchedAt;
    const rawDesc = extractTag(entry, 'media:description')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);
    const thumb = `https://i.ytimg.com/vi/${videoId}/hq720.jpg`;
    const viewsRaw = extractAttr(entry, 'media:statistics', 'views');
    const views = viewsRaw && /^\d+$/.test(viewsRaw) ? Number.parseInt(viewsRaw, 10) : undefined;

    items.push({
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      sourceId: source.id,
      sourceName: source.name || feedTitle,
      group: source.group,
      title: rawTitle,
      descriptionSnippet: rawDesc || undefined,
      publishedAt,
      thumbnailUrl: thumb,
      views,
      isShort,
      fetchedAt,
    });
  }

  return { feedTitle, items };
}

export async function fetchRadarSourceFeed(source: RadarSource): Promise<RadarVideoItem[]> {
  const feedUrl = buildRadarFeedUrl(source);
  const res = await fetchYouTubeSafe(feedUrl);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const xml = await res.text();
  return parseYouTubeAtomFeed(xml, source).items;
}

export interface ResolvedRadarSourceInput {
  kind: 'channel' | 'playlist';
  channelId?: string;
  playlistId?: string;
  handle?: string;
  name: string;
}

async function fetchFeedTitle(feedUrl: string): Promise<string> {
  const res = await fetchYouTubeSafe(feedUrl);
  if (!res.ok) throw new Error(`无法读取该 YouTube 公开订阅源（HTTP ${res.status}）`);
  const xml = await res.text();
  return extractTag(xml, 'title') || '';
}

async function resolveHandleToChannel(
  handle: string
): Promise<{ channelId: string; name: string }> {
  const normalized = handle.startsWith('@') ? handle : `@${handle}`;
  if (!HANDLE_REGEX.test(normalized)) {
    throw new Error('YouTube 频道 @handle 格式无效');
  }
  const res = await fetchYouTubeSafe(
    `https://www.youtube.com/@${encodeURIComponent(normalized.slice(1))}`
  );
  if (!res.ok) {
    throw new Error(`无法访问 YouTube 频道 ${normalized}（HTTP ${res.status}）`);
  }
  const html = await res.text();
  const candidates = new Set<string>();
  for (const pattern of [
    /<meta\s+itemprop="identifier"\s+content="(UC[a-zA-Z0-9_-]{22})"/i,
    /<link\s+rel="canonical"\s+href="https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})"/i,
    /"externalId":"(UC[a-zA-Z0-9_-]{22})"/,
    /https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/,
  ]) {
    const m = html.match(pattern);
    if (m?.[1]) candidates.add(m[1]);
  }
  const ogTitle = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i)?.[1];
  const decodedTitle = ogTitle ? decodeXmlEntities(ogTitle).trim() : '';

  for (const channelId of candidates) {
    try {
      const feedTitle = await fetchFeedTitle(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`
      );
      if (feedTitle) {
        return { channelId, name: decodedTitle || feedTitle };
      }
    } catch {
      // Try next candidate
    }
  }
  throw new Error(`未能从 ${normalized} 解析出有效的频道 ID，建议直接粘贴频道 /channel/UC... 链接`);
}

export async function resolveYouTubeRadarInput(
  rawInput: string
): Promise<ResolvedRadarSourceInput> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('请输入 YouTube 频道 @handle、频道链接或播放列表链接');
  }

  if (CHANNEL_ID_REGEX.test(trimmed)) {
    const title = await fetchFeedTitle(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`
    );
    return { kind: 'channel', channelId: trimmed, name: title || trimmed };
  }

  if (PLAYLIST_ID_REGEX.test(trimmed)) {
    const title = await fetchFeedTitle(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${trimmed}`
    );
    return { kind: 'playlist', playlistId: trimmed, name: title || trimmed };
  }

  if (HANDLE_REGEX.test(trimmed)) {
    const resolved = await resolveHandleToChannel(trimmed);
    return { kind: 'channel', channelId: resolved.channelId, handle: trimmed, name: resolved.name };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('请输入有效的 YouTube 频道链接、@handle 或播放列表链接');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('仅支持 HTTP/HTTPS 协议的官方 YouTube 地址');
  }
  if (!ALLOWED_YOUTUBE_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    throw new Error('仅支持官方 youtube.com 频道或播放列表链接');
  }

  const listParam = parsedUrl.searchParams.get('list')?.trim();
  if (listParam && PLAYLIST_ID_REGEX.test(listParam)) {
    const title = await fetchFeedTitle(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${listParam}`
    );
    return {
      kind: 'playlist',
      playlistId: listParam,
      name: title || `播放列表 ${listParam.slice(0, 8)}`,
    };
  }

  const channelMatch = parsedUrl.pathname.match(/^\/channel\/(UC[a-zA-Z0-9_-]{22})(?:\/|$)/);
  if (channelMatch?.[1]) {
    const channelId = channelMatch[1];
    const title = await fetchFeedTitle(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`
    );
    return { kind: 'channel', channelId, name: title || channelId };
  }

  const handleMatch = parsedUrl.pathname.match(/^\/(@[a-zA-Z0-9._-]{2,64})(?:\/|$)/);
  if (handleMatch?.[1]) {
    const resolved = await resolveHandleToChannel(handleMatch[1]);
    return {
      kind: 'channel',
      channelId: resolved.channelId,
      handle: handleMatch[1],
      name: resolved.name,
    };
  }

  throw new Error('无法识别该 YouTube 链接，支持 @频道名、/channel/UC... 或 ?list=... 播单链接');
}

export async function probeVideoDurationSec(videoId: string): Promise<number | undefined> {
  const client = INNERTUBE_CLIENTS[0];
  if (!client) return undefined;
  try {
    const details = await fetchViaInnertube(videoId, client);
    return typeof details.durationSec === 'number' && details.durationSec > 0
      ? details.durationSec
      : undefined;
  } catch {
    return undefined;
  }
}
