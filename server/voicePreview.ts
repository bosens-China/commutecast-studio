import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureAppDirs, getVoicePreviewsRootDir, loadConfig } from './config.ts';
import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES, synthesizeWithMimo } from './mimoTts.ts';
import { synthesizeCloudTts, synthesizeSegmentViaLocalProxy } from './tts.ts';
import type { PresetVoiceOption, TtsEngine } from './types.ts';

const VALID_LOCAL_VOICE_ID = /^[a-zA-Z0-9_\u4e00-\u9fff.-]{1,64}$/;
const VALID_CACHE_KEY = /^(mimo|gemini|local)-[a-f0-9]{16}\.(wav|mp3)$/;

const SAMPLE_TEXT_ZH = '你好，欢迎收听晨途播客工坊。今天我们用轻松聊天的方式，把复杂内容讲明白。';
const SAMPLE_TEXT_EN =
  "Hi there, welcome to CommuteCast Studio. Let's turn complex ideas into an easy listen.";
const PREVIEW_CACHE_VERSION = 'v1';

export class VoicePreviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoicePreviewValidationError';
  }
}

export interface VoicePreviewResult {
  cached: boolean;
  cacheKey: string;
  audioUrl: string;
  mimeType: string;
  sampleText: string;
}

const inFlightPreviews = new Map<string, Promise<VoicePreviewResult>>();

function findPresetMeta(engine: TtsEngine, voiceId: string): PresetVoiceOption | undefined {
  if (engine === 'mimo') return MIMO_PRESET_VOICES.find((v) => v.id === voiceId);
  if (engine === 'gemini') return GEMINI_PRESET_VOICES.find((v) => v.id === voiceId);
  return undefined;
}

export function validatePreviewRequest(
  engine: TtsEngine,
  rawVoiceId: string
): {
  engine: TtsEngine;
  voiceId: string;
  sampleText: string;
} {
  const voiceId = rawVoiceId.trim();
  if (!voiceId) {
    throw new VoicePreviewValidationError('请指定要试听的音色 ID。');
  }

  if (engine === 'mimo') {
    const meta = findPresetMeta('mimo', voiceId);
    if (!meta) {
      throw new VoicePreviewValidationError(`不支持的 MiMo 预置音色：${voiceId}`);
    }
    const sampleText = meta.language === 'en' ? SAMPLE_TEXT_EN : SAMPLE_TEXT_ZH;
    return { engine, voiceId: meta.id, sampleText };
  }

  if (engine === 'gemini') {
    const meta = findPresetMeta('gemini', voiceId);
    if (!meta) {
      throw new VoicePreviewValidationError(`不支持的 Gemini 预置音色：${voiceId}`);
    }
    return { engine, voiceId: meta.id, sampleText: SAMPLE_TEXT_ZH };
  }

  if (!VALID_LOCAL_VOICE_ID.test(voiceId)) {
    throw new VoicePreviewValidationError('本地预置音色 ID 格式无效。');
  }
  const isEnglishOnly = voiceId === '英文女' || voiceId === '英文男';
  return {
    engine,
    voiceId,
    sampleText: isEnglishOnly ? SAMPLE_TEXT_EN : SAMPLE_TEXT_ZH,
  };
}

export function buildPreviewCacheStem(params: {
  engine: TtsEngine;
  voiceId: string;
  modelScope?: string;
}): string {
  const digest = crypto
    .createHash('sha256')
    .update(
      `${PREVIEW_CACHE_VERSION}|${params.engine}|${params.modelScope || ''}|${params.voiceId}`
    )
    .digest('hex')
    .slice(0, 16);
  return `${params.engine}-${digest}`;
}

export function resolveSafeVoicePreviewPath(
  cacheKey: string
): { filePath: string; mimeType: string } | null {
  if (!VALID_CACHE_KEY.test(cacheKey)) return null;
  const root = path.resolve(getVoicePreviewsRootDir());
  const resolved = path.resolve(root, cacheKey);
  if (!resolved.startsWith(`${root}${path.sep}`)) return null;
  const mimeType = cacheKey.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav';
  return { filePath: resolved, mimeType };
}

async function findExistingPreviewFile(
  stem: string
): Promise<{ cacheKey: string; mimeType: string } | null> {
  const root = getVoicePreviewsRootDir();
  for (const ext of ['.wav', '.mp3'] as const) {
    const candidate = `${stem}${ext}`;
    const target = path.join(root, candidate);
    try {
      const stat = await fs.stat(target);
      if (stat.isFile() && stat.size > 0) {
        return { cacheKey: candidate, mimeType: ext === '.mp3' ? 'audio/mpeg' : 'audio/wav' };
      }
    } catch {
      // Cache miss
    }
  }
  return null;
}

async function writePreviewAtomic(cacheKey: string, bytes: Buffer): Promise<void> {
  await ensureAppDirs();
  const root = getVoicePreviewsRootDir();
  await fs.mkdir(root, { recursive: true });
  const target = path.join(root, cacheKey);
  const tmp = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export async function generateOrGetVoicePreview(params: {
  engine: TtsEngine;
  voiceId: string;
}): Promise<VoicePreviewResult> {
  const { engine, voiceId, sampleText } = validatePreviewRequest(params.engine, params.voiceId);
  const config = await loadConfig();
  const modelScope =
    engine === 'local' ? config.ttsLocalModel : engine === 'mimo' ? config.mimoModel : '';
  const stem = buildPreviewCacheStem({ engine, voiceId, modelScope });

  const existing = await findExistingPreviewFile(stem);
  if (existing) {
    return {
      cached: true,
      cacheKey: existing.cacheKey,
      audioUrl: `/api/voices/preview/${encodeURIComponent(existing.cacheKey)}`,
      mimeType: existing.mimeType,
      sampleText,
    };
  }

  const inflight = inFlightPreviews.get(stem);
  if (inflight) return inflight;

  const task = (async (): Promise<VoicePreviewResult> => {
    let audioBytes: Buffer;
    let ext: '.wav' | '.mp3' = '.wav';

    if (engine === 'mimo') {
      const res = await synthesizeWithMimo({
        text: sampleText,
        voiceId,
        mode: 'preset',
      });
      audioBytes = res.audioBytes;
      ext = res.mimeType.includes('mpeg') || res.mimeType.includes('mp3') ? '.mp3' : '.wav';
    } else if (engine === 'gemini') {
      const res = await synthesizeCloudTts({
        segments: [
          {
            speaker: '主播',
            style: '自然清晰的播客讲述',
            text: sampleText,
          },
        ],
        speakerVoices: [
          {
            speaker: '主播',
            cloudVoice: voiceId,
            style: '自然清晰的播客讲述',
          },
        ],
      });
      audioBytes = Buffer.from(res.audioBase64, 'base64');
      ext = res.mimeType.includes('mpeg') || res.mimeType.includes('mp3') ? '.mp3' : '.wav';
    } else {
      const res = await synthesizeSegmentViaLocalProxy({
        baseUrl: config.ttsLocalBaseUrl,
        model: config.ttsLocalModel,
        text: sampleText,
        voice: voiceId,
        style: '自然清晰、语速从容的中文播客讲述',
        speed: 0.94,
      });
      audioBytes = res.audioBytes;
      ext = res.ext === '.mp3' ? '.mp3' : '.wav';
    }

    if (audioBytes.byteLength === 0) {
      throw new Error('试听音频合成结果为空，请稍后重试。');
    }

    const cacheKey = `${stem}${ext}`;
    await writePreviewAtomic(cacheKey, audioBytes);

    return {
      cached: false,
      cacheKey,
      audioUrl: `/api/voices/preview/${encodeURIComponent(cacheKey)}`,
      mimeType: ext === '.mp3' ? 'audio/mpeg' : 'audio/wav',
      sampleText,
    };
  })();

  inFlightPreviews.set(stem, task);
  try {
    return await task;
  } finally {
    if (inFlightPreviews.get(stem) === task) {
      inFlightPreviews.delete(stem);
    }
  }
}
