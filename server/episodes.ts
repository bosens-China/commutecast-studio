import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { Context } from 'hono';
import { ensureAppDirs, getCommuteCastHome, loadConfig } from './config.ts';
import type { EpisodeRecord } from './types.ts';

const execFileAsync = promisify(execFile);
const VALID_EPISODE_ID = /^[a-zA-Z0-9_-]{4,64}$/;

function getEpisodesIndexPath(): string {
  return path.join(getCommuteCastHome(), 'episodes.json');
}

export async function listEpisodes(): Promise<EpisodeRecord[]> {
  try {
    const raw = await fs.readFile(getEpisodesIndexPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as EpisodeRecord[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

async function saveEpisodesIndex(episodes: EpisodeRecord[]): Promise<void> {
  await ensureAppDirs();
  await fs.writeFile(getEpisodesIndexPath(), JSON.stringify(episodes, null, 2), 'utf8');
}

export async function getEpisodeById(id: string): Promise<EpisodeRecord | null> {
  if (!VALID_EPISODE_ID.test(id)) return null;
  const episodes = await listEpisodes();
  return episodes.find((e) => e.id === id) ?? null;
}

export async function appendEpisodeRecord(episode: EpisodeRecord): Promise<EpisodeRecord> {
  const existing = await listEpisodes();
  const next = [episode, ...existing.filter((e) => e.id !== episode.id)];
  await saveEpisodesIndex(next);
  return episode;
}

export async function deleteEpisodeRecord(id: string): Promise<boolean> {
  if (!VALID_EPISODE_ID.test(id)) return false;
  const existing = await listEpisodes();
  const target = existing.find((e) => e.id === id);
  if (!target) return false;

  if (target.filePath) {
    await fs.rm(target.filePath, { force: true }).catch(() => undefined);
  }
  await saveEpisodesIndex(existing.filter((e) => e.id !== id));
  return true;
}

export async function revealEpisodeInFileManager(id: string): Promise<{ filePath: string }> {
  const episode = await getEpisodeById(id);
  if (!episode) {
    throw new Error('未找到对应的播客单集。');
  }
  const resolved = path.resolve(episode.filePath);
  await fs.access(resolved);

  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-R', resolved], { timeout: 5000 });
  } else if (process.platform === 'win32') {
    await execFileAsync('explorer.exe', [`/select,${resolved}`], { timeout: 5000 });
  } else {
    await execFileAsync('xdg-open', [path.dirname(resolved)], { timeout: 5000 });
  }

  return { filePath: resolved };
}

export async function getEpisodesListing(): Promise<{
  episodes: EpisodeRecord[];
  outputDir: string;
}> {
  const [episodes, config] = await Promise.all([listEpisodes(), loadConfig()]);
  return { episodes, outputDir: config.outputDir };
}

/**
 * Streams a local audio file with full HTTP Range / 206 Partial Content support for browser scrubbing.
 */
export async function streamAudioFileWithRange(
  c: Context,
  filePath: string,
  mimeType: string,
  downloadFileName?: string
): Promise<Response> {
  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return c.json({ error: '音频文件不存在或已被移出输出目录。' }, 404);
  }

  const fileSize = stat.size;
  const rangeHeader = c.req.header('range');
  const baseHeaders: Record<string, string> = {
    'Content-Type': mimeType || 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  if (downloadFileName) {
    const safeName = downloadFileName.replace(/["\\\r\n]/g, '_');
    baseHeaders['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`;
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${fileSize}` },
      });
    }

    const startStr = match[1];
    const endStr = match[2];
    let start = startStr ? Number.parseInt(startStr, 10) : 0;
    let end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;

    if (!startStr && endStr) {
      const suffixLength = Number.parseInt(endStr, 10);
      start = Math.max(0, fileSize - suffixLength);
      end = fileSize - 1;
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= fileSize ||
      end < start
    ) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${fileSize}` },
      });
    }

    end = Math.min(end, fileSize - 1);
    const chunkSize = end - start + 1;
    const nodeStream = createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': String(chunkSize),
      },
    });
  }

  const nodeStream = createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  return new Response(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(fileSize),
    },
  });
}
