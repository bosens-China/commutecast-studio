import type { PresetVoiceOption, SpeakerVoiceConfig, TtsEngine, VoiceProfile } from '../../types';

export type BindingOption = {
  value: string;
  source: 'voice-library' | 'mimo-preset' | 'gemini-preset' | 'local-preset' | 'local-default';
  voiceId: string;
  label: string;
};

export const FALLBACK_MIMO_PRESETS: PresetVoiceOption[] = [
  { id: 'mimo_default', label: 'mimo_default · 默认', engine: 'mimo', tone: '自然平衡' },
  { id: '冰糖', label: '冰糖', engine: 'mimo', tone: '清亮活泼' },
  { id: '茉莉', label: '茉莉', engine: 'mimo', tone: '温柔知性' },
  { id: '苏打', label: '苏打', engine: 'mimo', tone: '轻快少年' },
  { id: '白桦', label: '白桦', engine: 'mimo', tone: '沉稳男声' },
  { id: 'Mia', label: 'Mia', engine: 'mimo', tone: '英文自然女声' },
  { id: 'Chloe', label: 'Chloe', engine: 'mimo', tone: '英文活力女声' },
  { id: 'Milo', label: 'Milo', engine: 'mimo', tone: '英文沉稳男声' },
  { id: 'Dean', label: 'Dean', engine: 'mimo', tone: '英文低沉男声' },
];

export const FALLBACK_GEMINI_PRESETS: PresetVoiceOption[] = [
  { id: 'Kore', label: 'Kore · 知性主播', engine: 'gemini', tone: '清晰沉稳' },
  { id: 'Puck', label: 'Puck · 活力搭档', engine: 'gemini', tone: '轻快自然' },
  { id: 'Charon', label: 'Charon · 深度评论', engine: 'gemini', tone: '低沉有质感' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', engine: 'gemini', tone: '干练直接' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', engine: 'gemini', tone: '柔和舒缓' },
];

export function buildBindingOptions(params: {
  ttsEngine: TtsEngine;
  voiceProfiles: VoiceProfile[];
  effectiveMimoPresets: PresetVoiceOption[];
  effectiveGeminiPresets: PresetVoiceOption[];
  localPresets: PresetVoiceOption[];
}): BindingOption[] {
  const { ttsEngine, voiceProfiles, effectiveMimoPresets, effectiveGeminiPresets, localPresets } =
    params;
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
    for (const p of effectiveMimoPresets) {
      opts.push({
        value: `mimo-preset:${p.id}`,
        source: 'mimo-preset',
        voiceId: p.id,
        label: `MiMo · ${p.label}`,
      });
    }
  } else if (ttsEngine === 'gemini') {
    for (const p of effectiveGeminiPresets) {
      opts.push({
        value: `gemini-preset:${p.id}`,
        source: 'gemini-preset',
        voiceId: p.id,
        label: `Gemini · ${p.label}`,
      });
    }
  } else {
    for (const p of localPresets) {
      opts.push({
        value: `local-preset:${p.id}`,
        source: 'local-preset',
        voiceId: p.id,
        label: `本地预置 · ${p.label}`,
      });
    }
    opts.push({
      value: 'local-default:default',
      source: 'local-default',
      voiceId: 'default',
      label: '本地默认单音色',
    });
  }
  return opts;
}

export function resolveBindingForSpeaker(params: {
  cfg: SpeakerVoiceConfig;
  idx: number;
  ttsEngine: TtsEngine;
  bindingOptions: BindingOption[];
  effectiveMimoPresets: PresetVoiceOption[];
  voiceProfiles: VoiceProfile[];
  localPresets: PresetVoiceOption[];
}): BindingOption {
  const { cfg, idx, ttsEngine, bindingOptions, effectiveMimoPresets, voiceProfiles, localPresets } =
    params;

  if (ttsEngine !== 'gemini' && cfg.bindingSource === 'voice-library' && cfg.voiceProfileId) {
    const found = bindingOptions.find((o) => o.value === `voice-library:${cfg.voiceProfileId}`);
    if (found) return found;
  }
  if (ttsEngine === 'mimo') {
    const target =
      cfg.mimoVoice ||
      effectiveMimoPresets[idx % effectiveMimoPresets.length]?.id ||
      'mimo_default';
    return (
      bindingOptions.find((o) => o.value === `mimo-preset:${target}`) ??
      bindingOptions.find((o) => o.source === 'mimo-preset') ??
      bindingOptions[0]
    );
  }
  if (ttsEngine === 'gemini') {
    return (
      bindingOptions.find((o) => o.value === `gemini-preset:${cfg.cloudVoice}`) ??
      bindingOptions.find((o) => o.source === 'gemini-preset') ??
      bindingOptions[0]
    );
  }
  if (cfg.bindingSource === 'local-preset' && cfg.localVoice) {
    const foundLocal = bindingOptions.find((o) => o.value === `local-preset:${cfg.localVoice}`);
    if (foundLocal) return foundLocal;
  }
  if (cfg.bindingSource === 'local-default') {
    const foundDef = bindingOptions.find((o) => o.source === 'local-default');
    if (foundDef) return foundDef;
  }
  if (voiceProfiles.length > 0) {
    const vp = voiceProfiles[idx % voiceProfiles.length];
    const match = bindingOptions.find((o) => o.value === `voice-library:${vp.id}`);
    if (match) return match;
  }
  if (localPresets.length > 0) {
    const lp = localPresets[idx % localPresets.length];
    const match = bindingOptions.find((o) => o.value === `local-preset:${lp.id}`);
    if (match) return match;
  }
  return bindingOptions.find((o) => o.source === 'local-default') ?? bindingOptions[0];
}

export function resolveAllSpeakerBindings(params: {
  speakerVoices: SpeakerVoiceConfig[];
  ttsEngine: TtsEngine;
  bindingOptions: BindingOption[];
  effectiveMimoPresets: PresetVoiceOption[];
  voiceProfiles: VoiceProfile[];
  localPresets: PresetVoiceOption[];
}) {
  return params.speakerVoices.map((cfg, idx) => {
    const b = resolveBindingForSpeaker({
      cfg,
      idx,
      ttsEngine: params.ttsEngine,
      bindingOptions: params.bindingOptions,
      effectiveMimoPresets: params.effectiveMimoPresets,
      voiceProfiles: params.voiceProfiles,
      localPresets: params.localPresets,
    });
    return { speaker: cfg.speaker, source: b.source, voiceId: b.voiceId, style: cfg.style };
  });
}
