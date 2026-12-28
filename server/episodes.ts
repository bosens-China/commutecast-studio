import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { Context } from 'hono';
import { ensureAppDirs, getCommuteCastHome, loadConfig } from './config.ts';
import type {
  EpisodeRecord,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from './types.ts';

const execFileAsync = promisify(execFile);
const VALID_EPISODE_ID = /^[a-zA-Z0-9_-]{4,64}$/;
let episodesWriteChain: Promise<void> = Promise.resolve();

function withEpisodesWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const run = episodesWriteChain.then(task, task);
  episodesWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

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
  const target = getEpisodesIndexPath();
  const tmp = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(episodes, null, 2), 'utf8');
  await fs.rename(tmp, target);
}

export async function getEpisodeById(id: string): Promise<EpisodeRecord | null> {
  if (!VALID_EPISODE_ID.test(id)) return null;
  const episodes = await listEpisodes();
  return episodes.find((e) => e.id === id) ?? null;
}

export async function appendEpisodeRecord(episode: EpisodeRecord): Promise<EpisodeRecord> {
  return withEpisodesWriteLock(async () => {
    const existing = await listEpisodes();
    const next = [episode, ...existing.filter((e) => e.id !== episode.id)];
    await saveEpisodesIndex(next);
    return episode;
  });
}

export async function updateEpisodeRecord(
  id: string,
  patch: { title?: string; branchLabel?: string }
): Promise<EpisodeRecord | null> {
  if (!VALID_EPISODE_ID.test(id)) return null;
  return withEpisodesWriteLock(async () => {
    const existing = await listEpisodes();
    const index = existing.findIndex((e) => e.id === id);
    if (index === -1) return null;

    const next: EpisodeRecord = { ...existing[index] };
    if (typeof patch.title === 'string') {
      const trimmedTitle = patch.title.trim();
      if (trimmedTitle) next.title = trimmedTitle;
    }
    if (patch.branchLabel !== undefined) {
      const trimmedBranch = patch.branchLabel.trim();
      next.branchLabel = trimmedBranch || undefined;
    }

    existing[index] = next;
    await saveEpisodesIndex(existing);
    return next;
  });
}

export async function deleteEpisodeRecord(id: string): Promise<boolean> {
  if (!VALID_EPISODE_ID.test(id)) return false;
  return withEpisodesWriteLock(async () => {
    const existing = await listEpisodes();
    const target = existing.find((e) => e.id === id);
    if (!target) return false;

    if (target.filePath) {
      await fs.rm(target.filePath, { force: true }).catch(() => undefined);
    }
    await saveEpisodesIndex(existing.filter((e) => e.id !== id));
    return true;
  });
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

export interface ClipTimingEntry {
  segmentIndices: number[];
  durationSec: number;
  pauseAfterMs: number;
}

/**
 * Calculates exact per-segment startSec/endSec from probed clip durations and inter-clip pauses.
 * For batched clips (Gemini TTS), distributes the clip duration proportionally by segment text length.
 */
export function applySegmentTimestamps(
  segments: ScriptSegment[],
  clips: ClipTimingEntry[],
  maxDurationSec?: number
): ScriptSegment[] {
  const timed = segments.map((s) => ({ ...s }));
  const round2 = (n: number) => Number(Math.max(0, n).toFixed(2));
  const clamp = (n: number) =>
    typeof maxDurationSec === 'number' && maxDurationSec > 0 ? Math.min(n, maxDurationSec) : n;

  let cursor = 0;
  for (let cIdx = 0; cIdx < clips.length; cIdx++) {
    const clip = clips[cIdx];
    const dur = Number.isFinite(clip.durationSec) && clip.durationSec > 0 ? clip.durationSec : 0;
    const indices = clip.segmentIndices.filter((i) => i >= 0 && i < timed.length);

    if (indices.length === 1) {
      const seg = timed[indices[0]];
      seg.startSec = round2(clamp(cursor));
      seg.endSec = round2(clamp(cursor + dur));
    } else if (indices.length > 1) {
      const weights = indices.map((i) => Math.max(1, timed[i].text.length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let subCursor = cursor;
      for (let k = 0; k < indices.length; k++) {
        const seg = timed[indices[k]];
        const share = dur * (weights[k] / totalWeight);
        seg.startSec = round2(clamp(subCursor));
        seg.endSec = round2(clamp(subCursor + share));
        subCursor += share;
      }
    }

    const isLastClip = cIdx === clips.length - 1;
    const pauseSec = !isLastClip && clip.pauseAfterMs > 0 ? clip.pauseAfterMs / 1000 : 0;
    cursor += dur + pauseSec;
  }
  return timed;
}

/**
 * Generates a concise default branch label such as "MiMo · 白桦/冰糖" or "Gemini · Kore".
 */
export function buildDefaultBranchLabel(
  engine: TtsEngine,
  bindings: SpeakerBinding[],
  customVoices: VoiceProfile[] = []
): string {
  const engineName = engine === 'mimo' ? 'MiMo' : engine === 'gemini' ? 'Gemini' : '本地';
  const voiceMap = new Map(customVoices.map((v) => [v.id, v.name]));
  const names: string[] = [];

  for (const b of bindings) {
    let label = '';
    if (b.source === 'voice-library') {
      label = voiceMap.get(b.voiceId) || b.voiceId;
    } else if (b.voiceId === 'mimo_default' || b.voiceId === 'default' || !b.voiceId) {
      label = '默认';
    } else {
      label = b.voiceId;
    }
    if (label && !names.includes(label)) {
      names.push(label);
    }
  }

  if (names.length === 0) return `${engineName} · 默认`;
  if (names.length <= 2) return `${engineName} · ${names.join('/')}`;
  return `${engineName} · ${names.slice(0, 2).join('/')}+${names.length - 2}`;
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
    baseHeaders['Content-Disposition'] =
      `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`;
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
