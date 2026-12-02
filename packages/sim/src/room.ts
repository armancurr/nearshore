import { MAX_PLAYERS_PER_MATCH, SIM_TICK_HZ, type WireInput, type WirePlayer } from '@nearshore/shared';
import { CHARACTER_STEP, createCharacter, stepCharacter, type CharacterState } from './character.ts';
import { spawnFor, type MatchWorld } from './match-world.ts';

/**
 * The authoritative match room (§7.4): seats, each player's queued inputs,
 * and the fixed-rate step that moves everyone. No sockets or timers here:
 * the Match Durable Object feeds it messages and calls `tick()` at 20 Hz, so
 * the same rules run in unit tests, bots and (if ever needed) another host.
 */

/** Input steps per server tick (60 Hz movement on a 20 Hz tick). */
export const STEPS_PER_TICK = Math.round(1 / CHARACTER_STEP / SIM_TICK_HZ);
/** Most steps a player may catch up in one tick after a lag burst. */
const MAX_BUDGET = STEPS_PER_TICK * 4;
/** Inputs held per player before extras are dropped (about a second). */
const MAX_QUEUE = 60;
/** How long a dropped player's avatar stays in the world (§7.5). */
export const RECONNECT_GRACE_MS = 60_000;

export interface RoomPlayer {
  readonly seat: number;
  readonly clientId: string;
  name: string;
  character: CharacterState;
  yaw: number;
  pitch: number;
  /** Last input sequence applied. */
  lastSeq: number;
  queue: WireInput[];
  budget: number;
  online: boolean;
  /** Server ms the connection dropped, while offline. */
  offlineSince: number | null;
}

/** What a checkpoint keeps of a player (queues and budgets start fresh). */
export interface RoomPlayerSave {
  seat: number;
  clientId: string;
  name: string;
  character: CharacterState;
  yaw: number;
  pitch: number;
  lastSeq: number;
  offlineSince: number | null;
}

export type JoinResult = { ok: true; player: RoomPlayer; rejoined: boolean } | { ok: false; reason: 'full' };

export class MatchRoom {
  readonly players = new Map<number, RoomPlayer>();
  tickCount = 0;

  constructor(
    readonly world: MatchWorld,
    readonly seed: number,
    readonly maxPlayers = MAX_PLAYERS_PER_MATCH,
  ) {}

  private byClient(clientId: string): RoomPlayer | undefined {
    for (const p of this.players.values()) if (p.clientId === clientId) return p;
    return undefined;
  }

  /** Seats a client, or gives a returning client its seat (and avatar) back. */
  join(clientId: string, name: string): JoinResult {
    const existing = this.byClient(clientId);
    if (existing) {
      existing.online = true;
      existing.offlineSince = null;
      existing.queue = [];
      existing.budget = 0;
      existing.name = name;
      return { ok: true, player: existing, rejoined: true };
    }
    let seat = 0;
    while (this.players.has(seat)) seat++;
    if (seat >= this.maxPlayers) return { ok: false, reason: 'full' };
    const spawn = spawnFor(this.world.spawns, this.seed, seat);
    const player: RoomPlayer = {
      seat,
      clientId,
      name,
      character: createCharacter(spawn.x, spawn.y, spawn.z),
      yaw: spawn.yaw,
      pitch: 0,
      lastSeq: 0,
      queue: [],
      budget: 0,
      online: true,
      offlineSince: null,
    };
    this.players.set(seat, player);
    return { ok: true, player, rejoined: false };
  }

  /** The connection dropped: the avatar stays (vulnerable) for the grace period. */
  disconnect(seat: number, now: number): void {
    const p = this.players.get(seat);
    if (!p) return;
    p.online = false;
    p.offlineSince = now;
    p.queue = [];
  }

  /** Queues inputs newer than anything seen; old, duplicate or excess ones are dropped. */
  receiveInputs(seat: number, inputs: readonly WireInput[]): void {
    const p = this.players.get(seat);
    if (!p || !p.online) return;
    let last = p.queue.length > 0 ? p.queue[p.queue.length - 1]!.s : p.lastSeq;
    for (const input of inputs) {
      if (input.s <= last) continue;
      if (p.queue.length >= MAX_QUEUE) break;
      p.queue.push(input);
      last = input.s;
    }
  }

  /** One server tick: each player gets up to their budget of queued steps; stale avatars leave. */
  tick(now: number): void {
    this.tickCount++;
    for (const p of this.players.values()) {
      if (p.offlineSince !== null && now - p.offlineSince > RECONNECT_GRACE_MS) {
        this.players.delete(p.seat);
        continue;
      }
      p.budget = Math.min(p.budget + STEPS_PER_TICK, MAX_BUDGET);
      while (p.budget >= 1 && p.queue.length > 0) {
        const input = p.queue.shift()!;
        p.budget -= 1;
        p.yaw = Number.isFinite(input.yaw) ? input.yaw % (Math.PI * 2) : p.yaw;
        p.pitch = Math.max(-1.56, Math.min(1.56, input.pitch));
        p.character = stepCharacter(
          this.world.collision,
          p.character,
          { mx: input.mx, my: input.my, yaw: p.yaw, sprint: input.sprint, jump: input.jump },
          CHARACTER_STEP,
        );
        p.lastSeq = input.s;
      }
      if (p.character.y < -60) {
        const spawn = spawnFor(this.world.spawns, this.seed, p.seat);
        p.character = createCharacter(spawn.x, spawn.y, spawn.z);
      }
    }
  }

  snapshot(): WirePlayer[] {
    return [...this.players.values()].map((p) => ({
      seat: p.seat,
      name: p.name,
      x: p.character.x,
      y: p.character.y,
      z: p.character.z,
      vx: p.character.vx,
      vy: p.character.vy,
      vz: p.character.vz,
      yaw: p.yaw,
      pitch: p.pitch,
      grounded: p.character.grounded,
      mode: p.character.mode,
      online: p.online,
    }));
  }

  save(): RoomPlayerSave[] {
    return [...this.players.values()].map(({ seat, clientId, name, character, yaw, pitch, lastSeq, offlineSince }) => ({
      seat,
      clientId,
      name,
      character,
      yaw,
      pitch,
      lastSeq,
      offlineSince,
    }));
  }

  /** Restores players from a checkpoint; everyone starts offline until they reconnect. */
  restore(saved: readonly RoomPlayerSave[], now: number): void {
    this.players.clear();
    for (const s of saved) {
      this.players.set(s.seat, { ...s, queue: [], budget: 0, online: false, offlineSince: s.offlineSince ?? now });
    }
  }

  get onlineCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.online) n++;
    return n;
  }
}
