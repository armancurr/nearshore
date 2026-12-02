import { describe, expect, it } from 'vitest';
import type { WireInput } from '@nearshore/shared';
import { CHARACTER_STEP, stepCharacter } from './character.ts';
import { createMatchWorld } from './match-world.ts';
import { MatchRoom, RECONNECT_GRACE_MS, STEPS_PER_TICK } from './room.ts';
import { generateArchipelago } from './archipelago.ts';

const world = createMatchWorld(generateArchipelago(5), [{ id: 'jungle', layers: [] }]);
const inputs = (from: number, n: number, my = 1): WireInput[] =>
  Array.from({ length: n }, (_, i) => ({ s: from + i, mx: 0, my, yaw: 0.4, pitch: 0.1, sprint: false, jump: false }));

describe('MatchRoom', () => {
  it('seats players up to the limit and gives a returning client its seat back', () => {
    const room = new MatchRoom(world, 1, 2);
    const a = room.join('client-a-123', 'A');
    const b = room.join('client-b-123', 'B');
    expect(a.ok && a.player.seat).toBe(0);
    expect(b.ok && b.player.seat).toBe(1);
    expect(room.join('client-c-123', 'C')).toEqual({ ok: false, reason: 'full' });
    room.disconnect(0, 1000);
    const back = room.join('client-a-123', 'A2');
    expect(back.ok && back.rejoined && back.player.seat).toBe(0);
  });

  it('applies queued inputs at most STEPS_PER_TICK per tick, matching the client step for step', () => {
    const room = new MatchRoom(world, 1);
    const joined = room.join('client-a-123', 'A');
    if (!joined.ok) throw new Error('join failed');
    const start = joined.player.character;
    room.receiveInputs(0, inputs(1, 30));
    room.tick(0);
    expect(room.players.get(0)!.lastSeq).toBe(STEPS_PER_TICK);
    for (let i = 0; i < 20; i++) room.tick(i * 50);
    const p = room.players.get(0)!;
    expect(p.lastSeq).toBe(30);
    // The client predicting with the same inputs lands in the same place.
    let predicted = start;
    for (const input of inputs(1, 30)) {
      predicted = stepCharacter(world.collision, predicted, { mx: input.mx, my: input.my, yaw: input.yaw, sprint: false, jump: false }, CHARACTER_STEP);
    }
    expect(p.character).toEqual(predicted);
  });

  it('drops replayed and excess inputs', () => {
    const room = new MatchRoom(world, 1);
    room.join('client-a-123', 'A');
    room.receiveInputs(0, inputs(1, 10));
    room.receiveInputs(0, inputs(5, 10)); // overlaps: only 11–14 are new
    expect(room.players.get(0)!.queue.map((i) => i.s)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    room.receiveInputs(0, inputs(15, 200));
    expect(room.players.get(0)!.queue.length).toBe(60);
  });

  it('keeps a dropped avatar for the grace period, then removes it', () => {
    const room = new MatchRoom(world, 1);
    room.join('client-a-123', 'A');
    room.disconnect(0, 0);
    room.tick(RECONNECT_GRACE_MS - 1);
    expect(room.players.has(0)).toBe(true);
    expect(room.snapshot()[0]!.online).toBe(false);
    room.tick(RECONNECT_GRACE_MS + 1);
    expect(room.players.has(0)).toBe(false);
  });

  it('restores from a checkpoint', () => {
    const room = new MatchRoom(world, 1);
    room.join('client-a-123', 'A');
    room.receiveInputs(0, inputs(1, 9));
    room.tick(0);
    room.tick(50);
    const saved = JSON.parse(JSON.stringify(room.save()));
    const restored = new MatchRoom(world, 1);
    restored.restore(saved, 100);
    const p = restored.players.get(0)!;
    expect(p.lastSeq).toBe(6);
    expect(p.character).toEqual(room.players.get(0)!.character);
    expect(p.online).toBe(false);
    const back = restored.join('client-a-123', 'A');
    expect(back.ok && back.rejoined).toBe(true);
  });
});
