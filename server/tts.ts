import fs from 'node:fs/promises';
import { loadConfig } from './config.ts';
import {
  buildLocalServiceTimeoutError,
  buildLocalServiceUnavailableError,
  isNetworkConnectionError,
  isTimeoutError,
} from './doctor.ts';
import { executeWithGeminiPool } from './geminiPool.ts';
import { resolveSpeechPacingProfile } from './longVideo/durationBudget.ts';
import { GEMINI_PRESET_VOICES } from './mimoTts.ts';
import { inspectPcmWavBuffer, normalizeTextForTts } from './ttsHarness.ts';
import type { ScriptSegment, SpeakerVoiceInput, SpeechPacingPreset } from './types.ts';
import { sanitizeLocalServiceUrl } from './urlSecurity.ts';
import { estimateTextTokens, recordUsage } from './usage.ts';
import { buildLocalTtsSpeechPayload } from './voiceCapabilities.ts';
import { assertSpeakerVoiceBindings } from './voiceCastingGuard.ts';

function isAllowedCloudVoice(voice: string): boolean {
  return GEMINI_PRESET_VOICES.some((v) => v.id === voice);
}

export function batchSegmentsForGemini(
  segments: ScriptSegment[],
  maxChars = 1650
): ScriptSegment[][] {
  const batches: ScriptSegment[][] = [];
  let current: ScriptSegment[] = [];
  let chars = 0;

  for (const seg of segments) {
    const len = seg.text.length;
    if (current.length > 0 && chars + len > maxChars) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(seg);
    chars += len;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export async function synthesizeSegmentViaLocalProxy(params: {
  baseUrl: string;
  model: string;
  text: string;
  voice: string;
  style?: string;
  speed?: number;
  referenceAudioBase64?: string;
  referenceMimeType?: string;
  referenceText?: string;
}): Promise<{ audioBytes: Buffer; ext: string }> {
  const cleanBase = sanitizeLocalServiceUrl(params.baseUrl);
  const payload = buildLocalTtsSpeechPayload({
    model: params.model,
    input: params.text,
    voice: params.voice,
    style: params.style,
    speed: params.speed,
    responseFormat: 'wav',
    referenceAudioBase64: params.referenceAudioBase64,
    referenceMimeType: params.referenceMimeType,
    referenceText: params.referenceText,
  });

  let res: Response;
  try {
    res = await fetch(`${cleanBase}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(600_000),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      throw buildLocalServiceTimeoutError('tts', cleanBase);
    }
    if (isNetworkConnectionError(err)) {
      throw buildLocalServiceUnavailableError('tts', cleanBase);
    }
    throw err;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `本地 TTS 返回 HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`
    );
  }

  const ct = (res.headers.get('content-type') || 'audio/wav').toLowerCase();
  const ext = ct.includes('mpeg') || ct.includes('mp3') ? '.mp3' : '.wav';
  const ab = await res.arrayBuffer();
  return { audioBytes: Buffer.from(ab), ext };
}

export async function transcribeAudioFileWithGemini(params: {
  filePath: string;
  mimeType: string;
  jobId?: string;
  chunkLabel?: string;
}): Promise<string> {
  const audioBytes = await fs.readFile(params.filePath);
  const audioBase64 = audioBytes.toString('base64');
  // Rough 64kbps MP3 duration estimate for usage ledger
  const approxAudioSec = Math.max(1, Math.round(audioBytes.byteLength / 8000));

  const poolRes = await executeWithGeminiPool(
    {
      model: 'gemini-3.5-transcribe',
      operation: 'asr',
      jobId: params.jobId,
      label: params.chunkLabel || '云端 Gemini ASR 转写',
    },
    ({ audioAi }) =>
      audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: params.mimeType,
          },
          {
            type: 'text',
            text: '请完整、准确地将这段音频转写为文字，并加上合理的标点与自然分段。如果音频中存在多位说话人（如访谈、圆桌、多人播客），请务必在每段发言前标注「说话人1:」「说话人2:」以区分不同发言人；若为单人讲述则直接输出自然分段文字。不要添加任何额外总结或开场白。',
          },
        ],
        store: false,
      })
  );

  const text = poolRes.data.output_text?.trim();
  if (!text) {
    throw new Error('云端语音识别未返回有效文字。');
  }

  void recordUsage({
    provider: 'gemini',
    keyTier: poolRes.keyTier,
    operation: 'asr',
    model: 'gemini-3.5-transcribe',
    inputTokens: Math.round(approxAudioSec * 32),
    outputTokens: estimateTextTokens(text),
    audioDurationSec: approxAudioSec,
    failoverFromFree: poolRes.failoverFromFree,
    status: 'ok',
    jobId: params.jobId,
  }).catch(() => undefined);

  return text;
}

export async function synthesizeCloudTts(params: {
  segments: Array<{ speaker: string; style?: string; text: string }>;
  speakerVoices?: SpeakerVoiceInput[];
  speechPacing?: SpeechPacingPreset;
  allowDuplicateVoices?: boolean;
  promptDirective?: string;
  jobId?: string;
}): Promise<{ audioBase64: string; mimeType: string; engineLabel: string }> {
  const cleanSegments = params.segments
    .map((s) => ({
      speaker: (s.speaker || '主播').trim(),
      style: (s.style || '自然流畅的播客主播').trim(),
      text: normalizeTextForTts(s.text || '', { engine: 'gemini' }),
    }))
    .filter((s) => s.text.length > 0);

  if (cleanSegments.length === 0) {
    throw new Error('当前分段文本为空，无法合成语音。');
  }

  const pacingProfile = resolveSpeechPacingProfile(
    params.speechPacing ?? (await loadConfig()).speechPacing
  );

  const voiceMap = new Map<string, { voice: string; style: string }>();
  for (const cfg of params.speakerVoices ?? []) {
    const safeVoice = isAllowedCloudVoice(cfg.cloudVoice) ? cfg.cloudVoice : 'Kore';
    voiceMap.set(cfg.speaker, {
      voice: safeVoice,
      style: cfg.style || '自然清晰的播客讲述',
    });
  }

  const uniqueSpeakers: string[] = [];
  for (const seg of cleanSegments) {
    if (!uniqueSpeakers.includes(seg.speaker)) {
      uniqueSpeakers.push(seg.speaker);
    }
  }
  const fallbackVoices = GEMINI_PRESET_VOICES.map((v) => v.id);
  const combinedInputText = cleanSegments.map((s) => s.text).join('\n');

  if (uniqueSpeakers.length > 1) {
    assertSpeakerVoiceBindings({
      speakers: uniqueSpeakers,
      speakerBindings: (params.speakerVoices ?? []).map((sv) => ({
        speaker: sv.speaker,
        source: 'gemini-preset',
        voiceId: isAllowedCloudVoice(sv.cloudVoice) ? sv.cloudVoice : 'Kore',
        style: sv.style,
      })),
      ttsEngine: 'gemini',
      customVoices: [],
      allowDuplicateVoices: params.allowDuplicateVoices,
    });
  }

  if (uniqueSpeakers.length === 1) {
    const spk = uniqueSpeakers[0];
    const cfg = voiceMap.get(spk) ?? { voice: 'Kore', style: cleanSegments[0].style };

    const poolRes = await executeWithGeminiPool(
      {
        model: 'gemini-3.8-flash-lite-tts',
        operation: 'tts',
        jobId: params.jobId,
        label: 'Gemini Flash Lite TTS',
      },
      ({ audioAi }) =>
        audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: combinedInputText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: [
                    pacingProfile.geminiSpeedHint,
                    cfg.style || '中文播客主播',
                    params.promptDirective?.trim(),
                  ]
                    .filter(Boolean)
                    .join('，'),
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice: cfg.voice }],
          },
          store: false,
        })
    );

    const audio = poolRes.data.output_audio;
    if (!audio?.data) {
      throw new Error('云端语音合成未返回音频数据。');
    }

    const wavDur = inspectPcmWavBuffer(Buffer.from(audio.data, 'base64'))?.durationSec;
    const approxAudioSec =
      wavDur && wavDur > 0
        ? Math.max(1, Math.round(wavDur))
        : Math.max(1, Math.round((combinedInputText.length / pacingProfile.charsPerMin) * 60));
    const apiUsage = (
      poolRes.data as { usage?: { total_input_tokens?: number; total_output_tokens?: number } }
    ).usage;
    void recordUsage({
      provider: 'gemini',
      keyTier: poolRes.keyTier,
      operation: 'tts',
      model: 'gemini-3.8-flash-lite-tts',
      inputTokens:
        apiUsage?.total_input_tokens && apiUsage.total_input_tokens > 0
          ? apiUsage.total_input_tokens
          : estimateTextTokens(combinedInputText),
      outputTokens:
        apiUsage?.total_output_tokens && apiUsage.total_output_tokens > 0
          ? apiUsage.total_output_tokens
          : Math.round(approxAudioSec * 25),
      audioDurationSec: approxAudioSec,
      failoverFromFree: poolRes.failoverFromFree,
      status: 'ok',
      jobId: params.jobId,
    }).catch(() => undefined);

    return {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      engineLabel: 'Gemini 3.8 Flash Lite TTS',
    };
  }

  const activeSpeakers = uniqueSpeakers.slice(0, 2);
  const speakerConfigs = activeSpeakers.map((spk, idx) => {
    const cfg = voiceMap.get(spk);
    return {
      speaker: spk,
      voice: cfg?.voice ?? fallbackVoices[idx % fallbackVoices.length],
    };
  });

  const inputBlocks = cleanSegments.map((seg) => {
    const mappedSpeaker = activeSpeakers.includes(seg.speaker) ? seg.speaker : activeSpeakers[1];
    const cfg = voiceMap.get(seg.speaker);
    const toneStyle = seg.style || cfg?.style || '自然生动的播客对谈语气';
    return {
      type: 'text' as const,
      // Do not prefix "${mappedSpeaker}: " — annotations[].speaker handles speaker routing; prefix gets spoken aloud
      text: seg.text,
      annotations: [
        {
          type: 'speech_metadata' as const,
          speaker: mappedSpeaker,
          style: [pacingProfile.geminiSpeedHint, toneStyle, params.promptDirective?.trim()]
            .filter(Boolean)
            .join('，'),
        },
      ],
    };
  });

  const poolRes = await executeWithGeminiPool(
    {
      model: 'gemini-3.8-flash-tts',
      operation: 'tts',
      jobId: params.jobId,
      label: 'Gemini Flash TTS（多人播客）',
    },
    ({ audioAi }) =>
      audioAi.interactions.create({
        model: 'gemini-3.8-flash-tts',
        input: inputBlocks,
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: { speakers: speakerConfigs },
        },
        store: false,
      })
  );

  const audio = poolRes.data.output_audio;
  if (!audio?.data) {
    throw new Error('云端多人播客合成未返回音频数据。');
  }

  const wavDur = inspectPcmWavBuffer(Buffer.from(audio.data, 'base64'))?.durationSec;
  const approxAudioSec =
    wavDur && wavDur > 0
      ? Math.max(1, Math.round(wavDur))
      : Math.max(1, Math.round((combinedInputText.length / pacingProfile.charsPerMin) * 60));
  const apiUsage = (
    poolRes.data as { usage?: { total_input_tokens?: number; total_output_tokens?: number } }
  ).usage;
  void recordUsage({
    provider: 'gemini',
    keyTier: poolRes.keyTier,
    operation: 'tts',
    model: 'gemini-3.8-flash-tts',
    inputTokens:
      apiUsage?.total_input_tokens && apiUsage.total_input_tokens > 0
        ? apiUsage.total_input_tokens
        : estimateTextTokens(combinedInputText),
    outputTokens:
      apiUsage?.total_output_tokens && apiUsage.total_output_tokens > 0
        ? apiUsage.total_output_tokens
        : Math.round(approxAudioSec * 25),
    audioDurationSec: approxAudioSec,
    failoverFromFree: poolRes.failoverFromFree,
    status: 'ok',
    jobId: params.jobId,
  }).catch(() => undefined);

  return {
    audioBase64: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
    engineLabel: 'Gemini 3.8 Flash TTS（多人播客）',
  };
}
