import type {
  PodcastEpisode,
  PronunciationHint,
  ScriptSegment,
  SpeakerBinding,
  SpeakerVoiceConfig,
  TtsEngine,
  VideoMeta,
  VoiceProfile,
} from '../../types';
import {
  formatCastingErrorMessage,
  VoiceCastingBlockedClientError,
  type VoiceCastingBlockedPayload,
} from '../voices/voiceCastingPreflight';

export async function requestDesignCustomVoice(cfg: SpeakerVoiceConfig): Promise<VoiceProfile> {
  const prompt = cfg.voiceDesignPrompt?.trim() || cfg.style?.trim();
  if (!prompt) {
    throw new Error(`角色「${cfg.speaker}」缺少音色描述，请前往音色库手动上传或录制。`);
  }
  const res = await fetch('/api/voices/design-single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cfg.speaker,
      voiceDesignPrompt: prompt,
      persona: cfg.style || prompt,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    voice?: VoiceProfile;
    error?: string;
    hint?: string;
  };
  if (!res.ok || !data.voice) {
    throw new Error(
      data.hint ? `${data.error || '生成失败'}：${data.hint}` : data.error || '生成声线失败'
    );
  }
  return data.voice;
}

export async function requestEpisodeSynthesis(params: {
  title: string;
  videoMeta: VideoMeta | null;
  outline: string[];
  segments: ScriptSegment[];
  speakerBindings: SpeakerBinding[];
  ttsEngine: TtsEngine;
  pronunciationHints?: PronunciationHint[];
  allowSingleDefaultFallback: boolean;
  allowDuplicateVoices?: boolean;
}): Promise<PodcastEpisode> {
  const res = await fetch('/api/episodes/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.title.trim() || params.videoMeta?.title || '耳畔播客单集',
      originalTitle: params.videoMeta?.originalTitle,
      coverPath: params.videoMeta?.coverPath,
      coverUrl: params.videoMeta?.coverUrl,
      sourceUrl: params.videoMeta?.url || '',
      sourceAuthor: params.videoMeta?.author || '自定义脚本',
      outline: params.outline,
      segments: params.segments,
      speakerBindings: params.speakerBindings,
      ttsEngine: params.ttsEngine,
      ...(params.pronunciationHints?.length
        ? { pronunciationHints: params.pronunciationHints }
        : {}),
      allowSingleDefaultFallback: params.allowSingleDefaultFallback,
      allowDuplicateVoices: params.allowDuplicateVoices,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as VoiceCastingBlockedPayload & {
    episode?: PodcastEpisode;
  };
  if (res.status === 409 && data.code === 'VOICE_CASTING_BLOCKED') {
    throw new VoiceCastingBlockedClientError(
      formatCastingErrorMessage(data, '多角色音色存在冲突，请先分配不同音色或勾选确认后继续。'),
      data.castingCheck
    );
  }
  if (!res.ok || !data.episode) {
    throw new Error(
      data.hint ? `${data.error || '合成失败'}：${data.hint}` : data.error || '音频合成失败'
    );
  }
  return data.episode;
}
