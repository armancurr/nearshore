import { DurableObject } from 'cloudflare:workers';
import { MATCH_DURATION_MS, SIM_TICK_HZ } from '@nearshore/shared';
import { matchPhaseAt } from '@nearshore/sim';

/**
 * One Durable Object per match (§7.2). Phase 0 stub: proves the SQLite-backed
 * class deploys and can import the shared sim. The authoritative tick loop,
 * WebSockets and checkpoints arrive in Phase 4.
 */
export class MatchDO extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    const createdAt = await this.ctx.blockConcurrencyWhile(async () => {
      const stored = await this.ctx.storage.get<number>('createdAt');
      if (stored !== undefined) return stored;
      const now = Date.now();
      await this.ctx.storage.put('createdAt', now);
      // Phase 0 smoke matches clean themselves up.
      await this.ctx.storage.setAlarm(now + 60_000);
      return now;
    });
    const elapsedMs = Date.now() - createdAt;
    return Response.json({
      ok: true,
      createdAt,
      elapsedMs,
      phase: matchPhaseAt(elapsedMs),
      tickHz: SIM_TICK_HZ,
      durationMs: MATCH_DURATION_MS,
    });
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
