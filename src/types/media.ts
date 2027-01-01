import type { BatchTask, HardwareProfile, ScriptSegment, TtsEngine } from './workflow';

type EngineMode = 'cloud' | 'local';

export interface SpeakerBinding {
  speaker: string;
  source: 'voice-library' | 'gemini-preset' | 'local-preset' | 'local-default';
  voiceId: string;
  style?: string;
}

export interface SpeakerVoiceConfig {
  speaker: string;
  bindingSource?: 'voice-library' | 'gemini-preset' | 'local-preset' | 'local-default';
  cloudVoice: 'Puck' | 'Kore' | 'Charon' | 'Fenrir' | 'Zephyr';
  voiceProfileId?: string;
  proposedVoiceId?: string;
  voiceDesignPrompt?: string;
  style: string;
  localVoice: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  referenceText: string;
  persona: string;
  source: 'upload' | 'record' | 'voicedesign' | 'youtube';
  fileName?: string;
  mimeType: string;
  byteSize: number;
  durationSec?: number;
  createdAt: number;
  audioUrl?: string;
}

export interface PresetVoiceOption {
  id: string;
  label: string;
  engine: 'gemini' | 'local';
  tone: string;
  language?: string;
}

export interface LocalTtsCapabilities {
  reachable: boolean;
  baseUrl: string;
  model: string;
  detectedModels?: string[];
  presetVoices: PresetVoiceOption[];
  supportsVoiceDesign: boolean;
  demucsAvailable?: boolean;
  customVoiceCount: number;
  fallbackLevel: 'presets' | 'voice-library' | 'single-default';
  hint: string;
}

export interface QueueStateResponse {
  running: boolean;
  paused: boolean;
  activeTaskId: string | null;
  tasks: BatchTask[];
}

export interface PodcastEpisode {
  id: string;
  title: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  groupId?: string;
  branchLabel?: string;
  parentEpisodeId?: string;
  sourceJobId?: string;
  projectId?: string;
  chapterId?: string;
  chapterIndex?: number;
  ttsEngine?: TtsEngine;
  speakerBindings?: SpeakerBinding[];
  sourceUrl: string;
  sourceAuthor: string;
  createdAt: number;
  durationSec: number;
  engineLabel: string;
  speakers: string[];
  outline: string[];
  segments: ScriptSegment[];
  audioUrl?: string;
  filePath?: string;
  audioBlob?: Blob;
  audioMimeType: string;
  byteSize: number;
}

export interface EngineSettings {
  asrMode: EngineMode;
  asrLocalBaseUrl: string;
  asrLocalModel: string;
  ttsEngine: TtsEngine;
  ttsMode: EngineMode;
  ttsLocalBaseUrl: string;
  ttsLocalModel: string;
  ttsReferenceClipName?: string;
  ttsReferenceClipBase64?: string;
  defaultHostVoiceId?: string;
  defaultHostVoiceByEngine?: Partial<Record<TtsEngine, string>>;
  ytDlpLocalBridgeUrl: string;
  preferredHardware: HardwareProfile;
}
