import test from 'node:test';
import assert from 'node:assert/strict';
import type { PresetVoiceOption, SpeakerVoiceConfig, VoiceProfile } from '../types';
import {
  buildBindingOptions as buildSynthBindingOptions,
  FALLBACK_GEMINI_PRESETS,
  isLocalModelCloningUnsupported,
  resolveBindingForSpeaker,
} from '../components/synthesize/voiceBindingUtils';
import {
  buildBindingOptions as buildBranchBindingOptions,
  evaluateBranchCasting,
  resolveSpeakerOption,
} from '../components/library/branchBindingHelpers';

const CUSTOM_VOICES: VoiceProfile[] = [
  {
    id: 'voice-custom-1',
    name: '自定义主播',
    referenceText: '参考文本',
    persona: '沉稳',
    source: 'upload',
    mimeType: 'audio/wav',
    byteSize: 1024,
    createdAt: 1,
  },
  {
    id: 'voice-custom-2',
    name: '固定主持人',
    referenceText: '参考文本2',
    persona: '清亮',
    source: 'youtube',
    mimeType: 'audio/wav',
    byteSize: 1024,
    createdAt: 2,
  },
];

const LOCAL_PRESETS: PresetVoiceOption[] = [
  { id: 'Vivian', label: 'Vivian · 女声', engine: 'local', tone: '明亮' },
  { id: 'Uncle_Fu', label: 'Uncle_Fu · 男声', engine: 'local', tone: '沉稳' },
];

const CUSTOM_VOICE_MODEL = 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit';
const BASE_MODEL = 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit';

test('isLocalModelCloningUnsupported detects CustomVoice and VoiceDesign models', () => {
  assert.equal(isLocalModelCloningUnsupported(CUSTOM_VOICE_MODEL), true);
  assert.equal(isLocalModelCloningUnsupported('Qwen3-TTS-custom-voice'), true);
  assert.equal(isLocalModelCloningUnsupported('Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit'), true);
  assert.equal(isLocalModelCloningUnsupported('qwen3-voice-design'), true);
  assert.equal(isLocalModelCloningUnsupported(BASE_MODEL), false);
  assert.equal(isLocalModelCloningUnsupported(undefined), false);
});

test('voiceBindingUtils skips voice-library and picks local-preset on CustomVoice models', () => {
  const opts = buildSynthBindingOptions({
    ttsEngine: 'local',
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  assert.equal(
    opts.some((o) => o.source === 'voice-library'),
    false
  );
  assert.equal(
    opts.some((o) => o.source === 'local-preset' && o.voiceId === 'Vivian'),
    true
  );

  const cfg: SpeakerVoiceConfig = {
    speaker: '主播',
    bindingSource: 'voice-library',
    voiceProfileId: 'voice-custom-1',
    cloudVoice: 'Kore',
    style: '沉稳',
    localVoice: '',
  };
  const resolved = resolveBindingForSpeaker({
    cfg,
    idx: 0,
    ttsEngine: 'local',
    bindingOptions: opts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  assert.equal(resolved.source, 'local-preset');
  assert.equal(resolved.voiceId, 'Vivian');

  const baseOpts = buildSynthBindingOptions({
    ttsEngine: 'local',
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: BASE_MODEL,
  });
  const baseResolved = resolveBindingForSpeaker({
    cfg,
    idx: 0,
    ttsEngine: 'local',
    bindingOptions: baseOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: BASE_MODEL,
  });
  assert.equal(baseResolved.source, 'voice-library');
  assert.equal(baseResolved.voiceId, 'voice-custom-1');

  const autoHost = resolveBindingForSpeaker({
    cfg: { ...cfg, bindingSource: undefined, voiceProfileId: undefined },
    idx: 0,
    ttsEngine: 'local',
    bindingOptions: baseOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: BASE_MODEL,
    defaultHostVoiceId: 'voice-custom-2',
  });
  const autoGuest = resolveBindingForSpeaker({
    cfg: { ...cfg, speaker: '搭档', bindingSource: undefined, voiceProfileId: undefined },
    idx: 1,
    ttsEngine: 'local',
    bindingOptions: baseOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: BASE_MODEL,
    defaultHostVoiceId: 'voice-custom-2',
  });
  assert.equal(autoHost.voiceId, 'voice-custom-2');
  assert.equal(autoGuest.voiceId, 'voice-custom-1');
});

test('branchBindingHelpers skips voice-library and picks distinct local-presets on CustomVoice', () => {
  const opts = buildBranchBindingOptions({
    ttsEngine: 'local',
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  assert.equal(
    opts.some((o) => o.source === 'voice-library'),
    false
  );

  const host = resolveSpeakerOption({
    speaker: '主播',
    idx: 0,
    ttsEngine: 'local',
    bindingsBySpeaker: {
      主播: { speaker: '主播', source: 'voice-library', voiceId: 'voice-custom-1' },
    },
    bindingOptions: opts,
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  const guest = resolveSpeakerOption({
    speaker: '搭档',
    idx: 1,
    ttsEngine: 'local',
    bindingsBySpeaker: {},
    bindingOptions: opts,
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  assert.equal(host.source, 'local-preset');
  assert.equal(host.voiceId, 'Vivian');
  assert.equal(guest.source, 'local-preset');
  assert.equal(guest.voiceId, 'Uncle_Fu');

  const casting = evaluateBranchCasting({
    speakers: ['主播', '搭档'],
    ttsEngine: 'local',
    bindingsBySpeaker: {
      主播: { speaker: '主播', source: 'voice-library', voiceId: 'voice-custom-1' },
    },
    bindingOptions: opts,
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localPresetCount: LOCAL_PRESETS.length,
    localModel: CUSTOM_VOICE_MODEL,
  });
  assert.equal(casting.ok, true);
  assert.equal(casting.uniqueVoiceCount, 2);
});

test('resolveBindingForSpeaker honors pinned Gemini and local CustomVoice presets without collision', () => {
  const geminiOpts = buildSynthBindingOptions({
    ttsEngine: 'gemini',
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
  });
  const baseCfg: SpeakerVoiceConfig = {
    speaker: '主播',
    cloudVoice: 'Kore',
    style: '沉稳',
    localVoice: '',
  };
  const gHost = resolveBindingForSpeaker({
    cfg: baseCfg,
    idx: 0,
    ttsEngine: 'gemini',
    bindingOptions: geminiOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    defaultHostVoiceId: 'gemini-preset:Charon',
  });
  const gGuest = resolveBindingForSpeaker({
    cfg: { ...baseCfg, speaker: '嘉宾', cloudVoice: 'Charon' },
    idx: 1,
    ttsEngine: 'gemini',
    bindingOptions: geminiOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    defaultHostVoiceId: 'gemini-preset:Charon',
  });
  assert.equal(gHost.voiceId, 'Charon');
  assert.notEqual(gGuest.voiceId, 'Charon');

  const localOpts = buildSynthBindingOptions({
    ttsEngine: 'local',
    voiceProfiles: CUSTOM_VOICES,
    geminiPresets: FALLBACK_GEMINI_PRESETS,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
  });
  const lHost = resolveBindingForSpeaker({
    cfg: baseCfg,
    idx: 0,
    ttsEngine: 'local',
    bindingOptions: localOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
    defaultHostVoiceId: 'local-preset:Uncle_Fu',
  });
  const lGuest = resolveBindingForSpeaker({
    cfg: { ...baseCfg, speaker: '嘉宾' },
    idx: 1,
    ttsEngine: 'local',
    bindingOptions: localOpts,
    voiceProfiles: CUSTOM_VOICES,
    localPresets: LOCAL_PRESETS,
    localModel: CUSTOM_VOICE_MODEL,
    defaultHostVoiceId: 'local-preset:Uncle_Fu',
  });
  assert.equal(lHost.voiceId, 'Uncle_Fu');
  assert.equal(lGuest.voiceId, 'Vivian');
});
