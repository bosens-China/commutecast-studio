import { parseHostVoiceRef } from '../../utils/ttsCapabilities';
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
    const geminiOpts = bindingOptions.filter((o) => o.source === 'gemini-preset');
    const geminiIdSet = new Set(geminiOpts.map((o) => o.voiceId));
    const parsedHost = parseHostVoiceRef(defaultHostVoiceId, 'gemini', {
      geminiPresetIds: geminiIdSet,
    });
    if (!cfg.bindingSource && parsedHost) {
      if (idx === 0) {
        const pinned = geminiOpts.find((o) => o.voiceId === parsedHost.voiceId);
        if (pinned) return pinned;
      }
      const explicitCloud = cfg.cloudVoice?.trim();
      if (explicitCloud && explicitCloud !== parsedHost.voiceId) {
        const match = geminiOpts.find((o) => o.voiceId === explicitCloud);
        if (match) return match;
      }
      const pool = geminiOpts.filter((o) => o.voiceId !== parsedHost.voiceId);
      if (pool.length > 0) return pool[(idx - 1) % pool.length];
    }
    return (
      bindingOptions.find((o) => o.value === `gemini-preset:${cfg.cloudVoice}`) ??
      geminiOpts[idx % Math.max(1, geminiOpts.length)] ??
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
  const voiceIdSet = new Set(voiceProfiles.map((v) => v.id));
  const localPresetIdSet = new Set(localPresets.map((p) => p.id));
  const parsedLocalHost = parseHostVoiceRef(defaultHostVoiceId, 'local', {
    voiceIds: cloningUnsupported ? new Set() : voiceIdSet,
    localPresetIds: localPresetIdSet,
  });
  if (idx === 0 && parsedLocalHost) {
    const pinned = bindingOptions.find((o) => o.value === parsedLocalHost.canonical);
    if (pinned) return pinned;
  }
  if (!cloningUnsupported && voiceProfiles.length > 0) {
    const pinnedLibId =
      parsedLocalHost?.source === 'voice-library' ? parsedLocalHost.voiceId : undefined;
    const hasPinned = Boolean(pinnedLibId && voiceProfiles.some((v) => v.id === pinnedLibId));
    const pool =
      idx > 0 && hasPinned && voiceProfiles.length > 1
        ? voiceProfiles.filter((v) => v.id !== pinnedLibId)
        : voiceProfiles;
    const vp = pool[(idx > 0 && hasPinned ? idx - 1 : idx) % pool.length];
    const match = bindingOptions.find((o) => o.value === `voice-library:${vp.id}`);
    if (match) return match;
  }
  if (localPresets.length > 0) {
    const pinnedPresetId =
      parsedLocalHost?.source === 'local-preset' ? parsedLocalHost.voiceId : undefined;
    const pool =
      idx > 0 && pinnedPresetId && localPresets.length > 1
        ? localPresets.filter((p) => p.id !== pinnedPresetId)
        : localPresets;
    const lp = pool[(idx > 0 && pinnedPresetId ? idx - 1 : idx) % pool.length];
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
