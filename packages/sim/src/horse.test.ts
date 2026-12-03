import { describe, expect, it } from 'vitest';
import { ASHPEAK } from './archipelago.ts';
import { createCollisionWorld } from './collision.ts';
import { createHorse, gaitFor, HORSE, placeHorses, stepHorse, type HorseInput, type HorseState } from './horse.ts';
import { SEA_LEVEL, generateIsland } from './terrain.ts';

const STEP = 1 / 60;
const flat = { heightAt: () => 10, slopeAt: () => 0 };
const go: HorseInput = { throttle: 1, steer: 0, sprint: false };

function ride(world: ReturnType<typeof createCollisionWorld>, s: HorseState, input: HorseInput, seconds: number): HorseState {
  for (let i = 0; i < seconds / STEP; i++) s = stepHorse(world, s, input, STEP);
  return s;
}

describe('horses', () => {
  const world = createCollisionWorld(flat, 500, [], []);

  it('canters with the throttle and gallops with sprint, heading −z', () => {
    const canter = ride(world, createHorse(0, 10, 0, 0), go, 5);
    expect(canter.speed).toBeCloseTo(HORSE.canterSpeed, 3);
    expect(canter.z).toBeLessThan(-20);
    expect(gaitFor(canter.speed)).toBe('canter');
    const gallop = ride(world, createHorse(0, 10, 0, 0), { ...go, sprint: true }, 6);
    expect(gallop.speed).toBeCloseTo(HORSE.gallopSpeed, 3);
    expect(gaitFor(gallop.speed)).toBe('gallop');
  });

  it('turns on the spot when standing and slows to a stop on its own', () => {
    const turned = ride(world, createHorse(0, 10, 0, 0), { throttle: 0, steer: 1, sprint: false }, 1);
    expect(turned.yaw).toBeLessThan(-1.5);
    expect(Math.hypot(turned.x, turned.z)).toBeLessThan(1e-9);
    const coasting = ride(world, { ...createHorse(0, 10, 0, 0), speed: 8 }, { throttle: 0, steer: 0, sprint: false }, 4);
    expect(coasting.speed).toBe(0);
  });

  it("can't climb a cliff a person can't", () => {
    const cliff = createCollisionWorld({
      heightAt: (_x, z) => 10 + Math.max(0, -5 - z) * 2,
      slopeAt: (_x, z) => (z < -5 ? 63 : 0),
    }, 500, [], []);
    const s = ride(cliff, createHorse(0, 10, 0, 0), { ...go, sprint: true }, 6);
    expect(s.z).toBeGreaterThan(-6);
    expect(s.y).toBeLessThan(11);
  });

  it('wades the shallows but not deep water', () => {
    const shelf = createCollisionWorld({ heightAt: (_x, z) => SEA_LEVEL + 1 + z * 0.1, slopeAt: () => 6 }, 500, [], []);
    const s = ride(shelf, createHorse(0, SEA_LEVEL + 1, 0, 0), go, 10);
    expect(shelf.ground.heightAt(s.x, s.z)).toBeGreaterThan(SEA_LEVEL - HORSE.wadeDepth - 0.2);
  });

  it('is deterministic', () => {
    const input: HorseInput = { throttle: 0.8, steer: 0.3, sprint: true };
    expect(ride(world, createHorse(0, 10, 0, 1), input, 3)).toEqual(ride(world, createHorse(0, 10, 0, 1), input, 3));
  });

  it('stands four horses beside the Ashpeak paths, one up on the summit plateau', () => {
    const island = generateIsland(11, ASHPEAK.params);
    const horses = placeHorses(island, island.trails.trails, 7);
    expect(horses).toHaveLength(4);
    for (const h of horses) {
      expect(h.y).toBeGreaterThan(SEA_LEVEL + 0.5);
      expect(island.slopeAt(h.x, h.z)).toBeLessThan(23);
      const off = island.trailDistanceAt(h.x, h.z);
      expect(off).toBeGreaterThan(3.9);
      expect(off).toBeLessThan(16);
    }
    expect(Math.max(...horses.map((h) => h.y))).toBeGreaterThan(200);
    expect(placeHorses(island, island.trails.trails, 7)).toEqual(horses);
  });
});
