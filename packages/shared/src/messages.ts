/**
 * Match WebSocket messages (§7.3 step 5–7, §7.4). JSON for now; everything
 * goes through `encode*` / `parse*` so the wire format can become binary
 * without touching game code. Parsers validate shape and size: the server
 * never trusts what a client sends (§7.6).
 */

export type WireMoveMode = 'walk' | 'sprint' | 'swim';

/** One fixed step (1/60 s) of player intent. */
export interface WireInput {
  /** Sequence number, increasing by one per step. */
  s: number;
  mx: number;
  my: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  jump: boolean;
}

/** A player as the server sees it. */
export interface WirePlayer {
  seat: number;
  name: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
  mode: WireMoveMode;
  /** Connected right now (a dropped player's avatar stays for a grace period). */
  online: boolean;
}

export type ClientMessage =
  | { t: 'hello'; protocol: number; contentHash: string; clientId: string; name: string }
  | { t: 'input'; inputs: WireInput[] }
  | { t: 'ping'; id: number; clientTime: number };

export type RejectReason = 'protocol' | 'content' | 'full' | 'bad_hello';

export type ServerMessage =
  | {
      t: 'welcome';
      seat: number;
      seed: number;
      /** Server epoch ms the match clock started. */
      startedAt: number;
      serverTime: number;
      /** Last input sequence the server has applied for this client (inputs resume after it). */
      ack: number;
      players: WirePlayer[];
    }
  | { t: 'reject'; reason: RejectReason; message: string }
  | { t: 'snap'; tick: number; serverTime: number; ack: number; players: WirePlayer[] }
  | { t: 'pong'; id: number; clientTime: number; serverTime: number };

/** Largest message a client may send, bytes. */
export const MAX_CLIENT_MESSAGE = 8 * 1024;
/** Most inputs in one message (about a second's worth). */
export const MAX_INPUTS_PER_MESSAGE = 64;
export const MAX_NAME_LENGTH = 24;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseInput(v: unknown): WireInput | null {
  if (!isObj(v)) return null;
  const { s, mx, my, yaw, pitch, sprint, jump } = v;
  if (!isNum(s) || !Number.isInteger(s) || s < 0) return null;
  if (!isNum(mx) || !isNum(my) || !isNum(yaw) || !isNum(pitch)) return null;
  if (typeof sprint !== 'boolean' || typeof jump !== 'boolean') return null;
  return { s, mx, my, yaw, pitch, sprint, jump };
}

/** Parses and validates a client message; null if it's malformed or too big. */
export function parseClientMessage(raw: string | ArrayBuffer): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_CLIENT_MESSAGE) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  switch (v.t) {
    case 'hello': {
      const { protocol, contentHash, clientId, name } = v;
      if (!isNum(protocol) || typeof contentHash !== 'string' || contentHash.length > 128) return null;
      if (typeof clientId !== 'string' || !/^[\w-]{8,64}$/.test(clientId)) return null;
      if (typeof name !== 'string') return null;
      return { t: 'hello', protocol, contentHash, clientId, name: name.trim().slice(0, MAX_NAME_LENGTH) || 'Stranger' };
    }
    case 'input': {
      if (!Array.isArray(v.inputs) || v.inputs.length > MAX_INPUTS_PER_MESSAGE) return null;
      const inputs: WireInput[] = [];
      for (const i of v.inputs) {
        const input = parseInput(i);
        if (!input) return null;
        inputs.push(input);
      }
      return { t: 'input', inputs };
    }
    case 'ping':
      return isNum(v.id) && isNum(v.clientTime) ? { t: 'ping', id: v.id, clientTime: v.clientTime } : null;
    default:
      return null;
  }
}

export function encodeClientMessage(m: ClientMessage): string {
  return JSON.stringify(m);
}

/** Rounds floats so snapshots stay small (mm and mrad are plenty). */
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function encodeServerMessage(m: ServerMessage): string {
  if (m.t === 'snap' || m.t === 'welcome') {
    return JSON.stringify({
      ...m,
      players: m.players.map((p) => ({
        ...p,
        x: r3(p.x),
        y: r3(p.y),
        z: r3(p.z),
        vx: r3(p.vx),
        vy: r3(p.vy),
        vz: r3(p.vz),
        yaw: r3(p.yaw),
        pitch: r3(p.pitch),
      })),
    });
  }
  return JSON.stringify(m);
}

/** The server is trusted, so this only checks the envelope. */
export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const v: unknown = JSON.parse(raw);
    return isObj(v) && typeof v.t === 'string' ? (v as ServerMessage) : null;
  } catch {
    return null;
  }
}
