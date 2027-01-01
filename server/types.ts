export type EngineMode = 'cloud' | 'local';
export type TtsEngine = 'local' | 'gemini';
export type TextLlmProvider = 'gemini' | 'qwen' | 'chatgpt-plan' | 'openai-compat';
export type UsageProvider = 'gemini' | 'local' | 'qwen' | 'chatgpt-plan' | 'openai-compat';
export type GeminiKeyPolicy = 'free-first-fallback-paid' | 'free-only' | 'paid-first';
export type UsageRange = 'today' | 'month' | 'all';
export type UsageOperation = 'asr' | 'rewrite' | 'tts' | 'voicedesign' | 'voiceclone';
export type KeyTestProvider = 'gemini-free' | 'gemini-paid';
type WorkflowProfile = 'hybrid-local' | 'local-only' | 'cloud-full' | 'custom';
export type ChapterTargetMinutes = 10 | 20 | 30 | 45 | 60;
type HardwareProfile = 'm1-pro' | 'rx-7700xt';
export type CookiesBrowser = 'none' | 'chrome' | 'safari' | 'edge' | 'firefox' | 'arc';
export type PodcastMode = 'auto' | 'solo' | 'dual' | 'multi';
export type GeminiRewriteModel = 'gemini-4-helium';

type VoiceCastingIssueCode =
  | 'DUPLICATE_VOICE_BINDING'
  | 'UNRESOLVED_CUSTOM_VOICE'
  | 'INSUFFICIENT_LOCAL_VOICES';

export interface VoiceCastingIssue {
  code: VoiceCastingIssueCode;
  speakers: string[];
  voiceId?: string;
  message: string;
}

export interface VoiceCastingValidationResult {
  ok: boolean;
  requiredSpeakerCount: number;
  uniqueVoiceCount: number;
  issues: VoiceCastingIssue[];
}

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
  preferredHardware: HardwareProfile;
  defaultWindowMinutes: number;
  defaultChapterTargetMinutes: ChapterTargetMinutes;
  defaultHostVoiceId?: string;
  defaultHostVoiceByEngine?: Partial<Record<TtsEngine, string>>;
  listenerProfile?: string;
  setupCompleted: boolean;
  workflowProfile: WorkflowProfile;
  defaultCookiesBrowser: CookiesBrowser;
  cacheRetentionDays: number;
  geminiKeyPolicy: GeminiKeyPolicy;
  monthlyBudgetCny: number;
  enableSearchGrounding?: boolean;
  textLlmProvider: TextLlmProvider;
  qwenBaseUrl: string;
  qwenModel: string;
  qwenApiKey?: string;
  chatgptPlanModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  openaiApiKey?: string;
  geminiApiKey?: string;
  geminiFreeApiKey?: string;
  geminiPaidApiKey?: string;
}

export interface PublicConfig extends Omit<
  AppConfig,
  'geminiApiKey' | 'geminiFreeApiKey' | 'geminiPaidApiKey' | 'qwenApiKey' | 'openaiApiKey'
> {
  hasGeminiApiKey: boolean;
  hasGeminiFreeKey: boolean;
  hasGeminiPaidKey: boolean;
  hasQwenApiKey: boolean;
  qwenApiKeyMasked: string;
  hasOpenaiApiKey: boolean;
  openaiApiKeyMasked: string;
  chatgptPlanConnected: boolean;
  chatgptPlanSignedInOnly: boolean;
  chatgptPlanEmail?: string;
  chatgptPlanAccountLabel?: string;
  hasTextLlmApiKey: boolean;
  geminiKeySource: 'env' | 'config' | 'none';
  geminiFreeKeySource: 'env' | 'config' | 'none';
  geminiPaidKeySource: 'env' | 'config' | 'none';
  geminiApiKeyMasked: string;
  geminiFreeKeyMasked: string;
  geminiPaidKeyMasked: string;
}

export interface UsageRecord {
  id: string;
  timestamp: number;
  provider: UsageProvider;
  keyTier: 'free' | 'paid' | 'local';
  operation: UsageOperation;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  audioDurationSec?: number;
  searchUsed?: boolean;
  failoverFromFree?: boolean;
  estimatedCostUsd: number;
  estimatedCostCny: number;
  savedCostCny: number;
  status: 'ok' | 'error';
  jobId?: string;
}

export type InstallTarget = 'yt-dlp' | 'ffmpeg' | 'python3' | 'mlx-audio' | 'local-tts';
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
  phase?: string;
  progressPct?: number;
  latestLine?: string;
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  exitCode?: number | null;
  error?: string;
}

type DoctorCheckId =
  | 'ffmpeg'
  | 'yt-dlp'
  | 'python3'
  | 'mlx-audio'
  | 'local-asr'
  | 'local-tts'
  | 'disk-cache'
  | 'disk-output';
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
  runtimeAction?: 'start-tts' | 'start-asr';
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
  | 'job:progress'
  | 'job:chunk'
  | 'job:complete'
  | 'job:error'
  | 'doctor:status'
  | 'episode:created'
  | 'project:updated'
  | 'queue:updated'
  | 'install:log'
  | 'install:status'
  | 'usage:failover'
  | 'usage:recorded'
  | 'download:progress'
  | 'download:status'
  | 'runtime:status'
  | 'runtime:log'
  | 'chatgpt:auth';

export interface WsServerEvent {
  type: WsEventType;
  jobId?: string;
  timestamp: number;
  payload: Record<string, unknown>;
}

export type ProjectStatus = 'extracting' | 'planning' | 'ready' | 'failed';
export type ChapterStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed';

export interface ProjectChapter {
  id: string;
  projectId: string;
  chapterIndex: number;
  title: string;
  startSec: number;
  endSec: number;
  timeRange: string;
  summary?: string;
  outline: string[];
  suggestedMode?: PodcastMode;
  estimatedMinutes?: number;
  recommendedMinutes?: number;
  densityReason?: string;
  status: ChapterStatus;
  episodeId?: string;
  queueTaskId?: string;
  errorMessage?: string;
  draftScriptJson?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SourceProjectSummary {
  id: string;
  sourceType: 'youtube' | 'audio' | 'text';
  sourceUrl: string;
  videoId?: string;
  sourceJobId: string;
  title: string;
  originalTitle?: string;
  author?: string;
  description?: string;
  coverPath?: string;
  coverUrl?: string;
  durationSec: number;
  charCount: number;
  language?: string;
  status: ProjectStatus;
  targetChapterMinutes?: ChapterTargetMinutes;
  errorMessage?: string;
  chapterCount: number;
  completedChapterCount: number;
  queuedChapterCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SourceProjectDetail extends SourceProjectSummary {
  chapters: ProjectChapter[];
}

export type {
  AudioChunkPlan,
  AudioChunkResult,
  CaptionTrackInfo,
  EphemeralVoiceClip,
  EpisodeRecord,
  JobManifest,
  LocalFallbackLevel,
  LocalTtsCapabilities,
  PresetVoiceOption,
  QueuePriority,
  QueueStateResponse,
  QueueTask,
  ScriptSegment,
  SilenceInterval,
  SpeakerBinding,
  SpeakerVoiceInput,
  TranscriptLine,
  TranscriptWindow,
  VideoMeta,
  VoiceProfile,
  VoiceSource,
} from './mediaTypes.ts';
