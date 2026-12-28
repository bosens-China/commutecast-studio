/**
 * Reusable progress stall watchdog.
 * Never times out as long as downloaded bytes advance (speed > 0).
 * Only triggers `onStall` when 0 new bytes arrive for `stallTimeoutMs` (default 30,000 ms).
 */
export interface StallWatchdogOptions {
  stallTimeoutMs?: number;
  checkIntervalMs?: number;
  onStall: (info: { stalledForMs: number; lastProgressBytes: number }) => void;
}

export class StallWatchdog {
  private readonly stallTimeoutMs: number;
  private readonly checkIntervalMs: number;
  private readonly onStall: StallWatchdogOptions['onStall'];
  private lastProgressBytes = 0;
  private lastProgressAt = Date.now();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stalled = false;
  private stopped = false;

  constructor(options: StallWatchdogOptions) {
    this.stallTimeoutMs = Math.max(50, options.stallTimeoutMs ?? 30_000);
    this.checkIntervalMs = Math.max(
      20,
      options.checkIntervalMs ?? Math.min(1000, Math.floor(this.stallTimeoutMs / 4))
    );
    this.onStall = options.onStall;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.lastProgressAt = Date.now();
    this.timer = setInterval(() => this.checkNow(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  /**
   * Records observed byte progress. Advances the watchdog timestamp whenever `bytes > lastProgressBytes`,
   * or when `forceHeartbeat` is explicitly true (e.g. metadata phase before bytes start flowing).
   */
  reportProgress(bytes: number, forceHeartbeat = false): void {
    if (this.stopped || this.stalled) return;
    if (bytes > this.lastProgressBytes) {
      this.lastProgressBytes = bytes;
      this.lastProgressAt = Date.now();
    } else if (forceHeartbeat) {
      this.lastProgressAt = Date.now();
    }
  }

  get isStalled(): boolean {
    return this.stalled;
  }

  get bytes(): number {
    return this.lastProgressBytes;
  }

  checkNow(now: number = Date.now()): boolean {
    if (this.stopped || this.stalled) return this.stalled;
    const silentMs = now - this.lastProgressAt;
    if (silentMs >= this.stallTimeoutMs) {
      this.stalled = true;
      this.stop();
      this.onStall({ stalledForMs: silentMs, lastProgressBytes: this.lastProgressBytes });
      return true;
    }
    return false;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export class DownloadStalledError extends Error {
  readonly code = 'DOWNLOAD_STALLED';
  readonly downloadedBytes: number;
  readonly stalledForMs: number;

  constructor(message: string, downloadedBytes: number, stalledForMs: number) {
    super(message);
    this.name = 'DownloadStalledError';
    this.downloadedBytes = downloadedBytes;
    this.stalledForMs = stalledForMs;
  }
}
