export interface ShareEpisodeResult {
  status: 'shared' | 'copied' | 'cancelled' | 'failed';
  url: string;
  isLoopback: boolean;
  message: string;
}

export function buildEpisodeShareUrl(episodeId: string, origin?: string): string {
  const base = (origin ?? (typeof window !== 'undefined' ? window.location.origin : '')).replace(
    /\/+$/,
    ''
  );
  return `${base}/listen/${encodeURIComponent(episodeId)}`;
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '0.0.0.0' ||
    normalized.endsWith('.localhost')
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy for non-HTTPS LAN contexts
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function shareEpisodeLink(episode: {
  id: string;
  title: string;
}): Promise<ShareEpisodeResult> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const url = buildEpisodeShareUrl(episode.id, origin);
  const isLoopback = isLoopbackHostname(hostname);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: episode.title, url });
      return {
        status: 'shared',
        url,
        isLoopback,
        message: isLoopback
          ? '已调起系统分享（本机地址在手机上需改用局域网 IP）'
          : '已调起系统分享',
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { status: 'cancelled', url, isLoopback, message: '' };
      }
      // Fall back to clipboard copy when Web Share fails or is disallowed
    }
  }

  const copied = await copyTextToClipboard(url);
  if (copied) {
    return {
      status: 'copied',
      url,
      isLoopback,
      message: isLoopback
        ? '已复制播放链接（当前为本机地址，手机打开请改用局域网 IP）'
        : '已复制沉浸播放链接',
    };
  }

  return {
    status: 'failed',
    url,
    isLoopback,
    message: '复制失败，请直接复制浏览器地址栏链接',
  };
}
