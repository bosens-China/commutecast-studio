import type { WSContext } from 'hono/ws';
import type {
  DownloadProgressEvent,
  DownloadStatusSnapshot,
  LocalRuntimeLogEntry,
  LocalRuntimeStatusResponse,
} from './p0p1Types.ts';
import type {
  DoctorReport,
  EpisodeRecord,
  InstallLogEntry,
  InstallTaskSnapshot,
  QueueStateResponse,
  SourceProjectDetail,
  UsageOperation,
  UsageRecord,
  WsEventType,
  WsServerEvent,
} from './types.ts';

class WsHub {
  private readonly clients = new Set<WSContext>();

  addClient(ws: WSContext): void {
    this.clients.add(ws);
  }

  removeClient(ws: WSContext): void {
    this.clients.delete(ws);
  }

  broadcast(type: WsEventType, payload: Record<string, unknown>, jobId?: string): void {
    const event: WsServerEvent = {
      type,
      ...(jobId ? { jobId } : {}),
      timestamp: Date.now(),
      payload,
    };
    const serialized = JSON.stringify(event);
    for (const client of this.clients) {
      try {
        client.send(serialized);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  emitProgress(
    jobId: string,
    payload: {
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
      downloadedBytes?: number;
      totalBytes?: number;
      speedBytesPerSec?: number;
    }
  ): void {
    this.broadcast('job:progress', payload, jobId);
  }

  emitChunk(
    jobId: string,
    payload: {
      chunkIndex: number;
      totalChunks: number;
      startSec: number;
      endSec: number;
      text: string;
      timestampedText: string;
      charCount: number;
    }
  ): void {
    this.broadcast('job:chunk', payload, jobId);
  }

  emitComplete(
    jobId: string,
    payload: {
      jobId: string;
      kind: 'youtube' | 'audio' | 'script';
      charCount?: number;
      windowCount?: number;
      elapsedMs?: number;
      message?: string;
    }
  ): void {
    this.broadcast('job:complete', payload, jobId);
  }

  emitError(
    jobId: string | undefined,
    payload: { message: string; code?: string; recoverable?: boolean }
  ): void {
    this.broadcast('job:error', payload, jobId);
  }

  emitDoctorStatus(report: DoctorReport): void {
    this.broadcast('doctor:status', report as unknown as Record<string, unknown>);
  }

  emitEpisodeCreated(episode: EpisodeRecord): void {
    this.broadcast('episode:created', episode as unknown as Record<string, unknown>);
  }

  emitProjectUpdated(project: SourceProjectDetail): void {
    this.broadcast('project:updated', project as unknown as Record<string, unknown>);
  }

  emitQueueUpdated(state: QueueStateResponse): void {
    this.broadcast('queue:updated', state as unknown as Record<string, unknown>);
  }

  emitInstallLog(entry: InstallLogEntry): void {
    this.broadcast('install:log', entry as unknown as Record<string, unknown>, entry.taskId);
  }

  emitInstallStatus(snapshot: InstallTaskSnapshot & { doctorReport?: DoctorReport }): void {
    this.broadcast(
      'install:status',
      snapshot as unknown as Record<string, unknown>,
      snapshot.taskId
    );
  }

  emitUsageFailover(payload: {
    fromTier: 'free';
    toTier: 'paid';
    model: string;
    operation: UsageOperation;
    reason: string;
    jobId?: string;
  }): void {
    this.broadcast('usage:failover', payload as unknown as Record<string, unknown>, payload.jobId);
  }

  emitUsageRecorded(record: UsageRecord): void {
    this.broadcast('usage:recorded', record as unknown as Record<string, unknown>, record.jobId);
  }

  emitDownloadProgress(event: DownloadProgressEvent): void {
    this.broadcast('download:progress', event as unknown as Record<string, unknown>, event.taskId);
  }

  emitDownloadStatus(snapshot: DownloadStatusSnapshot): void {
    this.broadcast(
      'download:status',
      snapshot as unknown as Record<string, unknown>,
      snapshot.taskId
    );
  }

  emitRuntimeStatus(status: LocalRuntimeStatusResponse): void {
    this.broadcast('runtime:status', status as unknown as Record<string, unknown>);
  }

  emitRuntimeLog(entry: LocalRuntimeLogEntry): void {
    this.broadcast('runtime:log', entry as unknown as Record<string, unknown>);
  }
}

export const wsHub = new WsHub();
