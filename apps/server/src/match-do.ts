import { DurableObject } from 'cloudflare:workers';
import { content, contentHash } from '@nearshore/content';
import {
  encodeServerMessage,
  MATCH_DURATION_MS,
  parseClientMessage,
  PROTOCOL_VERSION,
  SIM_TICK_MS,
  type ServerMessage,
} from '@nearshore/shared';
import { createMatchWorld, generateIsland, MatchRoom, type RoomPlayerSave } from '@nearshore/sim';

/** Match facts that never change once the match exists. */
interface MatchMeta {
  seed: number;
  /** Epoch ms the match clock started. */
  startedAt: number;
}

/** What each socket is bound to; survives hibernation as the socket attachment. */
interface SocketAttachment {
  seat: number | null;
}

/** Full player checkpoint every this often while the match runs (§7.5). */
const CHECKPOINT_MS = 2000;
/** Watchdog alarm interval: restarts the tick loop if it stopped. */
const WATCHDOG_MS = 10_000;
/** After the world ends, keep the match this long for late reconnects, then delete it. */
const END_GRACE_MS = 5 * 60_000;

/**
 * One Durable Object per match (§7.2): owns the players' WebSockets, runs the
 * authoritative `MatchRoom` at 20 Hz, and checkpoints to its SQLite storage
 * so a restart (deploy, eviction) resumes the same match: same seed, same
 * clock, players where they were. Clients reconnect and reclaim their seats.
 */
export class MatchDO extends DurableObject<Env> {
  private meta: MatchMeta | null = null;
  private room: MatchRoom | null = null;
  private loop: ReturnType<typeof setInterval> | null = null;
  private lastCheckpoint = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.meta = (await ctx.storage.get<MatchMeta>('meta')) ?? null;
      if (!this.meta) return;
      this.room = this.buildRoom(this.meta.seed);
      const saved = await ctx.storage.get<RoomPlayerSave[]>('players');
      if (saved) this.room.restore(saved, Date.now());
      // Sockets that survived hibernation are still bound to their seats.
      for (const ws of ctx.getWebSockets()) {
        const seat = (ws.deserializeAttachment() as SocketAttachment | null)?.seat;
        if (seat === null || seat === undefined) continue;
        const p = this.room.players.get(seat);
        if (p) {
          p.online = true;
          p.offlineSince = null;
        }
      }
      if (ctx.getWebSockets().length > 0) this.startLoop();
    });
  }

  private buildRoom(seed: number): MatchRoom {
    const set = content.vegetationSets.find((s) => s.id === 'jungle');
    if (!set) throw new Error('vegetation set "jungle" missing from content');
    return new MatchRoom(createMatchWorld(generateIsland(seed), set.layers), seed);
  }

  private async ensureMatch(): Promise<{ meta: MatchMeta; room: MatchRoom }> {
    if (!this.meta || !this.room) {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;
      this.meta = { seed, startedAt: Date.now() };
      this.room = this.buildRoom(seed);
      await this.ctx.storage.put('meta', this.meta);
    }
    return { meta: this.meta, room: this.room };
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      const { meta, room } = await this.ensureMatch();
      return Response.json({ ok: true, seed: meta.seed, startedAt: meta.startedAt, players: room.snapshot() });
    }
    await this.ensureMatch();
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: null } satisfies SocketAttachment);
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const msg = parseClientMessage(raw);
    if (!msg) {
      ws.close(1008, 'bad message');
      return;
    }
    const { meta, room } = await this.ensureMatch();
    const attachment = ws.deserializeAttachment() as SocketAttachment;

    if (msg.t === 'ping') {
      this.send(ws, { t: 'pong', id: msg.id, clientTime: msg.clientTime, serverTime: Date.now() });
      return;
    }
    if (msg.t === 'hello') {
      if (msg.protocol !== PROTOCOL_VERSION) return this.reject(ws, 'protocol', `Server speaks protocol v${PROTOCOL_VERSION}; please refresh.`);
      if (msg.contentHash !== contentHash) return this.reject(ws, 'content', 'Game content changed; please refresh.');
      // One socket per client: a new hello from the same client replaces the old socket.
      for (const other of this.ctx.getWebSockets()) {
        if (other === ws) continue;
        const seat = (other.deserializeAttachment() as SocketAttachment).seat;
        if (seat !== null && room.players.get(seat)?.clientId === msg.clientId) {
          other.serializeAttachment({ seat: null } satisfies SocketAttachment);
          other.close(4000, 'replaced');
        }
      }
      const joined = room.join(msg.clientId, msg.name);
      if (!joined.ok) return this.reject(ws, 'full', 'This match is full.');
      ws.serializeAttachment({ seat: joined.player.seat } satisfies SocketAttachment);
      this.send(ws, {
        t: 'welcome',
        seat: joined.player.seat,
        seed: meta.seed,
        startedAt: meta.startedAt,
        serverTime: Date.now(),
        ack: joined.player.lastSeq,
        players: room.snapshot(),
      });
      await this.checkpoint();
      this.startLoop();
      return;
    }
    if (attachment.seat === null) {
      ws.close(1008, 'hello first');
      return;
    }
    room.receiveInputs(attachment.seat, msg.inputs);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    this.dropSocket(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.dropSocket(ws);
  }

  private dropSocket(ws: WebSocket): void {
    const seat = (ws.deserializeAttachment() as SocketAttachment | null)?.seat;
    if (seat !== null && seat !== undefined) this.room?.disconnect(seat, Date.now());
  }

  private reject(ws: WebSocket, reason: Extract<ServerMessage, { t: 'reject' }>['reason'], message: string): void {
    this.send(ws, { t: 'reject', reason, message });
    ws.close(4001, reason);
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(encodeServerMessage(msg));
    } catch {
      // Socket already closing; the close handler cleans up.
    }
  }

  private startLoop(): void {
    if (this.loop) return;
    this.loop = setInterval(() => this.tick(), SIM_TICK_MS);
    void this.ctx.storage.setAlarm(Date.now() + WATCHDOG_MS);
  }

  private stopLoop(): void {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  private tick(): void {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    room.tick(now);
    const players = room.snapshot();
    for (const ws of this.ctx.getWebSockets()) {
      const seat = (ws.deserializeAttachment() as SocketAttachment).seat;
      if (seat === null) continue;
      const ack = room.players.get(seat)?.lastSeq ?? 0;
      this.send(ws, { t: 'snap', tick: room.tickCount, serverTime: now, ack, players });
    }
    if (now - this.lastCheckpoint >= CHECKPOINT_MS) void this.checkpoint();
    // Nobody left to simulate: let the object rest (the alarm cleans up later).
    if (room.players.size === 0 && this.ctx.getWebSockets().length === 0) this.stopLoop();
  }

  private async checkpoint(): Promise<void> {
    if (!this.room) return;
    this.lastCheckpoint = Date.now();
    await this.ctx.storage.put('players', this.room.save());
  }

  /** Watchdog (§7.5): restart a stalled loop; delete the match once it's long over and empty. */
  override async alarm(): Promise<void> {
    const meta = this.meta ?? (await this.ctx.storage.get<MatchMeta>('meta')) ?? null;
    if (!meta) return;
    const over = Date.now() > meta.startedAt + MATCH_DURATION_MS + END_GRACE_MS;
    if (over && this.ctx.getWebSockets().length === 0) {
      this.stopLoop();
      this.meta = null;
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (this.ctx.getWebSockets().length > 0 || (this.room?.players.size ?? 0) > 0) this.startLoop();
    await this.ctx.storage.setAlarm(Date.now() + (this.loop ? WATCHDOG_MS : END_GRACE_MS));
  }
}
