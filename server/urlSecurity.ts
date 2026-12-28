import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';

const ALLOWED_AUDIO_EXT_REGEX = /^\.(mp3|wav|m4a|mp4|mov|mkv|webm|ogg|flac|aac)$/;

export function isChildAlive(child: ChildProcess | null | undefined): boolean {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

export function safeKillChild(
  child: ChildProcess | null | undefined,
  signal: NodeJS.Signals = 'SIGTERM'
): void {
  if (!isChildAlive(child)) return;
  try {
    child?.kill(signal);
  } catch {
    // Process may have exited between liveness check and kill
  }
}

function isAllowedPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host === '127.0.0.1') {
    return true;
  }

  // IPv4 numeric check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) return false;
  const octets = ipv4Match.slice(1).map((part) => Number.parseInt(part, 10));
  if (octets.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return false;

  const [a, b] = octets;
  // Strictly block 0.0.0.0 and 169.254.0.0/16 link-local / cloud metadata
  if (a === 0 || (a === 169 && b === 254)) return false;
  // Loopback 127.0.0.0/8
  if (a === 127) return true;
  // RFC1918 private LAN ranges
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Validates that a local ASR/TTS service URL uses http(s) and points ONLY to loopback or RFC1918 LAN IPs.
 * Strictly blocks cloud metadata (169.254.x.x), credentials in URL, and public hosts (SSRF guard).
 */
export function sanitizeLocalServiceUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('本地服务地址格式无效，请填写有效的 http://127.0.0.1:<端口> 地址。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('本地服务地址仅支持 http:// 或 https:// 协议。');
  }
  if (parsed.username || parsed.password) {
    throw new Error('本地服务地址不允许包含内嵌凭据。');
  }
  if (!isAllowedPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error(
      `出于安全限制，本地服务地址仅允许本机回环（127.0.0.1 / localhost）或局域网私有 IP，已拒绝主机：${parsed.hostname}`
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Validates Xiaomi MiMo base URL: requires https: and strict xiaomimimo.com hostname allowlist
 * so MIMO_API_KEY can never be exfiltrated to an arbitrary host.
 */
export function sanitizeMimoBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('小米 MiMo API 地址格式无效。');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('小米 MiMo API 地址必须使用 https:// 协议。');
  }
  if (parsed.username || parsed.password) {
    throw new Error('小米 MiMo API 地址不允许包含内嵌凭据。');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'api.xiaomimimo.com' && !host.endsWith('.xiaomimimo.com')) {
    throw new Error(
      `小米 MiMo API 仅允许官方域名 api.xiaomimimo.com（或 *.xiaomimimo.com），已拒绝：${parsed.hostname}`
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function sanitizeUploadExt(fileName: string | undefined, fallback = '.mp3'): string {
  const ext = path.extname(fileName || '').toLowerCase();
  return ALLOWED_AUDIO_EXT_REGEX.test(ext) ? ext : fallback;
}

export const localServiceUrlSchema = z
  .string()
  .url()
  .refine(
    (val) => {
      try {
        sanitizeLocalServiceUrl(val);
        return true;
      } catch {
        return false;
      }
    },
    { message: '本地服务地址仅允许本机回环（127.0.0.1 / localhost）或局域网私有 IP' }
  );

export const mimoBaseUrlSchema = z
  .string()
  .url()
  .refine(
    (val) => {
      try {
        sanitizeMimoBaseUrl(val);
        return true;
      } catch {
        return false;
      }
    },
    { message: '小米 MiMo API 地址必须为 https://api.xiaomimimo.com 或 *.xiaomimimo.com' }
  );
