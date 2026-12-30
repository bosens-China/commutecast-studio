import type {
  PodcastEpisode,
  PresetVoiceOption,
  QueueStateResponse,
  ScriptSegment,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from '../../types';
import {
  buildBindingOptions,
  FALLBACK_GEMINI_PRESETS,
  isLocalModelCloningUnsupported,
  type BindingOption,
} from '../synthesize/voiceBindingUtils';
import {
  evaluateVoiceCastingPreflight,
  formatCastingErrorMessage,
  VoiceCastingBlockedClientError,
  type VoiceCastingBlockedPayload,
} from '../voices/voiceCastingPreflight';

export { buildBindingOptions, type BindingOption };

function inferBranchEngine(ep: PodcastEpisode, fallback: TtsEngine): TtsEngine {
  if (ep.ttsEngine === 'local' || ep.ttsEngine === 'gemini') return ep.ttsEngine;
  const first = ep.speakerBindings?.[0]?.source;
  if (first === 'gemini-preset') return 'gemini';
  if (first === 'local-preset' || first === 'local-default') return 'local';
  const label = ep.engineLabel.toLowerCase();
  if (label.includes('gemini')) return 'gemini';
  if (label.includes('本地') || label.includes('local') || label.includes('mlx')) return 'local';
  return fallback;
}

export function resolveSpeakerOption(params: {
  speaker: string;
  idx: number;
  ttsEngine: TtsEngine;
  bindingsBySpeaker: Record<string, SpeakerBinding>;
  bindingOptions: BindingOption[];
  voiceProfiles: VoiceProfile[];
  geminiPresets: PresetVoiceOption[];
  localPresets?: PresetVoiceOption[];
  localModel?: string;
}): BindingOption {
  const {
    speaker,
    idx,
    ttsEngine,
    bindingsBySpeaker,
    bindingOptions,
    voiceProfiles,
    geminiPresets,
    localPresets = [],
    localModel,
  } = params;
  const effectiveGemini = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  const cloningUnsupported = ttsEngine === 'local' && isLocalModelCloningUnsupported(localModel);
  const saved = bindingsBySpeaker[speaker];
  if (saved && !(cloningUnsupported && saved.source === 'voice-library')) {
    const exact = bindingOptions.find(
      (o) => o.source === saved.source && o.voiceId === saved.voiceId
    );
    if (exact) return exact;
  }
  if (ttsEngine === 'gemini') {
    return (
      bindingOptions.find(
        (o) => o.value === `gemini-preset:${effectiveGemini[idx % effectiveGemini.length]?.id}`
      ) ?? bindingOptions[0]
    );
  }
  if (!cloningUnsupported && voiceProfiles.length > 0) {
    const match = bindingOptions.find(
      (o) => o.value === `voice-library:${voiceProfiles[idx % voiceProfiles.length].id}`
    );
    if (match) return match;
  }
  const localPresetOpts =
    localPresets.length > 0
      ? localPresets
          .map((lp) => bindingOptions.find((o) => o.value === `local-preset:${lp.id}`))
          .filter((o): o is BindingOption => Boolean(o))
      : bindingOptions.filter((o) => o.source === 'local-preset');
  if (localPresetOpts.length > 0) {
    return localPresetOpts[idx % localPresetOpts.length];
  }
  return bindingOptions[idx % bindingOptions.length] ?? bindingOptions[0];
}

export async function requestCreateBranchTask(params: {
  episode: PodcastEpisode;
  title: string;
  branchLabel: string;
  segments: ScriptSegment[];
  speakerBindings: SpeakerBinding[];
  ttsEngine: TtsEngine;
  allowDuplicateVoices: boolean;
}): Promise<QueueStateResponse | null> {
  const {
    episode,
    title,
    branchLabel,
    segments,
    speakerBindings,
    ttsEngine,
    allowDuplicateVoices,
  } = params;
  const res = await fetch('/api/queue/branch-task', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      parentEpisodeId: episode.id,
      groupId: episode.groupId || episode.id,
      title: title.trim() || episode.title,
      originalTitle: episode.originalTitle,
      sourceUrl: episode.sourceUrl,
      sourceAuthor: episode.sourceAuthor,
      coverPath: episode.coverPath,
      coverUrl: episode.coverUrl,
      outline: episode.outline,
      segments,
      speakerBindings,
      ttsEngine,
      branchLabel: branchLabel.trim() || undefined,
      allowDuplicateVoices,
      autoStart: true,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as VoiceCastingBlockedPayload &
    (QueueStateResponse | { state?: QueueStateResponse });
  if (res.status === 409 && data.code === 'VOICE_CASTING_BLOCKED') {
    throw new VoiceCastingBlockedClientError(
      formatCastingErrorMessage(data, '多角色音色存在冲突，请先分配不同音色或勾选确认后继续。'),
      data.castingCheck
    );
  }
  if (!res.ok) {
    throw new Error(data.error || '提交新分支任务失败');
  }
  return 'tasks' in data ? data : (data.state ?? null);
}

export function buildBranchInitialState(episode: PodcastEpisode, defaultTtsEngine: TtsEngine) {
  const bindingsBySpeaker: Record<string, SpeakerBinding> = {};
  for (const b of episode.speakerBindings ?? []) bindingsBySpeaker[b.speaker] = { ...b };
  return {
    title: episode.title,
    ttsEngine: inferBranchEngine(episode, defaultTtsEngine),
    segments: episode.segments.map((seg, i) => ({
      id: seg.id || `seg-${i + 1}`,
      speaker: seg.speaker,
      style: seg.style || '',
      text: seg.text,
    })),
    bindingsBySpeaker,
  };
}

export function normalizeBranchSegments(segments: ScriptSegment[]): ScriptSegment[] {
  return segments
    .map((s, idx) => ({
      id: s.id || `seg-${idx + 1}`,
      speaker: s.speaker.trim() || '主播',
      style: s.style.trim(),
      text: s.text.trim(),
    }))
    .filter((s) => s.text.length > 0);
}

export function evaluateBranchCasting(params: {
  speakers: string[];
  ttsEngine: TtsEngine;
  bindingsBySpeaker: Record<string, SpeakerBinding>;
  bindingOptions: BindingOption[];
  voiceProfiles: VoiceProfile[];
  geminiPresets: PresetVoiceOption[];
  localPresets?: PresetVoiceOption[];
  localPresetCount: number;
  localModel?: string;
}) {
  const cloningUnsupported =
    params.ttsEngine === 'local' && isLocalModelCloningUnsupported(params.localModel);
  const bindings = params.speakers.map((speaker, idx) => {
    const opt = resolveSpeakerOption({ ...params, speaker, idx });
    return { speaker, source: opt.source, voiceId: opt.voiceId };
  });
  return evaluateVoiceCastingPreflight({
    speakers: params.speakers,
    bindings,
    ttsEngine: params.ttsEngine,
    voiceProfiles: cloningUnsupported ? [] : params.voiceProfiles,
    localPresetCount: params.localPresetCount,
  });
}
