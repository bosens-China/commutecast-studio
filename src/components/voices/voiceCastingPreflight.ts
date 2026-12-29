import type {
  SpeakerBinding,
  TtsEngine,
  VoiceCastingIssue,
  VoiceCastingValidationResult,
  VoiceProfile,
} from '../../types';

export interface VoiceCastingBlockedPayload {
  error?: string;
  hint?: string;
  code?: string;
  castingCheck?: VoiceCastingValidationResult;
}

export class VoiceCastingBlockedClientError extends Error {
  readonly code = 'VOICE_CASTING_BLOCKED' as const;
  readonly castingCheck?: VoiceCastingValidationResult;

  constructor(message: string, castingCheck?: VoiceCastingValidationResult) {
    super(message);
    this.name = 'VoiceCastingBlockedClientError';
    this.castingCheck = castingCheck;
  }
}

export function formatCastingErrorMessage(
  data: VoiceCastingBlockedPayload,
  fallback: string
): string {
  const issueMsg = data.castingCheck?.issues?.[0]?.message;
  if (data.error && data.hint) return `${data.error}：${data.hint}`;
  if (data.error) return data.error;
  if (issueMsg) return issueMsg;
  return fallback;
}

export function evaluateVoiceCastingPreflight(params: {
  speakers: string[];
  bindings: Array<{
    speaker: string;
    source: SpeakerBinding['source'];
    voiceId: string;
  }>;
  ttsEngine: TtsEngine;
  voiceProfiles: VoiceProfile[];
  localPresetCount: number;
  unresolvedCustomSpeakers?: string[];
}): VoiceCastingValidationResult {
  const uniqueSpeakers = Array.from(
    new Set(params.speakers.map((s) => s.trim()).filter((s) => s.length > 0))
  );
  const issues: VoiceCastingIssue[] = [];
  const profileIds = new Set(params.voiceProfiles.map((v) => v.id));

  const unresolvedSet = new Set(params.unresolvedCustomSpeakers ?? []);
  const bindingMap = new Map(params.bindings.map((b) => [b.speaker.trim(), b]));
  const voiceKeyToSpeakers = new Map<string, string[]>();

  for (const speaker of uniqueSpeakers) {
    const binding = bindingMap.get(speaker);
    if (!binding) continue;
    if (
      binding.voiceId.startsWith('custom:') ||
      (binding.source === 'voice-library' && !profileIds.has(binding.voiceId))
    ) {
      unresolvedSet.add(speaker);
    }
    const effectiveKey =
      binding.source === 'local-default' ? 'local-default' : `${binding.source}:${binding.voiceId}`;
    const list = voiceKeyToSpeakers.get(effectiveKey) ?? [];
    list.push(speaker);
    voiceKeyToSpeakers.set(effectiveKey, list);
  }

  if (unresolvedSet.size > 0) {
    const unresolvedList = Array.from(unresolvedSet);
    issues.push({
      code: 'UNRESOLVED_CUSTOM_VOICE',
      speakers: unresolvedList,
      message: `${unresolvedList.map((s) => `「${s}」`).join('、')}存在尚未生成或已失效的自定义音色绑定，请先生成或更换可用音色。`,
    });
  }

  if (uniqueSpeakers.length >= 2) {
    for (const [key, list] of voiceKeyToSpeakers.entries()) {
      if (list.length >= 2) {
        const names = list.map((s) => `「${s}」`).join('与');
        issues.push({
          code: 'DUPLICATE_VOICE_BINDING',
          speakers: list,
          voiceId: key,
          message: `${names}当前绑定到了同一个音色，听起来会像自己跟自己对话。`,
        });
      }
    }

    const availableLocalVoices = params.voiceProfiles.length + params.localPresetCount;
    if (
      params.ttsEngine === 'local' &&
      voiceKeyToSpeakers.size < uniqueSpeakers.length &&
      availableLocalVoices < uniqueSpeakers.length
    ) {
      issues.push({
        code: 'INSUFFICIENT_LOCAL_VOICES',
        speakers: uniqueSpeakers,
        message: `检测到 ${uniqueSpeakers.length} 个角色，但本机音色库仅有 ${availableLocalVoices} 个不同声音，请录制/上传新角色干声或一键生成搭档声线包。`,
      });
    }
  }

  return {
    ok: issues.length === 0,
    requiredSpeakerCount: uniqueSpeakers.length,
    uniqueVoiceCount: voiceKeyToSpeakers.size,
    issues,
  };
}

export function getCastingBlockState(
  preflight: VoiceCastingValidationResult,
  serverCheck: VoiceCastingValidationResult | null,
  allowDuplicateVoices: boolean
): {
  effective: VoiceCastingValidationResult;
  hasUnresolvedCustom: boolean;
  blocked: boolean;
} {
  const effective = !preflight.ok ? preflight : (serverCheck ?? preflight);
  const hasUnresolvedCustom = effective.issues.some(
    (issue) => issue.code === 'UNRESOLVED_CUSTOM_VOICE'
  );
  return {
    effective,
    hasUnresolvedCustom,
    blocked: !effective.ok && (hasUnresolvedCustom || !allowDuplicateVoices),
  };
}
