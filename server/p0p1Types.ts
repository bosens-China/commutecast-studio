export type DownloadMirror = 'modelscope' | 'hf-mirror' | 'official';
export type LocalRuntimeRole = 'asr' | 'tts';
export type LocalRuntimeBackend = 'mlx-audio' | 'qwen-tts-local';

export interface RecommendedModelItem {
  id: string;
  label: string;
  role: 'tts' | 'asr';
  hardware: 'm1-pro' | 'rx-7700xt';
  sizeLabel: string;
  note: string;
  cached: boolean;
  cachedBytes: number;
}

export interface DownloadProgressEvent {
  taskId: string;
  kind: 'model' | 'yt-dlp';
  targetId: string;
  percent: number;
  downloadedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
  currentFile?: string;
  elapsedMs: number;
}

export interface DownloadStatusSnapshot {
  taskId: string;
  kind: 'model' | 'yt-dlp';
  targetId: string;
  mirror?: DownloadMirror;
  status: 'running' | 'completed' | 'stalled' | 'failed' | 'cancelled';
  percent: number;
  downloadedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
  currentFile?: string;
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  error?: string;
  stallReason?: string;
}

export interface LocalRuntimeLogEntry {
  role: LocalRuntimeRole;
  stream: 'stdout' | 'stderr' | 'system';
  line: string;
  timestamp: number;
}

export interface LocalServiceRuntime {
  role: LocalRuntimeRole;
  port: number;
  baseUrl: string;
  status: 'stopped' | 'starting' | 'running' | 'error';
  managedByApp: boolean;
  pid?: number;
  mirror?: DownloadMirror;
  startedAt?: number;
  lastError?: string;
  recentLogs: LocalRuntimeLogEntry[];
}

export interface LocalRuntimeStatusResponse {
  asr: LocalServiceRuntime;
  tts: LocalServiceRuntime;
  bothRunningWarning: boolean;
  installed: boolean;
  ttsInstalled?: boolean;
  asrInstalled?: boolean;
  backend?: LocalRuntimeBackend;
  platform?: string;
  binaryPath?: string;
}
