import type {
  PodcastEpisode,
  PresetVoiceOption,
  SpeakerBinding,
  TtsEngine,
  VoiceProfile,
} from '../../types';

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

export function inferBranchEngine(ep: PodcastEpisode, fallback: TtsEngine): TtsEngine {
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
