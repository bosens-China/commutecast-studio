interface ParsedWav {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
}

/**
 * Parses a standard RIFF/WAVE buffer (scanning chunks cleanly rather than assuming fixed 44-byte offset).
 */
export function parseWavBuffer(bytes: Uint8Array): ParsedWav {
  if (bytes.byteLength < 44) {
    throw new Error('WAV 数据长度不足，无法解析');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('音频数据不是有效的 RIFF/WAVE 格式');
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let pcmData: Uint8Array | null = null;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && dataStart + 16 <= bytes.byteLength) {
      numChannels = view.getUint16(dataStart + 2, true);
      sampleRate = view.getUint32(dataStart + 4, true);
      bitsPerSample = view.getUint16(dataStart + 14, true);
    } else if (chunkId === 'data') {
      const end = Math.min(bytes.byteLength, dataStart + chunkSize);
      pcmData = bytes.slice(dataStart, end);
      break;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  if (!pcmData) {
    throw new Error('WAV 文件中未找到音频 data 块');
  }

  return { sampleRate, numChannels, bitsPerSample, pcmData };
}

/**
 * Creates a valid RIFF/WAVE binary buffer from raw little-endian PCM bytes.
 */
export function createWavFromPcm(
  pcmData: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Uint8Array {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const headerSize = 44;
  const out = new Uint8Array(headerSize + pcmData.byteLength);
  const view = new DataView(out.buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      out[off + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmData.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmData.byteLength, true);
  out.set(pcmData, headerSize);

  return out;
}

/**
 * Seamlessly stitches multiple WAV buffers into one continuous WAV buffer,
 * inserting a subtle natural breath pause (default 280ms silence) between chunks.
 */
export function mergeWavBuffers(
  wavBuffers: Uint8Array[],
  gapMs = 280
): { wavBytes: Uint8Array; durationSec: number; sampleRate: number } {
  if (wavBuffers.length === 0) {
    throw new Error('没有可拼接的音频片段');
  }

  const parsed = wavBuffers.map(parseWavBuffer);
  const { sampleRate, numChannels, bitsPerSample } = parsed[0];
  const bytesPerSample = (numChannels * bitsPerSample) / 8;
  const gapFrames = Math.max(0, Math.round((sampleRate * gapMs) / 1000));
  const gapByteLength = gapFrames * bytesPerSample;

  let totalPcmBytes = 0;
  for (let i = 0; i < parsed.length; i++) {
    totalPcmBytes += parsed[i].pcmData.byteLength;
    if (i < parsed.length - 1) {
      totalPcmBytes += gapByteLength;
    }
  }

  const mergedPcm = new Uint8Array(totalPcmBytes);
  let cursor = 0;
  for (let i = 0; i < parsed.length; i++) {
    mergedPcm.set(parsed[i].pcmData, cursor);
    cursor += parsed[i].pcmData.byteLength;
    if (i < parsed.length - 1) {
      cursor += gapByteLength;
    }
  }

  const wavBytes = createWavFromPcm(mergedPcm, sampleRate, numChannels, bitsPerSample);
  const durationSec = totalPcmBytes / (sampleRate * bytesPerSample);
  return { wavBytes, durationSec, sampleRate };
}

const DEFAULT_SPEECH_CHARS_PER_MIN = 310;

export function estimateReadingMinutes(charCount: number): number {
  if (charCount <= 0) return 0;
  return Math.max(1, Math.round(charCount / DEFAULT_SPEECH_CHARS_PER_MIN));
}

/**
 * Bilingual speech duration estimator:
 * - CJK characters at ~310 chars/min (matches DEFAULT_SPEECH_PACING)
 * - Latin/alphanumeric words at ~150 words/min
 */
export function estimateSpeechMinutes(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjkChars = (trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) ?? []).length;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ');
  const latinWords = (nonCjk.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).length;
  const totalMinutes = cjkChars / DEFAULT_SPEECH_CHARS_PER_MIN + latinWords / 150;
  if (totalMinutes <= 0) return estimateReadingMinutes(trimmed.length);
  return Math.max(1, Math.round(totalMinutes));
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
