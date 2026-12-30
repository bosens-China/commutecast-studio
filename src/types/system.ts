import type {
  ChapterTargetMinutes,
  CookiesBrowser,
  GeminiKeyPolicy,
  HardwareProfile,
  TtsEngine,
  WorkflowProfile,
} from './workflow';

type EngineMode = 'cloud' | 'local';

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

type WsEventType =
  | 'job:progress'
  | 'job:chunk'
  | 'job:complete'
  | 'job:error'
  | 'doctor:status'
  | 'queue:updated'
  | 'episode:created'
  | 'project:updated'
  | 'install:log'
  | 'install:status'
  | 'usage:recorded'
  | 'usage:failover'
  | 'download:progress'
  | 'download:status'
  | 'runtime:status'
  | 'runtime:log';

export interface WsEventMessage {
  type: WsEventType;
  jobId?: string;
  timestamp?: number;
  payload: Record<string, unknown>;
}

type DoctorCheckStatus = 'ok' | 'warn' | 'missing' | 'error';

export type InstallTarget = 'yt-dlp' | 'ffmpeg' | 'python3' | 'mlx-audio' | 'local-tts';
export type InstallMirror = 'official' | 'china';

export interface DoctorCheckItem {
  id:
    | 'ffmpeg'
    | 'yt-dlp'
    | 'python3'
    | 'mlx-audio'
    | 'local-asr'
    | 'local-tts'
    | 'disk-cache'
    | 'disk-output';
  label: string;
  status: DoctorCheckStatus;
  version?: string;
  detail: string;
  requiredFor: string;
  installTarget?: InstallTarget;
  runtimeAction?: 'start-tts' | 'start-asr';
  installCommands?: {
    macos?: string;
    windows?: string;
    linux?: string;
  };
}

export interface InstallPlan {
  target: InstallTarget;
  mirror: InstallMirror;
  commandDisplay: string;
  binary: string;
  args: string[];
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
  mirror?: InstallMirror;
  commandDisplay?: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  phase?: string;
  progressPct?: number;
  latestLine?: string;
  startedAt?: number;
  endedAt?: number;
  exitCode?: number | null;
  elapsedMs: number;
  error?: string;
  doctorReport?: DoctorReport;
}

export interface DoctorReport {
  ok: boolean;
  platform: string;
  checkedAt: number;
  diskFreeBytes: number;
  outputDir: string;
  jobsDir: string;
  checks: DoctorCheckItem[];
}

export interface PublicConfig {
  host: string;
  port: number;
  outputDir: string;
  asrMode: EngineMode;
  asrLocalBaseUrl: string;
  asrLocalModel: string;
  ttsEngine?: TtsEngine;
  ttsMode: EngineMode;
  ttsLocalBaseUrl: string;
  ttsLocalModel: string;
  defaultHostVoiceId?: string;
  preferredHardware: HardwareProfile;
  defaultWindowMinutes: number;
  defaultChapterTargetMinutes?: ChapterTargetMinutes;
  listenerProfile?: string;
  defaultCookiesBrowser: CookiesBrowser;
  setupCompleted?: boolean;
  workflowProfile?: WorkflowProfile;
  cacheRetentionDays: number;
  hasGeminiApiKey: boolean;
  hasGeminiFreeKey?: boolean;
  geminiFreeKeySource?: 'env' | 'config' | 'none';
  geminiFreeKeyMasked?: string;
  hasGeminiPaidKey?: boolean;
  geminiPaidKeySource?: 'env' | 'config' | 'none';
  geminiPaidKeyMasked?: string;
  geminiKeyPolicy?: GeminiKeyPolicy;
  monthlyBudgetCny?: number;
  enableSearchGrounding?: boolean;
  geminiKeySource: 'env' | 'config' | 'none';
  geminiApiKeyMasked: string;
}

export type UsageRange = 'today' | 'month' | 'all';

interface UsageRecord {
  id: string;
  timestamp: number;
  provider: 'gemini' | 'local';
  keyTier: 'free' | 'paid' | 'local';
  operation: 'asr' | 'rewrite' | 'tts' | 'voicedesign' | 'voiceclone';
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

export interface UsageSummary {
  range: UsageRange;
  totalCalls: number;
  freeCalls: number;
  paidCalls: number;
  localCalls: number;
  failoverCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedTokens?: number;
  cacheSavedCostCny?: number;
  totalAudioMinutes: number;
  estimatedCostCny: number;
  estimatedCostUsd: number;
  savedCostCny: number;
  monthCostCny: number;
  monthlyBudgetCny: number;
  budgetExceeded: boolean;
  byModel: Array<{
    model: string;
    provider: 'gemini' | 'local';
    calls: number;
    freeCalls: number;
    paidCalls: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens?: number;
    audioMinutes: number;
    estimatedCostCny: number;
    savedCostCny: number;
  }>;
  byOperation?: Array<{
    operation: UsageRecord['operation'];
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    totalTokens: number;
    estimatedCostCny: number;
    savedCostCny: number;
  }>;
  timeSeries?: Array<{
    key: string;
    label: string;
    calls: number;
    uncachedInputTokens: number;
    cachedTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostCny: number;
    savedCostCny: number;
  }>;
  recentRecords: UsageRecord[];
}

export interface UsageFailoverEvent {
  fromTier: 'free';
  toTier: 'paid';
  model: string;
  operation: string;
  reason: string;
  jobId?: string;
}

export type ModelMirror = 'modelscope' | 'hf-mirror' | 'official';

export interface RecommendedModel {
  id: string;
  label: string;
  role: 'tts' | 'asr';
  hardware: HardwareProfile;
  sizeLabel: string;
  note: string;
  cached: boolean;
  cachedBytes: number;
}

export interface DownloadProgressPayload {
  taskId?: string;
  kind: 'model' | 'yt-dlp';
  targetId: string;
  currentFile?: string;
  percent: number;
  downloadedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
  status?: 'running' | 'completed' | 'stalled' | 'failed' | 'cancelled';
  error?: string;
  stallReason?: string;
  elapsedMs?: number;
}

export interface LocalServiceRuntime {
  role: 'asr' | 'tts';
  port: number;
  baseUrl: string;
  status: 'stopped' | 'starting' | 'running' | 'error';
  managedByApp: boolean;
  pid?: number;
  mirror?: ModelMirror;
  startedAt?: number;
  lastError?: string;
  recentLogs: RuntimeLogEntry[];
}

export interface LocalRuntimeStatusResponse {
  asr: LocalServiceRuntime;
  tts: LocalServiceRuntime;
  bothRunningWarning: boolean;
  installed: boolean;
  ttsInstalled?: boolean;
  asrInstalled?: boolean;
  backend?: 'mlx-audio' | 'qwen-tts-local';
  platform?: string;
  binaryPath?: string;
}

export interface RuntimeLogEntry {
  role: 'asr' | 'tts';
  stream: 'stdout' | 'stderr' | 'system';
  line: string;
  timestamp: number;
}

export interface JobProgressPayload {
  stage:
    | 'extracting'
    | 'downloading'
    | 'splitting'
    | 'transcribing'
    | 'rewriting'
    | 'synthesizing'
    | 'retrying';
  progressPct: number;
  message: string;
  currentChunk?: number;
  totalChunks?: number;
  retryInMs?: number;
}

export interface JobChunkPayload {
  chunkIndex: number;
  totalChunks: number;
  startSec: number;
  endSec: number;
  text: string;
  timestampedText: string;
  charCount: number;
}
