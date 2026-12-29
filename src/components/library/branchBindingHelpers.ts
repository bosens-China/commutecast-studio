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
  evaluateVoiceCastingPreflight,
  formatCastingErrorMessage,
  VoiceCastingBlockedClientError,
  type VoiceCastingBlockedPayload,
} from '../voices/voiceCastingPreflight';

export type BindingOption = {
  value: string;
  source: SpeakerBinding['source'];
  voiceId: string;
  label: string;
};

const FALLBACK_MIMO: PresetVoiceOption[] = [
  { id: 'mimo_default', label: 'mimo_default · 默认', engine: 'mimo', tone: '自然平衡' },
  { id: '冰糖', label: '冰糖', engine: 'mimo', tone: '清亮活泼' },
  { id: '茉莉', label: '茉莉', engine: 'mimo', tone: '温柔知性' },
  { id: '苏打', label: '苏打', engine: 'mimo', tone: '轻快少年' },
  { id: '白桦', label: '白桦', engine: 'mimo', tone: '沉稳男声' },
];

const FALLBACK_GEMINI: PresetVoiceOption[] = [
  { id: 'Kore', label: 'Kore · 知性主播', engine: 'gemini', tone: '清晰沉稳' },
  { id: 'Puck', label: 'Puck · 活力搭档', engine: 'gemini', tone: '轻快自然' },
  { id: 'Charon', label: 'Charon · 深度评论', engine: 'gemini', tone: '低沉质感' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', engine: 'gemini', tone: '干练直接' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', engine: 'gemini', tone: '柔和舒缓' },
];

function inferBranchEngine(ep: PodcastEpisode, fallback: TtsEngine): TtsEngine {
  if (ep.ttsEngine) return ep.ttsEngine;
  const first = ep.speakerBindings?.[0]?.source;
  if (first === 'mimo-preset') return 'mimo';
  if (first === 'gemini-preset') return 'gemini';
  if (first === 'local-preset' || first === 'local-default') return 'local';
  const label = ep.engineLabel.toLowerCase();
  if (label.includes('mimo')) return 'mimo';
  if (label.includes('gemini')) return 'gemini';
  if (label.includes('本地') || label.includes('local') || label.includes('mlx')) return 'local';
  return fallback;
}

export function buildBindingOptions(params: {
  ttsEngine: TtsEngine;
  voiceProfiles: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localPresets: PresetVoiceOption[];
}): BindingOption[] {
  const { ttsEngine, voiceProfiles, mimoPresets, geminiPresets, localPresets } = params;
  const effectiveMimo = mimoPresets.length > 0 ? mimoPresets : FALLBACK_MIMO;
  const effectiveGemini = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI;
  const opts: BindingOption[] =
    ttsEngine === 'gemini'
      ? []
      : voiceProfiles.map((vp) => ({
          value: `voice-library:${vp.id}`,
          source: 'voice-library',
          voiceId: vp.id,
          label: `音色库 · ${vp.name}`,
        }));

  if (ttsEngine === 'mimo') {
    effectiveMimo.forEach((p) =>
      opts.push({
        value: `mimo-preset:${p.id}`,
        source: 'mimo-preset',
        voiceId: p.id,
        label: `MiMo · ${p.label}`,
      })
    );
  } else if (ttsEngine === 'gemini') {
    effectiveGemini.forEach((p) =>
      opts.push({
        value: `gemini-preset:${p.id}`,
        source: 'gemini-preset',
        voiceId: p.id,
        label: `Gemini · ${p.label}`,
      })
    );
  } else {
    localPresets.forEach((p) =>
      opts.push({
        value: `local-preset:${p.id}`,
        source: 'local-preset',
        voiceId: p.id,
        label: `本地预置 · ${p.label}`,
      })
    );
    opts.push({
      value: 'local-default:default',
      source: 'local-default',
      voiceId: 'default',
      label: '本地默认单音色',
    });
  }
  return opts;
}

export function resolveSpeakerOption(params: {
  speaker: string;
  idx: number;
  ttsEngine: TtsEngine;
  bindingsBySpeaker: Record<string, SpeakerBinding>;
  bindingOptions: BindingOption[];
  voiceProfiles: VoiceProfile[];
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
}): BindingOption {
  const {
    speaker,
    idx,
    ttsEngine,
    bindingsBySpeaker,
    bindingOptions,
    voiceProfiles,
    mimoPresets,
    geminiPresets,
  } = params;
  const effectiveMimo = mimoPresets.length > 0 ? mimoPresets : FALLBACK_MIMO;
  const effectiveGemini = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI;
  const saved = bindingsBySpeaker[speaker];
  if (saved) {
    const exact = bindingOptions.find(
      (o) => o.source === saved.source && o.voiceId === saved.voiceId
    );
    if (exact) return exact;
  }
  if (ttsEngine === 'mimo') {
    return (
      bindingOptions.find(
        (o) => o.value === `mimo-preset:${effectiveMimo[idx % effectiveMimo.length]?.id}`
      ) ?? bindingOptions[0]
    );
  }
  if (ttsEngine === 'gemini') {
    return (
      bindingOptions.find(
        (o) => o.value === `gemini-preset:${effectiveGemini[idx % effectiveGemini.length]?.id}`
      ) ?? bindingOptions[0]
    );
  }
  if (voiceProfiles.length > 0) {
    const match = bindingOptions.find(
      (o) => o.value === `voice-library:${voiceProfiles[idx % voiceProfiles.length].id}`
    );
    if (match) return match;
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
  mimoPresets: PresetVoiceOption[];
  geminiPresets: PresetVoiceOption[];
  localPresetCount: number;
}) {
  const bindings = params.speakers.map((speaker, idx) => {
    const opt = resolveSpeakerOption({ ...params, speaker, idx });
    return { speaker, source: opt.source, voiceId: opt.voiceId };
  });
  return evaluateVoiceCastingPreflight({
    speakers: params.speakers,
    bindings,
    ttsEngine: params.ttsEngine,
    voiceProfiles: params.voiceProfiles,
    localPresetCount: params.localPresetCount,
  });
}
