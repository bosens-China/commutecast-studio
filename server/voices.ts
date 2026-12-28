import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { probeAudioDuration } from './audioMedia.ts';
import { ensureAppDirs, getVoicesRootDir } from './config.ts';
import { getDb } from './db/database.ts';
import type { VoiceProfile, VoiceSource } from './types.ts';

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

function insertVoiceProfile(profile: VoiceProfile): void {
  const db = getDb();
  db.prepare(`
    INSERT OR REPLACE INTO voices (
      id, name, reference_text, persona, source, file_name, mime_type,
      byte_size, duration_sec, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    profile.id,
    profile.name,
    profile.referenceText,
    profile.persona,
    profile.source,
    profile.fileName,
    profile.mimeType,
    profile.byteSize,
    profile.durationSec ?? null,
    profile.createdAt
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
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM voices ORDER BY created_at DESC')
    .all() as unknown as VoiceRow[];
  return rows.map(mapVoiceRow);
}

export async function getVoiceById(id: string): Promise<VoiceProfile | null> {
  if (!VALID_VOICE_ID.test(id)) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM voices WHERE id = ?').get(id) as unknown as
    | VoiceRow
    | undefined;
  return row ? mapVoiceRow(row) : null;
}

export function getVoiceClipPath(voice: VoiceProfile): string {
  return path.join(getVoicesRootDir(), voice.fileName);
}

export async function readVoiceClipBase64(id: string): Promise<{
  voice: VoiceProfile;
  base64: string;
  mimeType: string;
} | null> {
  const voice = await getVoiceById(id);
  if (!voice) return null;
  const filePath = getVoiceClipPath(voice);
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
    source: 'voicedesign',
    fileName,
    mimeType: params.mimeType,
    byteSize: params.audioBytes.byteLength,
    ...(durationSec ? { durationSec: Number(durationSec.toFixed(2)) } : {}),
    createdAt: Date.now(),
  };

  insertVoiceProfile(profile);
  return profile;
}

export async function deleteVoiceProfile(id: string): Promise<boolean> {
  if (!VALID_VOICE_ID.test(id)) return false;
  const target = await getVoiceById(id);
  if (!target) return false;

  await fs.rm(getVoiceClipPath(target), { force: true }).catch(() => undefined);
  const db = getDb();
  const res = db.prepare('DELETE FROM voices WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}
