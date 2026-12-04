import { describe, expect, it } from 'vitest';
import { generateArchipelago, ISLANDS, PARKED_ISLANDS } from './archipelago.ts';

/** Every island, parked ones too: these features need more than one island. */
const EVERY_ISLAND = [...ISLANDS, ...PARKED_ISLANDS];
import { planShore, SHORE } from './shore.ts';
import { SEA_LEVEL } from './terrain.ts';

describe('shore dressing', () => {
  for (const seed of [1, 2, 3]) {
    const archipelago = generateArchipelago(seed, EVERY_ISLAND);
    const shore = planShore(archipelago, []);

    it(`rings each lagoon with rocks and washes up driftwood (seed ${seed})`, () => {
      const lagoons = archipelago.islands.filter((i) => i.terrain.sites.lagoon);
      const rocks = shore.pieces.filter((p) => p.look === 'rock');
      const logs = shore.pieces.filter((p) => p.look === 'driftwood');
      const wrack = rocks.filter((p) => p.model.endsWith('_pebble'));
      expect(rocks.length).toBeGreaterThan(lagoons.length * 8);
      expect(logs.length).toBeGreaterThan(archipelago.islands.length * 3);
      expect(wrack.length).toBeGreaterThan(0);
      for (const stone of wrack) {
        expect(stone.scale[0]).toBeLessThan(SHORE.solidFrom);
        expect(archipelago.heightAt(stone.x, stone.z)).toBeGreaterThanOrEqual(SEA_LEVEL - 0.15);
      }
      // Big rocks are solid, small ones aren't.
      expect(shore.cylinders.length).toBe(rocks.filter((r) => r.scale[0] >= SHORE.solidFrom).length);
      for (const log of logs) expect(archipelago.heightAt(log.x, log.z)).toBeGreaterThan(SEA_LEVEL + 0.2);
      // Each log rests on the ground along its whole length: no end hangs in the air.
      for (const log of logs) {
        const half = log.scale[0] / 2;
        for (const t of [-1, -0.5, 0.5, 1]) {
          const ground = archipelago.heightAt(log.x + Math.cos(log.rotY) * half * t, log.z - Math.sin(log.rotY) * half * t);
          expect(ground - log.y).toBeLessThan(SHORE.logLevel + 0.15);
          expect(ground).toBeGreaterThan(SEA_LEVEL);
        }
      }
    });

    it(`is the same for the same seed (seed ${seed})`, () => {
      expect(planShore(generateArchipelago(seed, EVERY_ISLAND), [])).toEqual(shore);
    });
  }

  it('keeps clear of what it should avoid', () => {
    const archipelago = generateArchipelago(1, EVERY_ISLAND);
    const lagoon = archipelago.islands.find((i) => i.terrain.sites.lagoon)!.terrain.sites.lagoon!;
    const avoid = [{ x: lagoon.x, z: lagoon.z, radius: 400 }];
    const near = planShore(archipelago, avoid).pieces.filter((p) => Math.hypot(p.x - lagoon.x, p.z - lagoon.z) < 400);
    expect(near).toEqual([]);
  });
});
