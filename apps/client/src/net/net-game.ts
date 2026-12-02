import type { CharacterInput, CharacterState } from '@nearshore/sim';
import type { WirePlayer } from '@nearshore/shared';
import type { PlayerController } from '../player/controller.ts';
import { createSession, type Session, type SessionEvents, type Snap, type Welcome } from './session.ts';

/** Remote players are drawn this far in the past, so there are snapshots on both sides (§7.4). */
export const INTERPOLATION_DELAY_MS = 100;
/** Snapshots kept per remote player. */
const BUFFER = 30;

export interface RemotePlayer {
  seat: number;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  mode: WirePlayer['mode'];
  online: boolean;
}

const toState = (p: WirePlayer): CharacterState => ({
  x: p.x,
  y: p.y,
  z: p.z,
  vx: p.vx,
  vy: p.vy,
  vz: p.vz,
  grounded: p.grounded,
  mode: p.mode,
});

/** Shortest-way angle blend. */
function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Online play on top of the session: client-side prediction with server
 * reconciliation for the local player, and interpolation for everyone else
 * (§7.4). Snapshots are queued as they arrive and applied once per frame.
 */
export async function joinMatch(
  url: string,
  name: string,
  status: (text: string | null, warn?: boolean) => void,
): Promise<NetGame> {
  let resolveFirst!: (w: Welcome) => void;
  let rejectFirst!: (e: Error) => void;
  const first = new Promise<Welcome>((resolve, reject) => {
    resolveFirst = resolve;
    rejectFirst = reject;
  });
  let game: NetGame | null = null;
  const early: Snap[] = [];

  const events: SessionEvents = {
    onWelcome(welcome, reconnect) {
      if (!game) resolveFirst(welcome);
      else game.welcome(welcome, reconnect);
    },
    onSnapshot(snap) {
      if (game) game.snapshot(snap);
      else early.push(snap);
    },
    onStatus(s, detail) {
      status(s === 'online' ? null : s === 'connecting' ? 'Connecting…' : `Connection lost · ${detail ?? 'reconnecting'}`, s === 'reconnecting');
    },
    onRejected(message) {
      rejectFirst(new Error(message));
      status(message, true);
    },
  };
  const session = createSession(url, name, events);
  const welcome = await first;
  game = createNetGame(session, welcome);
  for (const snap of early) game.snapshot(snap);
  return game;
}

function createNetGame(session: Session, firstWelcome: Welcome) {
  let seat = firstWelcome.seat;
  let seq = firstWelcome.ack;
  let pending: { seq: number; input: CharacterInput }[] = [];
  let latest: Snap | null = null;
  let resync: CharacterState | null = null;
  const buffers = new Map<number, { t: number; p: WirePlayer }[]>();
  let lastTick = -1;

  const me = (players: readonly WirePlayer[]) => players.find((p) => p.seat === seat);

  return {
    session,
    get seat() {
      return seat;
    },
    /** The match as of joining. */
    first: firstWelcome,
    /** Where the server put us (spawn, or where we were before a reload). */
    spawnState(): { state: CharacterState; yaw: number } | null {
      const p = me(firstWelcome.players);
      return p ? { state: toState(p), yaw: p.yaw } : null;
    },

    welcome(w: Welcome, _reconnect: boolean) {
      seat = w.seat;
      seq = Math.max(seq, w.ack);
      // Inputs in flight when the socket died are gone: start over from the server's state.
      pending = [];
      const p = me(w.players);
      if (p) resync = toState(p);
    },

    snapshot(snap: Snap) {
      if (snap.tick <= lastTick) return;
      lastTick = snap.tick;
      latest = snap;
      for (const p of snap.players) {
        if (p.seat === seat) continue;
        const list = buffers.get(p.seat) ?? [];
        list.push({ t: snap.serverTime, p });
        if (list.length > BUFFER) list.shift();
        buffers.set(p.seat, list);
      }
      for (const s of buffers.keys()) if (!snap.players.some((p) => p.seat === s)) buffers.delete(s);
    },

    /** Records one predicted step and queues it for the server. */
    recordInput(input: CharacterInput, pitch: number) {
      seq++;
      pending.push({ seq, input });
      if (pending.length > 600) pending.shift();
      session.sendInput({ s: seq, mx: input.mx, my: input.my, yaw: input.yaw, pitch, sprint: input.sprint, jump: input.jump });
    },

    /** Applies the newest server state to the local player: drop acknowledged inputs, replay the rest. */
    reconcile(player: PlayerController) {
      if (resync) {
        player.reconcile(resync, []);
        resync = null;
      }
      const snap = latest;
      latest = null;
      if (!snap) return;
      pending = pending.filter((p) => p.seq > snap.ack);
      const mine = me(snap.players);
      if (mine) player.reconcile(toState(mine), pending.map((p) => p.input));
    },

    /** Everyone else, interpolated at `renderTime` (server ms). */
    *remotes(renderTime: number): Generator<RemotePlayer> {
      for (const [s, list] of buffers) {
        if (list.length === 0) continue;
        let a = list[0]!;
        let b = a;
        for (const entry of list) {
          if (entry.t <= renderTime) a = entry;
          if (entry.t >= renderTime) {
            b = entry;
            break;
          }
          b = entry;
        }
        const t = b.t > a.t ? Math.min(1, Math.max(0, (renderTime - a.t) / (b.t - a.t))) : 1;
        yield {
          seat: s,
          name: b.p.name,
          x: a.p.x + (b.p.x - a.p.x) * t,
          y: a.p.y + (b.p.y - a.p.y) * t,
          z: a.p.z + (b.p.z - a.p.z) * t,
          yaw: lerpAngle(a.p.yaw, b.p.yaw, t),
          pitch: a.p.pitch + (b.p.pitch - a.p.pitch) * t,
          mode: b.p.mode,
          online: b.p.online,
        };
      }
    },

    get pendingInputs() {
      return pending.length;
    },
  };
}

export type NetGame = ReturnType<typeof createNetGame>;
