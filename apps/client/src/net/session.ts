import { contentHash } from '@nearshore/content';
import {
  encodeClientMessage,
  parseServerMessage,
  PROTOCOL_VERSION,
  type ServerMessage,
  type WireInput,
  type WirePlayer,
} from '@nearshore/shared';

type Welcome = Extract<ServerMessage, { t: 'welcome' }>;
type Snap = Extract<ServerMessage, { t: 'snap' }>;

/** Inputs are sent in small batches, this often. */
const SEND_INTERVAL_MS = 50;
const PING_INTERVAL_MS = 2000;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 8000;

export interface SessionEvents {
  /** First welcome, and every welcome after a reconnect. */
  onWelcome(welcome: Welcome, reconnect: boolean): void;
  onSnapshot(snap: Snap): void;
  /** Connection state for the HUD. */
  onStatus(status: 'connecting' | 'online' | 'reconnecting', detail?: string): void;
  /** The server refused us (version mismatch, full); no retry. */
  onRejected(message: string): void;
}

/** A stable id per browser tab, so a reload or reconnect reclaims the same seat. */
function clientId(): string {
  const key = 'nearshore.clientId';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

/** ws(s):// URL of a named dev match on the server. */
export function matchSocketUrl(serverUrl: string, match: string): string {
  const url = new URL(`/match/${encodeURIComponent(match)}/ws`, serverUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

/**
 * The match connection (§7.3–7.5): handshake with protocol and content
 * hash, NTP-style clock sync, batched inputs, and automatic reconnect with
 * exponential backoff and jitter. The server stays the only truth.
 */
export function createSession(url: string, name: string, events: SessionEvents) {
  const id = clientId();
  let ws: WebSocket | null = null;
  let welcomed = false;
  let everWelcomed = false;
  let rejected = false;
  let attempts = 0;
  let outbox: WireInput[] = [];
  let pingId = 0;
  /** server time ≈ Date.now() + offset; from the lowest-RTT ping seen recently. */
  let offset = 0;
  let bestRtt = Infinity;
  let rtt = 0;
  let timers: ReturnType<typeof setInterval>[] = [];

  const send = (msg: Parameters<typeof encodeClientMessage>[0]) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(encodeClientMessage(msg));
  };

  const flush = () => {
    if (!welcomed || outbox.length === 0) return;
    send({ t: 'input', inputs: outbox });
    outbox = [];
  };

  const ping = () => send({ t: 'ping', id: ++pingId, clientTime: Date.now() });

  const connect = () => {
    events.onStatus(everWelcomed ? 'reconnecting' : 'connecting');
    const socket = new WebSocket(url);
    ws = socket;
    socket.onopen = () => {
      socket.send(encodeClientMessage({ t: 'hello', protocol: PROTOCOL_VERSION, contentHash, clientId: id, name }));
      ping();
    };
    socket.onmessage = (event) => {
      const msg = typeof event.data === 'string' ? parseServerMessage(event.data) : null;
      if (!msg) return;
      switch (msg.t) {
        case 'welcome': {
          const reconnect = everWelcomed;
          welcomed = true;
          everWelcomed = true;
          attempts = 0;
          outbox = [];
          // Rough clock until the first pong arrives.
          if (bestRtt === Infinity) offset = msg.serverTime - Date.now();
          events.onWelcome(msg, reconnect);
          events.onStatus('online');
          break;
        }
        case 'snap':
          events.onSnapshot(msg);
          break;
        case 'pong': {
          const now = Date.now();
          rtt = now - msg.clientTime;
          // Decay the best RTT slowly so the clock can follow route changes.
          bestRtt = Math.min(bestRtt * 1.05, rtt);
          if (rtt <= bestRtt) offset = msg.serverTime - (msg.clientTime + rtt / 2);
          break;
        }
        case 'reject':
          rejected = true;
          events.onRejected(msg.message);
          break;
      }
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      welcomed = false;
      ws = null;
      if (rejected) return;
      attempts++;
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (attempts - 1)) * (0.5 + Math.random() * 0.5);
      events.onStatus('reconnecting', `retrying in ${(delay / 1000).toFixed(1)} s`);
      setTimeout(connect, delay);
    };
  };

  connect();
  timers = [setInterval(flush, SEND_INTERVAL_MS), setInterval(ping, PING_INTERVAL_MS)];

  return {
    clientId: id,
    /** Queues one movement step for the server. */
    sendInput(input: WireInput) {
      if (welcomed) outbox.push(input);
    },
    /** Server epoch ms, now. */
    serverNow(): number {
      return Date.now() + offset;
    },
    get rtt(): number {
      return rtt;
    },
    get online(): boolean {
      return welcomed;
    },
    close() {
      rejected = true;
      for (const t of timers) clearInterval(t);
      ws?.close();
    },
  };
}

export type Session = ReturnType<typeof createSession>;
export type { Welcome, Snap, WirePlayer };
