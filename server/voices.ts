import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { probeAudioDuration } from './audioMedia.ts';
import {
  ensureAppDirs,
  getVoicesRootDir,
  loadConfig,
  resolveGeminiKeys,
  saveConfig,
} from './config.ts';
import { getDb } from './db/database.ts';
import {
  buildLocalServiceTimeoutError,
  buildLocalServiceUnavailableError,
  isNetworkConnectionError,
  isTimeoutError,
  LocalServiceTimeoutError,
  LocalServiceUnavailableError,
} from './doctor.ts';
import { transcribeAudioFileWithGemini } from './tts.ts';
import type { VoiceProfile, VoiceSource } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';

const VALID_VOICE_ID = /^[a-zA-Z0-9_-]{4,64}$/;

interface VoiceRow {
  id: string;
  name: string;
  reference_text: string;
  persona: string;
  source: VoiceSource;
  file_name: string;
  mime_type: string;
  byte_size: number;
  duration_sec: number | null;
  created_at: number;
}

function mapVoiceRow(row: VoiceRow): VoiceProfile {
  return {
    id: row.id,
    name: row.name,
    referenceText: row.reference_text,
    persona: row.persona,
    source: row.source,
    fileName: row.file_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    ...(row.duration_sec !== null && row.duration_sec !== undefined
      ? { durationSec: Number(row.duration_sec) }
      : {}),
    createdAt: Number(row.created_at),
  };
}

function insertVoiceProfile(p: VoiceProfile): void {
  getDb()
    .prepare(
      'INSERT OR REPLACE INTO voices (id, name, reference_text, persona, source, file_name, mime_type, byte_size, duration_sec, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      p.id,
      p.name,
      p.referenceText,
      p.persona,
      p.source,
      p.fileName,
      p.mimeType,
      p.byteSize,
      p.durationSec ?? null,
      p.createdAt
    );
}

function extFromMime(mimeType: string, originalName?: string): string {
  const fromName = originalName ? path.extname(originalName).toLowerCase() : '';
  if (/^\.(wav|mp3|m4a|ogg|webm|flac|aac)$/.test(fromName)) return fromName;
  const lower = mimeType.toLowerCase();
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('webm')) return '.webm';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('mp4') || lower.includes('m4a')) return '.m4a';
  return '.wav';
}

function mimeFromExt(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.webm') return 'audio/webm';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  return 'audio/wav';
}

export async function listCustomVoices(): Promise<VoiceProfile[]> {
  return (
    getDb().prepare('SELECT * FROM voices ORDER BY created_at DESC').all() as unknown as VoiceRow[]
  ).map(mapVoiceRow);
}

export async function getVoiceById(id: string): Promise<VoiceProfile | null> {
  if (!VALID_VOICE_ID.test(id)) return null;
  const row = getDb().prepare('SELECT * FROM voices WHERE id = ?').get(id) as unknown as
    | VoiceRow
    | undefined;
  return row ? mapVoiceRow(row) : null;
}

export function resolveSafeVoiceClipPath(voice: VoiceProfile): string {
  const name = voice.fileName.trim();
  const root = path.resolve(getVoicesRootDir());
  const resolved = path.resolve(root, name);
  if (!name || path.basename(name) !== name || !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error('无效的音色音频文件路径。');
  }
  return resolved;
}

export async function readVoiceClipBase64(id: string): Promise<{
  voice: VoiceProfile;
  base64: string;
  mimeType: string;
} | null> {
  const voice = await getVoiceById(id);
  if (!voice) return null;
  const filePath = resolveSafeVoiceClipPath(voice);
  const bytes = await fs.readFile(filePath);
  return {
    voice,
    base64: bytes.toString('base64'),
    mimeType: voice.mimeType || mimeFromExt(voice.fileName),
  };
}

export async function createVoiceProfile(params: {
  file: File;
  name: string;
  referenceText?: string;
  persona?: string;
  source?: VoiceSource;
}): Promise<VoiceProfile> {
  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error('请为音色填写名称（如「我的声音」或「陈默」）。');
  }

  await ensureAppDirs();
  const id = `voice-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const mimeType = (params.file.type || 'audio/wav').split(';')[0].trim();
  const ext = extFromMime(mimeType, params.file.name);
  const fileName = `${id}${ext}`;
  const targetPath = path.join(getVoicesRootDir(), fileName);

  const nodeStream = Readable.fromWeb(params.file.stream() as unknown as NodeWebReadableStream);
  await pipeline(nodeStream, createWriteStream(targetPath));

  const stat = await fs.stat(targetPath);
  if (stat.size === 0) {
    await fs.rm(targetPath, { force: true });
    throw new Error('上传的参考音频为空文件，请重新上传或录制 3–10 秒清晰人声。');
  }

  const durationSec = await probeAudioDuration(targetPath).catch(() => undefined);

  const profile: VoiceProfile = {
    id,
    name: cleanName.slice(0, 40),
    referenceText: (params.referenceText ?? '').trim().slice(0, 400),
    persona: (params.persona ?? '').trim().slice(0, 200),
    source: params.source ?? 'upload',
    fileName,
    mimeType: mimeType || mimeFromExt(fileName),
    byteSize: stat.size,
    ...(durationSec ? { durationSec: Number(durationSec.toFixed(2)) } : {}),
    createdAt: Date.now(),
  };

  insertVoiceProfile(profile);
  return profile;
}

export async function saveGeneratedVoiceClip(params: {
  audioBytes: Buffer;
  mimeType: string;
  name: string;
  referenceText: string;
  persona: string;
  source?: VoiceSource;
}): Promise<VoiceProfile> {
  await ensureAppDirs();
  const id = `voice-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const ext = extFromMime(params.mimeType);
  const fileName = `${id}${ext}`;
  const targetPath = path.join(getVoicesRootDir(), fileName);
  await fs.writeFile(targetPath, params.audioBytes);

  const durationSec = await probeAudioDuration(targetPath).catch(() => undefined);
  const profile: VoiceProfile = {
    id,
    name: params.name,
    referenceText: params.referenceText,
    persona: params.persona,
    source: params.source ?? 'voicedesign',
    fileName,
    mimeType: params.mimeType,
    byteSize: params.audioBytes.byteLength,
    ...(durationSec ? { durationSec: Number(durationSec.toFixed(2)) } : {}),
    createdAt: Date.now(),
  };

  insertVoiceProfile(profile);
  return profile;
}

export async function updateCustomVoice(
  id: string,
  patch: { name?: string; persona?: string; referenceText?: string }
): Promise<VoiceProfile | null> {
  if (!VALID_VOICE_ID.test(id)) return null;
  const existing = await getVoiceById(id);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 40) : existing.name;
  if (!nextName) throw new Error('音色名称不能为空。');
  const nextPersona =
    patch.persona !== undefined ? patch.persona.trim().slice(0, 200) : existing.persona;
  const nextReferenceText =
    patch.referenceText !== undefined
      ? patch.referenceText.trim().slice(0, 400)
      : existing.referenceText;

  getDb()
    .prepare('UPDATE voices SET name = ?, persona = ?, reference_text = ? WHERE id = ?')
    .run(nextName, nextPersona, nextReferenceText, id);
  return { ...existing, name: nextName, persona: nextPersona, referenceText: nextReferenceText };
}

export class VoiceRefTranscribeError extends Error {
  status: 400 | 502 | 503;
  code?: string;

  constructor(message: string, status: 400 | 502 | 503, code?: string) {
    super(message);
    this.name = 'VoiceRefTranscribeError';
    this.status = status;
    this.code = code;
  }
}

function normalizeRefTranscript(raw: string): string {
  return raw
    .replace(/^\s*说话人\s*\d+\s*[:：]\s*/, '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim()
    .slice(0, 400);
}

async function transcribeRefViaLocalAsr(params: {
  bytes: Buffer;
  fileName: string;
  mimeType: string;
  baseUrl: string;
  model: string;
}): Promise<string> {
  const cleanBase = sanitizeLocalServiceUrl(params.baseUrl);
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(params.bytes)], { type: params.mimeType }),
    params.fileName
  );
  form.append('model', params.model);

  let res: Response;
  try {
    res = await fetch(`${cleanBase}/v1/audio/transcriptions`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) throw buildLocalServiceTimeoutError('asr', cleanBase);
    if (isNetworkConnectionError(err)) throw buildLocalServiceUnavailableError('asr', cleanBase);
    throw err;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `本地 ASR 返回 HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`
    );
  }

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json')
    ? ((await res.json()) as { text?: string; transcript?: string })
    : { text: await res.text() };
  const text = (data.text ?? data.transcript ?? '').trim();
  if (!text) throw new Error('本地 ASR 未识别出有效文字，请确认录音清晰或手动填写参考文本。');
  return text;
}

export async function transcribeVoiceAudioFile(params: {
  filePath: string;
  fileName: string;
  mimeType: string;
  bytes?: Buffer;
}): Promise<{ text: string; engine: string }> {
  const [config, keys] = await Promise.all([loadConfig(), resolveGeminiKeys()]);
  const hasGeminiKey = Boolean(keys.free.value || keys.paid.value);
  const useLocalAsr = config.asrMode === 'local';

  if (!hasGeminiKey && !useLocalAsr) {
    throw new VoiceRefTranscribeError(
      '尚未配置 Gemini API Key，且当前未启用本地 ASR。请先在「引擎与硬件」填写 Gemini API Key，或切换为本地离线 ASR 模式。',
      400
    );
  }

  const runGemini = async (chunkLabel: string) => {
    const text = await transcribeAudioFileWithGemini({
      filePath: params.filePath,
      mimeType: params.mimeType,
      chunkLabel,
    });
    return { text: normalizeRefTranscript(text), engine: 'gemini-3.5-transcribe' };
  };

  if (useLocalAsr) {
    try {
      const bytes = params.bytes ?? (await fs.readFile(params.filePath));
      const text = await transcribeRefViaLocalAsr({
        bytes,
        fileName: params.fileName,
        mimeType: params.mimeType,
        baseUrl: config.asrLocalBaseUrl,
        model: config.asrLocalModel,
      });
      return { text: normalizeRefTranscript(text), engine: `local:${config.asrLocalModel}` };
    } catch (err) {
      const isLocalDown =
        err instanceof LocalServiceUnavailableError || err instanceof LocalServiceTimeoutError;
      if (isLocalDown && hasGeminiKey) {
        return runGemini('音色干声参考文本自动识别（本地不可达回退）');
      }
      if (err instanceof LocalServiceTimeoutError) {
        throw new VoiceRefTranscribeError(
          `本地 ASR 服务响应超时（${config.asrLocalBaseUrl}），请稍后重试或在「引擎与硬件」配置 Gemini API Key。`,
          503,
          err.code
        );
      }
      if (err instanceof LocalServiceUnavailableError) {
        throw new VoiceRefTranscribeError(
          `无法连接本地 ASR 服务（${config.asrLocalBaseUrl}），且未配置 Gemini API Key。请先启动本地语音识别服务，或在「引擎与硬件」填写 Gemini API Key。`,
          503,
          err.code
        );
      }
      throw err;
    }
  }

  return runGemini('音色干声参考文本自动识别');
}

export async function deleteVoiceProfile(id: string): Promise<boolean> {
  if (!VALID_VOICE_ID.test(id)) return false;
  const target = await getVoiceById(id);
  if (!target) return false;
  await fs.rm(resolveSafeVoiceClipPath(target), { force: true }).catch(() => undefined);
  const deleted = Number(getDb().prepare('DELETE FROM voices WHERE id = ?').run(id).changes) > 0;
  if (deleted) {
    const cfg = await loadConfig().catch(() => null);
    const isHit = (v?: string) => v === id || v === `library:${id}` || v === `voice-library:${id}`;
    if (cfg) {
      const nextByEngine: Partial<Record<'local' | 'gemini', string>> = {};
      for (const eng of ['local', 'gemini'] as const) {
        if (isHit(cfg.defaultHostVoiceByEngine?.[eng])) nextByEngine[eng] = '';
      }
      const patch: Parameters<typeof saveConfig>[0] = {
        ...(isHit(cfg.defaultHostVoiceId) ? { defaultHostVoiceId: '' } : {}),
        ...(Object.keys(nextByEngine).length > 0 ? { defaultHostVoiceByEngine: nextByEngine } : {}),
      };
      if (Object.keys(patch).length > 0) await saveConfig(patch).catch(() => undefined);
    }
  }
  return deleted;
}
