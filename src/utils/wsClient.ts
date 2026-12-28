import type { WsEventMessage } from '../types';

type WsConnectionState = 'connecting' | 'open' | 'closed';

type MessageHandler = (event: WsEventMessage) => void;
type StateHandler = (state: WsConnectionState) => void;

const VALID_EVENT_TYPES = new Set([
  'job:progress',
  'job:chunk',
  'job:complete',
  'job:error',
  'doctor:status',
  'queue:updated',
  'episode:created',
  'install:log',
  'install:status',
  'usage:recorded',
  'usage:failover',
  'download:progress',
  'download:status',
  'runtime:status',
  'runtime:log',
]);

function isWsEventMessage(value: unknown): value is WsEventMessage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.type !== 'string' || !VALID_EVENT_TYPES.has(candidate.type)) {
    return false;
  }
  return true;
}

function buildWsUrl(path = '/ws'): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${path}`;
}

class CommuteWsClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private manuallyClosed = false;
  private attempts = 0;
  private listeners = new Set<MessageHandler>();
  private stateListeners = new Set<StateHandler>();
  private state: WsConnectionState = 'closed';

  connect(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.manuallyClosed = false;
    this.setState('connecting');

    try {
      const ws = new WebSocket(buildWsUrl('/ws'));
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws) return;
        this.attempts = 0;
        this.setState('open');
      };

      ws.onmessage = (event) => {
        if (this.socket !== ws) return;
        try {
          const parsed: unknown = JSON.parse(String(event.data));
          if (!isWsEventMessage(parsed)) return;
          const normalized: WsEventMessage = {
            type: parsed.type,
            jobId: typeof parsed.jobId === 'string' ? parsed.jobId : undefined,
            timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
            payload: parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : {},
          };
          for (const listener of this.listeners) {
            listener(normalized);
          }
        } catch {
          // Ignore malformed non-JSON messages
        }
      };

      ws.onclose = () => {
        if (this.socket !== ws) return;
        this.socket = null;
        this.setState('closed');
        if (!this.manuallyClosed) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        if (this.socket !== ws) return;
        ws.close();
      };
    } catch {
      this.setState('closed');
      if (!this.manuallyClosed) {
        this.scheduleReconnect();
      }
    }
  }

  disconnect(): void {
    this.manuallyClosed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.close();
    }
    this.setState('closed');
  }

  subscribe(handler: MessageHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  subscribeState(handler: StateHandler): () => void {
    this.stateListeners.add(handler);
    handler(this.state);
    return () => {
      this.stateListeners.delete(handler);
    };
  }

  getState(): WsConnectionState {
    return this.state;
  }

  private setState(next: WsConnectionState): void {
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delayMs = Math.min(15000, 1000 * Math.pow(1.6, this.attempts));
    this.attempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed) {
        this.connect();
      }
    }, delayMs);
  }
}

export const sharedWsClient = new CommuteWsClient();
