import { describe, expect, test } from 'vitest';
import { generateArchipelago } from './archipelago.ts';
import { boatFits, createBoat, disembarkPoint, stepBoat, BOAT } from './boat.ts';
import { supportHeight } from './character.ts';
import { MARINA, shallowestUnder } from './marina.ts';
import { createMatchWorld } from './match-world.ts';
import { SEA_LEVEL } from './terrain.ts';

const sets = [{ id: 'jungle', layers: [] }];

describe('marinas', () => {
  for (const seed of [1, 2, 3]) {
    const world = createMatchWorld(generateArchipelago(seed), sets);

    test(`seed ${seed}: every island has a pier with its boat moored in deep water`, () => {
      expect(world.marinas.map((m) => m.island)).toEqual([0, 1, 2, 3]);
      for (const { layout } of world.marinas) {
        const { berth } = layout;
        expect(shallowestUnder(world.archipelago, berth.x, berth.z, layout.dirX, layout.dirZ)).toBeGreaterThanOrEqual(MARINA.berthDepth);
        expect(boatFits(world.collision, berth.x, berth.z, berth.yaw)).toBe(true);
        // The deck is above the ground everywhere past the ramp.
        for (const s of layout.sections) if (s.kind !== 'ramp') expect(world.archipelago.heightAt(s.x, s.z)).toBeLessThan(s.y - 0.8);
      }
    });

    test(`seed ${seed}: the deck is walkable from the beach`, () => {
      for (const { layout } of world.marinas) {
        const { foot, end } = layout;
        // Walk the center line in small steps: each rise is a climbable step.
        let feet = Math.max(world.archipelago.heightAt(foot.x, foot.z), SEA_LEVEL);
        const length = Math.hypot(end.x - foot.x, end.z - foot.z);
        for (let u = 0; u <= length - 0.3; u += 0.25) {
          const y = supportHeight(world.collision, foot.x + layout.dirX * u, foot.z + layout.dirZ * u, feet);
          expect(y - feet).toBeLessThanOrEqual(0.45);
          feet = y;
        }
        expect(feet).toBeCloseTo(SEA_LEVEL + MARINA.deckY, 5);
      }
    });
  }
});

describe('boats', () => {
  const world = createMatchWorld(generateArchipelago(1), sets);
  const { layout } = world.marinas[0]!;
  const moored = createBoat(layout.berth.x, layout.berth.z, layout.berth.yaw);
  const dt = 1 / 60;

  test('full throttle out to sea reaches top speed and keeps the heading', () => {
    let b = moored;
    for (let i = 0; i < 60 * 8; i++) b = stepBoat(world.collision, b, { throttle: 1, steer: 0 }, dt);
    expect(b.speed).toBeGreaterThan(BOAT.maxSpeed * 0.9);
    expect(b.yaw).toBeCloseTo(moored.yaw, 5);
    expect(Math.hypot(b.x - moored.x, b.z - moored.z)).toBeGreaterThan(40);
  });

  test('coasting slows to a stop; steering turns right for positive steer', () => {
    let b = { ...moored, speed: 8 };
    for (let i = 0; i < 60 * 2; i++) b = stepBoat(world.collision, b, { throttle: 0, steer: 1 }, dt);
    expect(b.yaw).toBeLessThan(moored.yaw);
    for (let i = 0; i < 60 * 40; i++) b = stepBoat(world.collision, b, { throttle: 0, steer: 0 }, dt);
    expect(b.speed).toBe(0);
  });

  test('driving at the shore runs aground instead of onto land', () => {
    // Bow toward the island.
    let b = createBoat(moored.x, moored.z, moored.yaw + Math.PI);
    b = { ...b, x: b.x + layout.dirX * 6, z: b.z + layout.dirZ * 6 };
    for (let i = 0; i < 60 * 20; i++) b = stepBoat(world.collision, b, { throttle: 1, steer: 0 }, dt);
    expect(boatFits(world.collision, b.x, b.z, b.yaw)).toBe(true);
    expect(SEA_LEVEL - world.archipelago.heightAt(b.x, b.z)).toBeGreaterThan(BOAT.minDepth - 0.01);
  });

  test('stepping off at the berth lands on the pier deck', () => {
    const p = disembarkPoint(world.collision, moored);
    expect(p.y).toBeCloseTo(SEA_LEVEL + MARINA.deckY, 5);
  });

  test('stepping off at sea puts you in the water', () => {
    const far = createBoat(moored.x + layout.dirX * 120, moored.z + layout.dirZ * 120, moored.yaw);
    expect(disembarkPoint(world.collision, far).y).toBeLessThan(SEA_LEVEL);
  });
});
