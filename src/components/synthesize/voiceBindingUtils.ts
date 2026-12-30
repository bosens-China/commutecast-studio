import type {
  PresetVoiceOption,
  SpeakerBinding,
  SpeakerVoiceConfig,
  TtsEngine,
  VoiceProfile,
} from '../../types';

export type BindingOption = {
  value: string;
  source: SpeakerBinding['source'];
  voiceId: string;
  label: string;
};

export const FALLBACK_GEMINI_PRESETS: PresetVoiceOption[] = [
  { id: 'Kore', label: 'Kore · 知性主播', engine: 'gemini', tone: '清晰沉稳' },
  { id: 'Puck', label: 'Puck · 活力搭档', engine: 'gemini', tone: '轻快自然' },
  { id: 'Charon', label: 'Charon · 深度评论', engine: 'gemini', tone: '低沉有质感' },
  { id: 'Fenrir', label: 'Fenrir · 锐利嘉宾', engine: 'gemini', tone: '干练直接' },
  { id: 'Zephyr', label: 'Zephyr · 温和讲述', engine: 'gemini', tone: '柔和舒缓' },
];

export function isLocalModelCloningUnsupported(model?: string): boolean {
  const lower = (model ?? '').toLowerCase();
  return (
    lower.includes('customvoice') ||
    lower.includes('custom-voice') ||
    lower.includes('voicedesign') ||
    lower.includes('voice-design')
  );
}

export function buildBindingOptions(params: {
  ttsEngine: TtsEngine;
  voiceProfiles: VoiceProfile[];
  geminiPresets?: PresetVoiceOption[];
  localPresets: PresetVoiceOption[];
  localModel?: string;
}): BindingOption[] {
  const { ttsEngine, voiceProfiles, geminiPresets = [], localPresets, localModel } = params;
  const effectiveGeminiPresets = geminiPresets.length > 0 ? geminiPresets : FALLBACK_GEMINI_PRESETS;
  const allowVoiceLibrary = ttsEngine !== 'gemini' && !isLocalModelCloningUnsupported(localModel);
  const opts: BindingOption[] = allowVoiceLibrary
    ? voiceProfiles.map((vp) => ({
        value: `voice-library:${vp.id}`,
        source: 'voice-library',
        voiceId: vp.id,
        label: `音色库 · ${vp.name}`,
      }))
    : [];

  if (ttsEngine === 'gemini') {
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
  voiceProfiles: VoiceProfile[];
  localPresets: PresetVoiceOption[];
  localModel?: string;
  defaultHostVoiceId?: string;
}): BindingOption {
  const {
    cfg,
    idx,
    ttsEngine,
    bindingOptions,
    voiceProfiles,
    localPresets,
    localModel,
    defaultHostVoiceId,
  } = params;
  const cloningUnsupported = ttsEngine === 'local' && isLocalModelCloningUnsupported(localModel);

  if (
    ttsEngine !== 'gemini' &&
    !cloningUnsupported &&
    cfg.bindingSource === 'voice-library' &&
    cfg.voiceProfileId
  ) {
    const found = bindingOptions.find((o) => o.value === `voice-library:${cfg.voiceProfileId}`);
    if (found) return found;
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
  if (!cloningUnsupported && voiceProfiles.length > 0) {
    const pinnedId = defaultHostVoiceId?.trim().replace(/^library:/, '');
    const hasPinned = Boolean(pinnedId && voiceProfiles.some((v) => v.id === pinnedId));
    if (idx === 0 && hasPinned) {
      const pinned = bindingOptions.find((o) => o.value === `voice-library:${pinnedId}`);
      if (pinned) return pinned;
    }
    const pool =
      idx > 0 && hasPinned && voiceProfiles.length > 1
        ? voiceProfiles.filter((v) => v.id !== pinnedId)
        : voiceProfiles;
    const vp = pool[(idx > 0 && hasPinned ? idx - 1 : idx) % pool.length];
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
  voiceProfiles: VoiceProfile[];
  localPresets: PresetVoiceOption[];
  localModel?: string;
  defaultHostVoiceId?: string;
}) {
  return params.speakerVoices.map((cfg, idx) => {
    const b = resolveBindingForSpeaker({
      cfg,
      idx,
      ttsEngine: params.ttsEngine,
      bindingOptions: params.bindingOptions,
      voiceProfiles: params.voiceProfiles,
      localPresets: params.localPresets,
      localModel: params.localModel,
      defaultHostVoiceId: params.defaultHostVoiceId,
    });
    return { speaker: cfg.speaker, source: b.source, voiceId: b.voiceId, style: cfg.style };
  });
}
