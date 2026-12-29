import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { probeAudioDuration } from './audioMedia.ts';
import type { TtsEngine } from './types.ts';

export type SanityAnomalyKind =
  | 'empty_audio'
  | 'dead_silence'
  | 'truncated'
  | 'runaway'
  | 'abnormal_silence';

export interface AcousticClipMetrics {
  durationSec: number;
  byteLength: number;
  format: 'pcm-wav' | 'other';
  rmsDb?: number;
  silenceRatio?: number;
  maxInternalSilenceSec?: number;
  trailingSilenceSec?: number;
}

export interface ClipSanityReport {
  ok: boolean;
  expectedSec: number;
  actualSec: number;
  ratio: number;
  anomalies: SanityAnomalyKind[];
  score: number;
  reason?: string;
}

interface HarnessAttemptInput {
  text: string;
  attempt: number;
  previousAnomalies: SanityAnomalyKind[];
  promptDirective?: string;
}

type SynthOut = { audioBytes: Buffer; mimeType: string; modelUsed?: string };
type SynthFn = (input: HarnessAttemptInput) => Promise<SynthOut>;

export interface HarnessClipResult extends SynthOut {
  durationSec: number;
  attempts: number;
  retried: boolean;
  usedFallback: boolean;
  fallbackEngine?: TtsEngine;
  sanity: ClipSanityReport;
  normalizedText: string;
}

const ENGLISH_WORDS = new Set('DIM MID LID MIX MILL MILD DILL CIVIL VIVID LIVID MIMIC'.split(' '));
const ORDINAL_PREFIX =
  /(?:part|chapter|phase|stage|type|class|grade|tier|act|book|vol(?:ume)?|war|century|king|queen|pope|henry|louis|charles|edward|george|richard|elizabeth|apollo|mark|mk|gen(?:eration)?|series|version|level|factor|trimester|第)\s*$/i;
const ORDINAL_SUFFIX = /^\s*(?:世|代|期|型|级|章|部|卷|类|度)/;
const ROMAN_TOKEN_RE = /(?<![A-Za-z])([IVXLCDM]{2,5})(?![A-Za-z0-9])/g;
const round = (n: number, d = 3) => Number(n.toFixed(d));
// Single formatting point so @tts-bench empirical findings apply uniformly
const formatRomanAcronym = (token: string) => token.split('').join(' ');

/** Domain-agnostic, engine-aware TTS input normalization (never mutates displayed script). */
export function normalizeTextForTts(
  rawText: string,
  opts: {
    engine: TtsEngine;
    stabilizeRetry?: boolean;
    retryAttempt?: number;
    previousAnomalies?: SanityAnomalyKind[];
  }
): string {
  let text = [...rawText]
    .map((ch) => (ch === '\n' || ch === '\t' || ch.charCodeAt(0) >= 32 ? ch : ' '))
    .join('')
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`/g, '$1$2$3')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return '';
  if (opts.engine === 'mimo') {
    text = text.replace(ROMAN_TOKEN_RE, (m, tok: string, off: number) => {
      if (ENGLISH_WORDS.has(tok) || /^I{2,3}$/.test(tok)) return m;
      const before = text.slice(Math.max(0, off - 32), off);
      const after = text.slice(off + m.length, off + m.length + 8);
      if (ORDINAL_PREFIX.test(before) || ORDINAL_SUFFIX.test(after)) return m;
      const lead = off > 0 && /\d/.test(text[off - 1]) ? ' ' : '';
      return `${lead}${formatRomanAcronym(tok)}`;
    });
  }
  if (opts.stabilizeRetry) {
    text = text
      .replace(/(?:[？！?!]){2,}/g, (s) => (s.includes('？') || s.includes('?') ? '？' : '！'))
      .replace(/…{2,}|\.{3,}|[—-]{2,}\s*$/g, '。')
      .trim();
    // Autoregressive TTS occasionally answers short trailing questions instead of stopping
    const hadRunaway = opts.previousAnomalies?.some(
      (a) => a === 'runaway' || a === 'abnormal_silence'
    );
    if (hadRunaway && (opts.retryAttempt ?? 1) >= 2 && text.length <= 60)
      text = text.replace(/[？?]$/, '。');
  }
  return text;
}

export function buildRetryPromptDirective(attempt: number, prev: SanityAnomalyKind[]) {
  if (attempt <= 0) return undefined;
  return prev.includes('truncated')
    ? '请完整逐字朗读下方全部台词，不要跳过或提前截断任何句子，读完最后一个字后自然停顿收尾。'
    : '请严格逐字朗读下方台词，吐字清晰自然，读完最后一个字后立刻结束，切勿自行回答问题、补充或延续任何内容。';
}

/** Estimates expected spoken duration (seconds) across CJK, Latin words/acronyms, numbers, and punctuation. */
export function estimateSpokenDurationSec(text: string, charsPerMin: number): number {
  const clean = text.trim();
  if (!clean) return 0;
  let units = (clean.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  for (const w of clean.match(/[A-Za-z]+/g) ?? []) {
    units +=
      w.length === 1
        ? 1.15
        : w.length <= 5 && w === w.toUpperCase()
          ? w.length * 1.1
          : Math.max(1.4, Math.min(w.length * 0.48, 4.5));
  }
  for (const n of clean.match(/\d+(?:\.\d+)?/g) ?? [])
    units += Math.min(6, n.replace('.', '').length * 1.05);
  const pause = Math.min(
    units * 0.08 + 1.2,
    (clean.match(/[。！？!?；;\n]/g) ?? []).length * 0.24 +
      (clean.match(/[，、,:：]/g) ?? []).length * 0.11
  );
  return round(Math.max(0.4, units / Math.max(2.0, charsPerMin / 60) + pause));
}

/** Zero-subprocess RIFF/WAVE PCM inspector returning real duration plus 16-bit PCM silence metrics. */
export function inspectPcmWavBuffer(buf: Buffer): AcousticClipMetrics | null {
  if (
    buf.byteLength < 44 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WAVE'
  )
    return null;
  const h = { fmt: 0, ch: 0, rate: 0, byteRate: 0, bits: 0, dataStart: -1, dataSize: 0 };
  for (let off = 12; off + 8 <= buf.byteLength;) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= buf.byteLength) {
      h.fmt = buf.readUInt16LE(body);
      h.ch = buf.readUInt16LE(body + 2);
      h.rate = buf.readUInt32LE(body + 4);
      h.byteRate = buf.readUInt32LE(body + 8);
      h.bits = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      h.dataStart = body;
      h.dataSize = size;
      break;
    }
    const next = body + size + (size & 1);
    if (next <= off) break;
    off = next;
  }
  const effRate = h.byteRate || h.rate * Math.max(1, h.ch) * (h.bits / 8);
  if ((h.fmt !== 1 && h.fmt !== 3) || h.dataStart < 0 || effRate <= 0 || h.rate <= 0) return null;
  const avail = Math.max(0, buf.byteLength - h.dataStart);
  const effData =
    h.dataSize === 0xffffffff || h.dataSize === 0 ? avail : Math.min(h.dataSize, avail);
  const res: AcousticClipMetrics = {
    durationSec: round(effData / effRate),
    byteLength: buf.byteLength,
    format: 'pcm-wav',
  };
  if (h.fmt !== 1 || h.bits !== 16 || effData < 2 || h.ch < 1) return res;

  const total = Math.floor(effData / 2);
  const stride = effData > 8_000_000 ? 4 : effData > 2_000_000 ? 2 : 1;
  const frameSize = Math.max(1, Math.round(h.rate * h.ch * 0.05));
  const ampThresh = 10 ** (-38 / 20);
  const st = { sumSq: 0, n: 0, silent: 0, frames: 0, seen: false, run: 0, maxInt: 0, trail: 0 };
  for (let s = 0; s < total; s += frameSize) {
    let fSq = 0;
    let fN = 0;
    for (let i = s, end = Math.min(total, s + frameSize); i < end; i += stride) {
      const v = buf.readInt16LE(h.dataStart + i * 2) / 32768;
      fSq += v * v;
      fN++;
    }
    st.sumSq += fSq;
    st.n += fN;
    st.frames++;
    if ((fN > 0 ? Math.sqrt(fSq / fN) : 0) < ampThresh) {
      st.silent++;
      st.trail++;
      if (st.seen) st.run++;
    } else {
      if (st.seen && st.run > st.maxInt) st.maxInt = st.run;
      st.seen = true;
      st.run = 0;
      st.trail = 0;
    }
  }
  res.rmsDb = round(20 * Math.log10(Math.max(st.n > 0 ? Math.sqrt(st.sumSq / st.n) : 0, 1e-6)), 2);
  res.silenceRatio = round(st.silent / Math.max(1, st.frames));
  res.maxInternalSilenceSec = round(st.maxInt * 0.05, 2);
  res.trailingSilenceSec = round(st.trail * 0.05, 2);
  return res;
}

export async function inspectAudioClip(
  audioBytes: Buffer,
  mimeType: string,
  options?: { filePath?: string; fallbackProbe?: (filePath: string) => Promise<number> }
): Promise<AcousticClipMetrics> {
  const bytes = audioBytes.byteLength;
  if (bytes < 16) return { durationSec: 0, byteLength: bytes, format: 'other' };
  const wav = inspectPcmWavBuffer(audioBytes);
  if (wav) return wav;
  const ext = /mp3|mpeg/.test(mimeType) ? '.mp3' : '.wav';
  const target =
    options?.filePath ??
    path.join(os.tmpdir(), `cc-tts-${crypto.randomBytes(6).toString('hex')}${ext}`);
  try {
    if (!options?.filePath) await fs.writeFile(target, audioBytes);
    const dur = await (options?.fallbackProbe ?? probeAudioDuration)(target).catch(() => 0);
    return { durationSec: round(dur), byteLength: bytes, format: 'other' };
  } finally {
    if (!options?.filePath) await fs.rm(target, { force: true }).catch(() => undefined);
  }
}

export function evaluateClipSanity(
  text: string,
  m: AcousticClipMetrics,
  charsPerMin: number,
  isBatch = false
): ClipSanityReport {
  const expectedSec = estimateSpokenDurationSec(text, charsPerMin);
  const actualSec = Math.max(0, m.durationSec);
  const ratio = expectedSec > 0 ? round(actualSec / expectedSec) : 0;
  const anomalies: SanityAnomalyKind[] = [];
  const reasons: string[] = [];
  const add = (k: SanityAnomalyKind, msg: string) => (anomalies.push(k), reasons.push(msg));
  const intSil = m.maxInternalSilenceSec ?? 0;
  const trailSil = m.trailingSilenceSec ?? 0;
  const silRatio = m.silenceRatio ?? 0;

  if (m.byteLength < 64 || actualSec <= 0.15) {
    add('empty_audio', `音频为空或过短（${actualSec.toFixed(2)}s/${m.byteLength}B）`);
  } else {
    if (m.rmsDb !== undefined && (m.rmsDb < -52 || (silRatio >= 0.94 && actualSec >= 0.8)))
      add('dead_silence', `接近全静音（RMS ${m.rmsDb} dBFS）`);
    const minSec = expectedSec >= 2.0 ? Math.max(0.4, expectedSec * 0.38) : 0.35;
    if (actualSec < minSec && (expectedSec < 2.0 || expectedSec - actualSec >= 1.4))
      add('truncated', `严重截断（${actualSec.toFixed(2)}s vs ${expectedSec.toFixed(1)}s）`);
    const maxSec =
      expectedSec <= 4.0
        ? Math.max(expectedSec * 2.2, expectedSec + 3)
        : Math.max(expectedSec * 1.85, expectedSec + 6);
    if (actualSec > maxSec)
      add('runaway', `异常拉长（${actualSec.toFixed(2)}s vs ${expectedSec.toFixed(1)}s）`);
    const badSil =
      intSil >= (isBatch ? 4.5 : 2.8) ||
      (actualSec >= 3 && (trailSil >= (isBatch ? 3.5 : 2.4) || silRatio >= 0.72));
    if (badSil) add('abnormal_silence', `异常静音（内部 ${intSil}s，尾部 ${trailSil}s）`);
  }

  let score = Number.POSITIVE_INFINITY;
  if (!anomalies.includes('empty_audio')) {
    const base = Math.abs(Math.log(Math.max(0.05, actualSec) / Math.max(0.2, expectedSec))) * 10;
    const pen =
      (anomalies.includes('dead_silence') ? 1000 : 0) +
      (anomalies.includes('truncated') || anomalies.includes('runaway') ? 50 : 0) +
      (anomalies.includes('abnormal_silence')
        ? 20 + (Math.max(0, intSil - 2) + Math.max(0, trailSil - 1.5)) * 10
        : 0);
    score = round(base + pen);
  }
  const reason = reasons.length ? reasons.join('；') : undefined;
  return { ok: anomalies.length === 0, expectedSec, actualSec, ratio, anomalies, score, reason };
}

const CLIENT_ERR_CODES = new Set([400, 401, 403, 404, 409, 422]);
const CLIENT_ERR_RE =
  /\bHTTP\s+4(?:00|01|03|04|09|22)\b|Param Incorrect|未配置\s*MIMO_API_KEY|尚未配置\s*Gemini|需要\s*Gemini\s*付费|仅用免费\s*Key|无法连接本地.*服务|本地.*超时/i;
function isDeterministicClientError(err: unknown): boolean {
  const e = err as { status?: number; code?: number | string } | null;
  if (CLIENT_ERR_CODES.has(Number(e?.status ?? e?.code))) return true;
  return CLIENT_ERR_RE.test(err instanceof Error ? err.message : String(err ?? ''));
}

/** Orchestrates normalization, acoustic sanity gating, stabilized auto-retry, and optional fallback. */
export async function synthesizeClipWithHarness(options: {
  rawText: string;
  engine: TtsEngine;
  charsPerMin: number;
  isBatch?: boolean;
  maxRetries?: number;
  synthesize: SynthFn;
  fallback?: { engine: TtsEngine; synthesize: SynthFn };
  inspectClip?: (audioBytes: Buffer, mimeType: string) => Promise<AcousticClipMetrics>;
  onRetry?: (info: {
    attempt: number;
    maxRetries: number;
    sanity: ClipSanityReport;
  }) => void | Promise<void>;
  onDiagnostic?: (message: string, sanity: ClipSanityReport) => void;
}): Promise<HarnessClipResult> {
  const { rawText, engine, charsPerMin, isBatch, fallback, onRetry, onDiagnostic } = options;
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const inspect = options.inspectClip ?? ((buf, mime) => inspectAudioClip(buf, mime));
  let best: HarnessClipResult | null = null;
  let lastError: unknown;
  let prev: SanityAnomalyKind[] = [];

  const runEval = async (fn: SynthFn, eng: TtsEngine, attempt: number, fbEng?: TtsEngine) => {
    const text = normalizeTextForTts(rawText, {
      engine: eng,
      stabilizeRetry: attempt > 0,
      retryAttempt: fbEng ? 1 : attempt,
      previousAnomalies: prev,
    });
    const promptDirective = fbEng ? undefined : buildRetryPromptDirective(attempt, prev);
    const out = await fn({ text, attempt, previousAnomalies: prev, promptDirective });
    const m = await inspect(out.audioBytes, out.mimeType);
    const sanity = evaluateClipSanity(rawText, m, charsPerMin, isBatch);
    return {
      ...out,
      durationSec: m.durationSec,
      attempts: attempt + 1,
      retried: attempt > 0,
      usedFallback: Boolean(fbEng),
      fallbackEngine: fbEng,
      sanity,
      normalizedText: text,
    };
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const cand = await runEval(options.synthesize, engine, attempt);
      if (!best || cand.sanity.score < best.sanity.score) best = cand;
      if (cand.sanity.ok) return cand;
      prev = cand.sanity.anomalies;
      if (attempt < maxRetries)
        await onRetry?.({ attempt: attempt + 1, maxRetries, sanity: cand.sanity });
    } catch (err) {
      if (isDeterministicClientError(err)) throw err;
      lastError = err;
      prev = ['empty_audio'];
      if (attempt < maxRetries) {
        const empty: AcousticClipMetrics = { durationSec: 0, byteLength: 0, format: 'other' };
        const sanity = evaluateClipSanity(rawText, empty, charsPerMin, isBatch);
        sanity.reason = err instanceof Error ? err.message : 'TTS 合成异常';
        await onRetry?.({ attempt: attempt + 1, maxRetries, sanity });
      }
    }
  }

  const s = best?.sanity;
  const severe =
    !s ||
    s.anomalies.some((a) => a === 'empty_audio' || a === 'dead_silence' || a === 'truncated') ||
    s.ratio >= 2.5 ||
    (s.anomalies.includes('runaway') && s.actualSec - s.expectedSec >= 5);
  if (fallback && severe) {
    try {
      const fb = await runEval(
        fallback.synthesize,
        fallback.engine,
        maxRetries + 1,
        fallback.engine
      );
      if (
        !fb.sanity.anomalies.includes('empty_audio') &&
        (!best || fb.sanity.ok || fb.sanity.score < best.sanity.score)
      ) {
        onDiagnostic?.(`主引擎持续异常，已回退至 ${fallback.engine} TTS 兜底`, fb.sanity);
        return fb;
      }
    } catch {
      // Keep best primary candidate if fallback fails
    }
  }

  if (best && !best.sanity.anomalies.includes('empty_audio')) {
    onDiagnostic?.(
      `已重试 ${maxRetries} 次，选用最佳候选（${best.sanity.reason ?? '轻微偏差'}）`,
      best.sanity
    );
    return best;
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error(`语音合成声学校验持续失败：${best?.sanity.reason ?? '未返回有效音频数据'}`);
}
