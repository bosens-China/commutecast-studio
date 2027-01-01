import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { Context } from 'hono';
import { ensureAppDirs, getCoversRootDir } from './config.ts';

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const COVER_FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

export function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase();
  if (ip === '::' || ip === '::1') return true;
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (net.isIPv4(tail)) return isPrivateIpv4(tail);
    return true;
  }
  // Unique local fc00::/7 (fc/fd) and link-local fe80::/10 (fe8-feb) and multicast ff00::/8
  if (/^(fc|fd|fe[89ab]|ff)/.test(ip)) return true;
  return false;
}

/**
 * Validates that a remote cover URL is strictly HTTPS and does not target localhost,
 * private/RFC1918 networks, link-local metadata endpoints, or embedded credentials.
 */
export function isSafeCoverUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) return !isPrivateIpv4(host);
  if (ipVersion === 6) return !isPrivateIpv6(host);

  // Block bare numeric/octal/hex single-label hosts like http://2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return false;
  if (!host.includes('.')) return false;

  return true;
}

/**
 * Resolves a cover path only if it strictly resides inside ~/.commutecast/covers/.
 * Prevents arbitrary local file reads via client-supplied coverPath.
 */
export function resolveSafeCoverPath(rawPath?: string): string | undefined {
  const trimmed = rawPath?.trim();
  if (!trimmed) return undefined;
  const coversRoot = path.resolve(getCoversRootDir());
  const resolved = path.resolve(trimmed);
  if (!resolved.startsWith(`${coversRoot}${path.sep}`)) return undefined;
  return resolved;
}

export async function resolvesToSafePublicIps(rawUrl: string): Promise<boolean> {
  try {
    const host = new URL(rawUrl).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.+$/, '');
    if (!host) return false;
    const ipVersion = net.isIP(host);
    if (ipVersion === 4) return !isPrivateIpv4(host);
    if (ipVersion === 6) return !isPrivateIpv6(host);
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) return false;
    return records.every((rec) =>
      rec.family === 4 ? !isPrivateIpv4(rec.address) : !isPrivateIpv6(rec.address)
    );
  } catch {
    return false;
  }
}

function detectImageFormat(
  bytes: Buffer
): { ext: 'jpg' | 'png' | 'webp'; mimeType: string } | null {
  if (bytes.length < 12) return null;

  // Strict magic-byte validation only (never trust remote Content-Type alone)
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { ext: 'png', mimeType: 'image/png' };
  }
  if (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }
  return null;
}

async function readResponseBytesWithLimit(
  res: Response,
  limitBytes: number
): Promise<Buffer | null> {
  const declared = Number.parseInt(res.headers.get('content-length') || '', 10);
  if (Number.isFinite(declared) && declared > limitBytes) {
    return null;
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    return ab.byteLength <= limitBytes ? Buffer.from(ab) : null;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limitBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

/**
 * Fetches an HTTPS cover image with SSRF protection, 10s timeout, and 5MB cap,
 * saving it to ~/.commutecast/covers/<safeKey>.<ext>. Returns null gracefully on any failure.
 */
export async function cacheCoverFromUrl(
  url: string,
  key: string
): Promise<{ coverPath: string; mimeType: string } | null> {
  if (!isSafeCoverUrl(url)) return null;

  const safeKey =
    key.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
    crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);

  try {
    let currentUrl = url.trim();
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isSafeCoverUrl(currentUrl)) return null;
      if (!(await resolvesToSafePublicIps(currentUrl))) return null;
      res = await fetch(currentUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EarFlow/3.0)' },
        redirect: 'manual',
        signal: AbortSignal.timeout(COVER_FETCH_TIMEOUT_MS),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res || !res.ok) return null;

    const bytes = await readResponseBytesWithLimit(res, MAX_COVER_BYTES);
    if (!bytes || bytes.length === 0) return null;

    const detected = detectImageFormat(bytes);
    if (!detected) return null;

    await ensureAppDirs();
    const coverPath = path.join(getCoversRootDir(), `${safeKey}.${detected.ext}`);
    await fs.writeFile(coverPath, bytes);
    return { coverPath, mimeType: detected.mimeType };
  } catch {
    return null;
  }
}

function mimeFromCoverPath(coverPath: string): string {
  const ext = path.extname(coverPath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

/**
 * Streams a cached cover image from ~/.commutecast/covers/ with path-containment guard.
 */
export async function streamCoverImage(c: Context, coverPath?: string): Promise<Response> {
  const resolved = resolveSafeCoverPath(coverPath);
  if (!resolved) {
    return c.json({ error: coverPath ? '封面路径无效。' : '该单集没有缓存封面图。' }, 404);
  }

  try {
    const bytes = await fs.readFile(resolved);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': mimeFromCoverPath(resolved),
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return c.json({ error: '封面图片文件不存在。' }, 404);
  }
}
