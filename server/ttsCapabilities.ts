import type { AppConfig, SpeakerBinding, TtsEngine } from './types.ts';

export interface TtsEngineCapabilities {
  id: TtsEngine;
  label: string;
  isLocal: boolean;
  supportsCloning: boolean;
  supportsPresetVoices: boolean;
  supportsSourceSpeakerExtraction: boolean;
  supportsVoiceDesign: boolean;
  requiresCredential: 'none' | 'gemini';
}

const TTS_ENGINE_CAPABILITIES: Record<TtsEngine, TtsEngineCapabilities> = {
  local: {
    id: 'local',
    label: '本地 Qwen3-TTS',
    isLocal: true,
    supportsCloning: true,
    supportsPresetVoices: true,
    supportsSourceSpeakerExtraction: true,
    supportsVoiceDesign: true,
    requiresCredential: 'none',
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini TTS',
    isLocal: false,
    supportsCloning: false,
    supportsPresetVoices: true,
    supportsSourceSpeakerExtraction: false,
    supportsVoiceDesign: false,
    requiresCredential: 'gemini',
  },
};

export function getTtsEngineCapabilities(engine: TtsEngine): TtsEngineCapabilities {
  return TTS_ENGINE_CAPABILITIES[engine] ?? TTS_ENGINE_CAPABILITIES.local;
}

export interface ParsedHostVoiceRef {
  source: Extract<SpeakerBinding['source'], 'voice-library' | 'local-preset' | 'gemini-preset'>;
  voiceId: string;
  canonical: string;
}

export function parseHostVoiceRef(
  raw: string | undefined,
  engine: TtsEngine,
  opts?: { voiceIds?: Set<string>; localPresetIds?: Set<string>; geminiPresetIds?: Set<string> }
): ParsedHostVoiceRef | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;

  if (trimmed.startsWith('voice-library:')) {
    const id = trimmed.slice('voice-library:'.length).trim();
    if (!id || engine !== 'local') return null;
    if (opts?.voiceIds && !opts.voiceIds.has(id)) return null;
    return { source: 'voice-library', voiceId: id, canonical: `voice-library:${id}` };
  }
  if (trimmed.startsWith('library:')) {
    const id = trimmed.slice('library:'.length).trim();
    if (!id || engine !== 'local') return null;
    if (opts?.voiceIds && !opts.voiceIds.has(id)) return null;
    return { source: 'voice-library', voiceId: id, canonical: `voice-library:${id}` };
  }
  if (trimmed.startsWith('local-preset:')) {
    const id = trimmed.slice('local-preset:'.length).trim();
    if (!id || engine !== 'local') return null;
    if (opts?.localPresetIds && !opts.localPresetIds.has(id)) return null;
    return { source: 'local-preset', voiceId: id, canonical: `local-preset:${id}` };
  }
  if (trimmed.startsWith('gemini-preset:')) {
    const id = trimmed.slice('gemini-preset:'.length).trim();
    if (!id || engine !== 'gemini') return null;
    if (opts?.geminiPresetIds && !opts.geminiPresetIds.has(id)) return null;
    return { source: 'gemini-preset', voiceId: id, canonical: `gemini-preset:${id}` };
  }

  // Legacy unprefixed ID resolution
  if (engine === 'gemini') {
    if (opts?.geminiPresetIds && !opts.geminiPresetIds.has(trimmed)) return null;
    return { source: 'gemini-preset', voiceId: trimmed, canonical: `gemini-preset:${trimmed}` };
  }
  if (opts?.voiceIds?.has(trimmed)) {
    return { source: 'voice-library', voiceId: trimmed, canonical: `voice-library:${trimmed}` };
  }
  if (opts?.localPresetIds?.has(trimmed)) {
    return { source: 'local-preset', voiceId: trimmed, canonical: `local-preset:${trimmed}` };
  }
  if (!opts?.voiceIds && !opts?.localPresetIds) {
    return { source: 'voice-library', voiceId: trimmed, canonical: `voice-library:${trimmed}` };
  }
  return null;
}

export function resolveHostVoiceRef(
  config: Pick<AppConfig, 'defaultHostVoiceId' | 'defaultHostVoiceByEngine'>,
  engine: TtsEngine
): string | undefined {
  const scoped = config.defaultHostVoiceByEngine?.[engine]?.trim();
  if (scoped) return scoped;
  const legacy = config.defaultHostVoiceId?.trim();
  return legacy || undefined;
}
