export type EngineMode = 'cloud' | 'local';
export type TtsEngine = 'mimo' | 'local' | 'gemini';
export type GeminiKeyPolicy = 'free-first-fallback-paid' | 'free-only' | 'paid-first';
export type UsageRange = 'today' | 'month' | 'all';
export type UsageOperation = 'asr' | 'rewrite' | 'tts' | 'voicedesign' | 'voiceclone';
export type KeyTestProvider = 'gemini-free' | 'gemini-paid' | 'mimo';
type WorkflowProfile = 'hybrid-free' | 'cloud-full' | 'local-offline';
export type ChapterTargetMinutes = 10 | 20 | 30;
type HardwareProfile = 'm1-pro' | 'rx-7700xt';
export type CookiesBrowser = 'none' | 'chrome' | 'safari' | 'edge' | 'firefox' | 'arc';
export type PodcastMode = 'auto' | 'solo' | 'dual' | 'multi';
export type GeminiRewriteModel = 'gemini-3.5-flash-lite' | 'gemini-helium';

export interface AppConfig {
  host: string;
  port: number;
  outputDir: string;
  asrMode: EngineMode;
  asrLocalBaseUrl: string;
  asrLocalModel: string;
  ttsMode: EngineMode;
  ttsEngine: TtsEngine;
  ttsLocalBaseUrl: string;
  ttsLocalModel: string;
  mimoModel: string;
  mimoBaseUrl: string;
  preferredHardware: HardwareProfile;
  defaultWindowMinutes: number;
  defaultChapterTargetMinutes: ChapterTargetMinutes;
  setupCompleted: boolean;
  workflowProfile: WorkflowProfile;
  defaultCookiesBrowser: CookiesBrowser;
  cacheRetentionDays: number;
  geminiKeyPolicy: GeminiKeyPolicy;
  monthlyBudgetCny: number;
  enableSearchGrounding?: boolean;
  geminiApiKey?: string;
  geminiFreeApiKey?: string;
  geminiPaidApiKey?: string;
  mimoApiKey?: string;
}

export interface PublicConfig
  extends Omit<AppConfig, 'geminiApiKey' | 'geminiFreeApiKey' | 'geminiPaidApiKey' | 'mimoApiKey'> {
  hasGeminiApiKey: boolean;
  hasGeminiFreeKey: boolean;
  hasGeminiPaidKey: boolean;
  hasMimoApiKey: boolean;
  geminiKeySource: 'env' | 'config' | 'none';
  geminiFreeKeySource: 'env' | 'config' | 'none';
  geminiPaidKeySource: 'env' | 'config' | 'none';
  mimoKeySource: 'env' | 'config' | 'none';
  geminiApiKeyMasked: string;
  geminiFreeKeyMasked: string;
  geminiPaidKeyMasked: string;
  mimoApiKeyMasked: string;
}

export interface UsageRecord {
  id: string;
  timestamp: number;
  provider: 'gemini' | 'mimo' | 'local';
  keyTier: 'free' | 'paid' | 'local';
  operation: UsageOperation;
  model: string;
  inputTokens: number;
  outputTokens: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  failoverFromFree?: boolean;
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
  status: 'ok' | 'error';
  jobId?: string;
}

export type InstallTarget = 'yt-dlp' | 'ffmpeg' | 'mlx-audio';
export type InstallMirror = 'official' | 'china';

export interface InstallPlan {
  target: InstallTarget;
  mirror: InstallMirror;
  binary: string;
  args: string[];
  commandDisplay: string;
  note: string;
}

export interface InstallLogEntry {
  taskId: string;
  target: InstallTarget;
  stream: 'stdout' | 'stderr' | 'system';
  line: string;
  timestamp: number;
}

export interface InstallTaskSnapshot {
  taskId: string;
  target: InstallTarget;
  mirror: InstallMirror;
  commandDisplay: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  exitCode?: number | null;
  error?: string;
}

type DoctorCheckId =
  | 'ffmpeg' | 'yt-dlp' | 'python3' | 'mlx-audio'
  | 'local-asr' | 'local-tts' | 'disk-cache' | 'disk-output';
type DoctorStatus = 'ok' | 'warn' | 'missing' | 'error';

export interface DoctorInstallCommands {
  macos?: string;
  windows?: string;
  linux?: string;
}

export interface DoctorCheckItem {
  id: DoctorCheckId;
  label: string;
  status: DoctorStatus;
  version?: string;
  detail: string;
  requiredFor: 'local' | 'youtube-fallback' | 'audio-split' | 'storage';
  installTarget?: InstallTarget;
  installCommands?: DoctorInstallCommands;
}

export interface DoctorReport {
  ok: boolean;
  platform: string;
  checkedAt: number;
  checks: DoctorCheckItem[];
  diskFreeBytes: number;
  outputDir: string;
  jobsDir: string;
}

export type WsEventType =
  | 'job:progress' | 'job:chunk' | 'job:complete' | 'job:error'
  | 'doctor:status' | 'episode:created' | 'queue:updated'
  | 'install:log' | 'install:status' | 'usage:failover' | 'usage:recorded'
  | 'download:progress' | 'download:status' | 'runtime:status' | 'runtime:log';

export interface WsServerEvent {
  type: WsEventType;
  jobId?: string;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface TranscriptLine {
  startSec: number;
  text: string;
}

export interface TranscriptWindow {
  index: number;
  startSec: number;
  endSec: number;
  label: string;
  charCount: number;
  text: string;
  timestampedText: string;
}

export interface VideoMeta {
  url: string;
  videoId: string;
  title: string;
  originalTitle?: string;
  author: string;
  durationSec?: number;
  thumbnailUrl?: string;
  coverPath?: string;
  coverUrl?: string;
  description?: string;
}

export interface CaptionTrackInfo {
  languageCode: string;
  name: string;
  isAutoGenerated: boolean;
}

export interface SilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface AudioChunkPlan {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  cutBySilence: boolean;
  overlapSec: number;
}

export interface AudioChunkResult extends AudioChunkPlan {
  filePath?: string;
  text?: string;
  timestampedText?: string;
  resumed?: boolean;
}

export interface ScriptSegment {
  id: string;
  speaker: string;
  style: string;
  text: string;
  startSec?: number;
  endSec?: number;
}

export interface SpeakerVoiceInput {
  speaker: string;
  cloudVoice: string;
  style?: string;
}

export type VoiceSource = 'upload' | 'record' | 'voicedesign';

export interface VoiceProfile {
  id: string;
  name: string;
  referenceText: string;
  persona: string;
  source: VoiceSource;
  fileName: string;
  mimeType: string;
  byteSize: number;
  durationSec?: number;
  createdAt: number;
}

export interface PresetVoiceOption {
  id: string;
  label: string;
  engine: TtsEngine;
  tone: string;
  language?: string;
}

export type LocalFallbackLevel = 'presets' | 'voice-library' | 'single-default';

export interface LocalTtsCapabilities {
  reachable: boolean;
  baseUrl: string;
  model: string;
  detectedModels: string[];
  presetVoices: PresetVoiceOption[];
  supportsVoiceDesign: boolean;
  customVoiceCount: number;
  fallbackLevel: LocalFallbackLevel;
  hint: string;
}

type SpeakerBindingSource =
  | 'voice-library'
  | 'mimo-preset'
  | 'gemini-preset'
  | 'local-preset'
  | 'local-default';

export interface SpeakerBinding {
  speaker: string;
  source: SpeakerBindingSource;
  voiceId: string;
  style?: string;
}

export interface EpisodeRecord {
  id: string;
  title: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  groupId?: string;
  branchLabel?: string;
  parentEpisodeId?: string;
  sourceJobId?: string;
  speakerBindings?: SpeakerBinding[];
  sourceUrl: string;
  sourceAuthor: string;
  createdAt: number;
  durationSec: number;
  engineLabel: string;
  ttsEngine: TtsEngine;
  speakers: string[];
  outline: string[];
  segments: ScriptSegment[];
  fileName: string;
  filePath: string;
  audioMimeType: string;
  byteSize: number;
  audioUrl: string;
}

type QueueTaskKind = 'youtube' | 'audio' | 'text' | 'branch';
export type QueuePriority = 'high' | 'normal' | 'low';
type QueueTaskStatus = 'queued' | 'running' | 'completed' | 'failed';
type QueueTaskStage = 'idle' | 'extracting' | 'transcribing' | 'rewriting' | 'synthesizing' | 'done';

interface QueueBranchPayload {
  outline: string[];
  segments: ScriptSegment[];
  speakerBindings: SpeakerBinding[];
  sourceAuthor?: string;
  sourceUrl?: string;
}

export interface QueueTask {
  id: string;
  kind?: QueueTaskKind;
  url: string;
  videoId: string;
  title: string;
  originalTitle?: string;
  coverPath?: string;
  coverUrl?: string;
  groupId?: string;
  branchLabel?: string;
  parentEpisodeId?: string;
  rawInputText?: string;
  skipRewrite?: boolean;
  targetChapterMinutes?: ChapterTargetMinutes;
  branchPayload?: QueueBranchPayload;
  author?: string;
  videoDescription?: string;
  priority: QueuePriority;
  order: number;
  presetId: string;
  mode?: PodcastMode;
  customNote: string;
  ttsEngine?: TtsEngine;
  status: QueueTaskStatus;
  stage: QueueTaskStage;
  stageMessage: string;
  progressPct: number;
  attempts: number;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  errorMessage?: string;
  episodeId?: string;
  durationSec?: number;
  charCount?: number;
  attachedAudioPath?: string;
  attachedAudioName?: string;
}

export interface QueueStateResponse {
  running: boolean;
  paused: boolean;
  activeTaskId: string | null;
  tasks: QueueTask[];
}

export interface JobManifest {
  jobId: string;
  kind: 'youtube' | 'audio';
  status: 'running' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  meta: VideoMeta;
  windowMinutes: number;
  sourceEngine?: string;
  language?: string;
  selectedTrackName?: string;
  isAutoGenerated?: boolean;
  charCount: number;
  lineCount: number;
  detectedSpeakers: number;
  durationSec?: number;
  windowsCount: number;
  chunks?: AudioChunkResult[];
  silences?: SilenceInterval[];
  errorMessage?: string;
}
