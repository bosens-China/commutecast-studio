import { GEMINI_PRESET_VOICES, MIMO_PRESET_VOICES } from './mimoTts.ts';
import type {
  SpeakerBinding,
  TtsEngine,
  VoiceCastingIssue,
  VoiceCastingValidationResult,
  VoiceProfile,
} from './types.ts';

export class VoiceCastingBlockedError extends Error {
  readonly status = 409;
  readonly code = 'VOICE_CASTING_BLOCKED' as const;
  readonly validation: VoiceCastingValidationResult;

  constructor(validation: VoiceCastingValidationResult) {
    const summary =
      validation.issues.map((issue) => issue.message).join('；') ||
      '角色与音色绑定存在冲突，请调整音色配置后再合成。';
    super(summary);
    this.name = 'VoiceCastingBlockedError';
    this.validation = validation;
  }
}

interface ValidateSpeakerVoiceBindingsParams {
  speakers: string[];
  speakerBindings?: SpeakerBinding[];
  ttsEngine: TtsEngine;
  customVoices: VoiceProfile[];
  localPresetIds?: string[];
  allowDuplicateVoices?: boolean;
}

function resolveEffectiveVoiceKey(
  speaker: string,
  idx: number,
  binding: SpeakerBinding | undefined,
  ttsEngine: TtsEngine
): string {
  if (binding) {
    const voiceId = binding.voiceId.trim();
    if (binding.source === 'local-default' || !voiceId) {
      return 'local-default';
    }
    return `${binding.source}:${voiceId}`;
  }

  if (ttsEngine === 'mimo') {
    const fallback = MIMO_PRESET_VOICES[(idx + 1) % MIMO_PRESET_VOICES.length];
    return `mimo-preset:${fallback.id}`;
  }
  if (ttsEngine === 'gemini') {
    const fallback = GEMINI_PRESET_VOICES[idx % GEMINI_PRESET_VOICES.length];
    return `gemini-preset:${fallback.id}`;
  }
  return 'local-default';
}

function formatVoiceKeyLabel(voiceKey: string, customVoiceNames: Map<string, string>): string {
  if (voiceKey === 'local-default') return '本地默认音色';
  const [source, ...rest] = voiceKey.split(':');
  const voiceId = rest.join(':');
  if (source === 'voice-library') {
    const name = customVoiceNames.get(voiceId);
    return name ? `音色库「${name}」` : `音色库（${voiceId}）`;
  }
  return voiceId || voiceKey;
}

/**
 * Validates role-to-voice bindings before TTS synthesis to prevent accidental single-voice
 * collisions on multi-speaker scripts or unresolved `custom:` / deleted voice references.
 */
export function validateSpeakerVoiceBindings(
  params: ValidateSpeakerVoiceBindingsParams
): VoiceCastingValidationResult {
  const uniqueSpeakers = Array.from(
    new Set(params.speakers.map((s) => s.trim()).filter((s) => s.length > 0))
  );
  if (uniqueSpeakers.length === 0) {
    return { ok: true, requiredSpeakerCount: 0, uniqueVoiceCount: 0, issues: [] };
  }

  const bindingsMap = new Map<string, SpeakerBinding>();
  for (const b of params.speakerBindings ?? []) {
    const spk = b.speaker.trim();
    if (spk) bindingsMap.set(spk, b);
  }

  const customVoiceNames = new Map(params.customVoices.map((v) => [v.id, v.name]));
  const issues: VoiceCastingIssue[] = [];
  const speakerVoiceKeys = new Map<string, string>();

  uniqueSpeakers.forEach((speaker, idx) => {
    const binding = bindingsMap.get(speaker);
    const rawVoiceId = binding?.voiceId.trim() ?? '';

    if (rawVoiceId.startsWith('custom:')) {
      issues.push({
        code: 'UNRESOLVED_CUSTOM_VOICE',
        speakers: [speaker],
        voiceId: rawVoiceId,
        message: `角色「${speaker}」绑定了尚未生成的自定义声线（${rawVoiceId}），请先在制作台第 3 步或音色库一键生成后再合成。`,
      });
    } else if (binding?.source === 'voice-library' && !customVoiceNames.has(rawVoiceId)) {
      issues.push({
        code: 'UNRESOLVED_CUSTOM_VOICE',
        speakers: [speaker],
        voiceId: rawVoiceId,
        message: `角色「${speaker}」绑定的音色库条目（${rawVoiceId}）不存在或已被删除，请重新选择有效音色。`,
      });
    }

    const key = resolveEffectiveVoiceKey(speaker, idx, binding, params.ttsEngine);
    speakerVoiceKeys.set(speaker, key);
  });

  const uniqueVoiceCount = new Set(speakerVoiceKeys.values()).size;

  if (uniqueSpeakers.length >= 2 && !params.allowDuplicateVoices) {
    const byVoiceKey = new Map<string, string[]>();
    for (const [speaker, key] of speakerVoiceKeys.entries()) {
      const list = byVoiceKey.get(key) ?? [];
      list.push(speaker);
      byVoiceKey.set(key, list);
    }

    for (const [voiceKey, group] of byVoiceKey.entries()) {
      if (group.length < 2) continue;
      const rolesText = group.map((s) => `「${s}」`).join('、');
      const voiceLabel = formatVoiceKeyLabel(voiceKey, customVoiceNames);
      issues.push({
        code: 'DUPLICATE_VOICE_BINDING',
        speakers: group,
        voiceId: voiceKey,
        message:
          voiceKey === 'local-default'
            ? `角色 ${rolesText} 当前都回退到了同一个本地默认音色，听起来会像自己跟自己对话。请为不同角色绑定不同音色，或显式勾选允许同音色继续。`
            : `角色 ${rolesText} 当前绑定到了同一个音色（${voiceLabel}），听起来会像自己跟自己对话。请为不同角色选择不同音色，或显式勾选允许同音色继续。`,
      });
    }

    if (params.ttsEngine === 'local' && uniqueVoiceCount < uniqueSpeakers.length) {
      const distinctLocalPresetCount = new Set(
        (params.localPresetIds ?? []).map((id) => id.trim()).filter(Boolean)
      ).size;
      const availableDistinctCount = params.customVoices.length + distinctLocalPresetCount;
      if (availableDistinctCount < uniqueSpeakers.length) {
        issues.push({
          code: 'INSUFFICIENT_LOCAL_VOICES',
          speakers: uniqueSpeakers,
          message: `检测到 ${uniqueSpeakers.length} 个角色但本机音色库仅有 ${availableDistinctCount} 个不同声音，请录制/上传新角色干声、一键生成搭档干声，或显式勾选允许同音色继续。`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    requiredSpeakerCount: uniqueSpeakers.length,
    uniqueVoiceCount,
    issues,
  };
}

export function assertSpeakerVoiceBindings(
  params: ValidateSpeakerVoiceBindingsParams
): VoiceCastingValidationResult {
  const result = validateSpeakerVoiceBindings(params);
  if (!result.ok) {
    throw new VoiceCastingBlockedError(result);
  }
  return result;
}
