import type { ScriptSegment, SpeakerVoiceConfig, TtsChunkPlan } from '../types';
import { DEFAULT_VOICE_SPEAKER } from './skillProtocol';

export {
  createWavFromPcm,
  estimateReadingMinutes,
  estimateSpeechMinutes,
  formatFileSize,
  mergeWavBuffers,
  parseWavBuffer,
} from './audioWav';
export {
  extractShortDescriptionFromHtml,
  extractYouTubeVideoId,
  formatTimestamp,
  formatTranscriptLines,
  isValidYouTubeUrl,
  parseYouTubeCaptionXml,
} from './youtube';
export {
  DEFAULT_VOICE_SPEAKER,
  PODCAST_MODE_LABELS,
  buildSkillPromptPackage,
  parseChapterPodcastScript,
  splitTranscriptIntoWindows,
} from './skillProtocol';

import { parseChapterPodcastScript } from './scriptParser';

/**
 * Parses raw pasted AI text or plain text into flat ScriptSegments.
 * Delegates to the canonical chapter parser so legacy and v1 Markdown inputs share one code path.
 */
export function parsePodcastScript(rawText: string): ScriptSegment[] {
  const doc = parseChapterPodcastScript(rawText);
  return doc.chapters.flatMap((ch) => ch.segments);
}

/**
 * Formats structured ScriptSegments back into the canonical text representation:
 *   〔角色名〕 台词内容
 */
export function formatScriptAsTaggedText(segments: ScriptSegment[]): string {
  return segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => {
      const spk = s.speaker.trim();
      const text = s.text.trim();
      if (!spk || spk === DEFAULT_VOICE_SPEAKER) {
        return text;
      }
      return `〔${spk}〕 ${text}`;
    })
    .join('\n');
}

export function extractUniqueSpeakers(segments: ScriptSegment[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const seg of segments) {
    const name = seg.speaker.trim() || DEFAULT_VOICE_SPEAKER;
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  return ordered;
}

export function syncSpeakerVoiceConfigs(
  speakers: string[],
  existing: SpeakerVoiceConfig[]
): SpeakerVoiceConfig[] {
  const existingMap = new Map(existing.map((c) => [c.speaker, c]));
  const voiceRotation: SpeakerVoiceConfig['cloudVoice'][] = [
    'Kore',
    'Puck',
    'Charon',
    'Fenrir',
    'Zephyr',
  ];

  return speakers.map((speaker, idx) => {
    const found = existingMap.get(speaker);
    if (found) return found;
    if (speaker === DEFAULT_VOICE_SPEAKER) {
      return {
        speaker,
        cloudVoice: 'Kore',
        style: '清晰自然、适合脱屏收听的默认主播音色',
        localVoice: 'default',
      };
    }
    return {
      speaker,
      cloudVoice: voiceRotation[idx % voiceRotation.length],
      style: idx === 0 ? '沉稳清晰、节奏感强的播客主讲' : '轻松好奇、自然互动的对话搭档',
      localVoice: idx === 0 ? 'zh-host-warm' : `zh-guest-${idx}`,
    };
  });
}

/**
 * Splits a long podcast script into safe TTS batches (default max ~1500 chars for cloud TTS)
 * while keeping multi-speaker dialogue intact and splitting overly long individual turns at punctuation.
 */
export function chunkScriptForTts(
  segments: ScriptSegment[],
  maxCharsPerChunk = 1500
): TtsChunkPlan[] {
  const normalizedSegments: ScriptSegment[] = [];

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    if (text.length <= maxCharsPerChunk) {
      normalizedSegments.push({ ...seg, text });
    } else {
      const sentences = text.match(/[^。！？.!?\n]+[。！？.!?\n]*/g) ?? [text];
      let current = '';
      let subIdx = 1;
      for (const sentence of sentences) {
        if ((current + sentence).length > maxCharsPerChunk && current.length > 0) {
          normalizedSegments.push({
            ...seg,
            id: `${seg.id}-p${subIdx++}`,
            text: current.trim(),
          });
          current = sentence;
        } else {
          current += sentence;
        }
      }
      if (current.trim()) {
        normalizedSegments.push({
          ...seg,
          id: `${seg.id}-p${subIdx++}`,
          text: current.trim(),
        });
      }
    }
  }

  const plans: TtsChunkPlan[] = [];
  let currentBatch: ScriptSegment[] = [];
  let currentChars = 0;

  for (const seg of normalizedSegments) {
    const segLen = seg.text.length;
    if (currentBatch.length > 0 && currentChars + segLen > maxCharsPerChunk) {
      plans.push({
        chunkIndex: plans.length,
        segments: currentBatch,
        charCount: currentChars,
        speakers: extractUniqueSpeakers(currentBatch),
      });
      currentBatch = [];
      currentChars = 0;
    }
    currentBatch.push(seg);
    currentChars += segLen;
  }

  if (currentBatch.length > 0) {
    plans.push({
      chunkIndex: plans.length,
      segments: currentBatch,
      charCount: currentChars,
      speakers: extractUniqueSpeakers(currentBatch),
    });
  }

  return plans;
}
