import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { probeAudioDuration } from './audioMedia.ts';
import { ensureAppDirs, getVoicesRootDir } from './config.ts';
import type { VoiceProfile, VoiceSource } from './types.ts';

const VALID_VOICE_ID = /^[a-zA-Z0-9_-]{4,64}$/;

function getVoicesIndexPath(): string {
  return path.join(getVoicesRootDir(), 'voices.json');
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
  try {
    const raw = await fs.readFile(getVoicesIndexPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as VoiceProfile[]) : [];
  } catch {
    return [];
  }
}

async function saveVoiceIndex(voices: VoiceProfile[]): Promise<void> {
  await ensureAppDirs();
  await fs.writeFile(getVoicesIndexPath(), JSON.stringify(voices, null, 2), 'utf8');
}

export async function getVoiceById(id: string): Promise<VoiceProfile | null> {
  if (!VALID_VOICE_ID.test(id)) return null;
  const voices = await listCustomVoices();
  return voices.find((v) => v.id === id) ?? null;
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

  const existing = await listCustomVoices();
  await saveVoiceIndex([profile, ...existing]);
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

  const existing = await listCustomVoices();
  await saveVoiceIndex([profile, ...existing]);
  return profile;
}

export async function deleteVoiceProfile(id: string): Promise<boolean> {
  if (!VALID_VOICE_ID.test(id)) return false;
  const existing = await listCustomVoices();
  const target = existing.find((v) => v.id === id);
  if (!target) return false;

  await fs.rm(getVoiceClipPath(target), { force: true }).catch(() => undefined);
  await saveVoiceIndex(existing.filter((v) => v.id !== id));
  return true;
}
