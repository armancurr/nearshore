import { describe, expect, it } from 'vitest';
import { generateArchipelago } from './archipelago.ts';
import { distributeLoot, guaranteedLoot, PLACE_KINDS, PLACE_STEP, planPlaces, ROCK_SHELTER, type LootTableRule } from './places.ts';
import { SEA_LEVEL } from './terrain.ts';

const TABLES: LootTableRule[] = [
  { id: 'ranger_hut', chance: 0.5, rolls: [1, 1], entries: [{ item: 'battery', weight: 1 }] },
  { id: 'outpost', chance: 0.5, rolls: [1, 1], entries: [{ item: 'wires', weight: 1 }] },
  { id: 'bunker', chance: 0.5, rolls: [1, 1], entries: [{ item: 'fuel_can', weight: 1 }] },
  { id: 'rock_shelter', chance: 0.5, rolls: [1, 1], entries: [{ item: 'flashlight', weight: 1 }] },
  { id: 'crate', chance: 1, rolls: [1, 2], entries: [{ item: 'wires', weight: 1 }] },
  { id: 'military_crate', chance: 1, rolls: [2, 3], entries: [{ item: 'crowbar', weight: 1 }] },
];

describe('places', () => {
  for (const seed of [1, 2, 3]) {
    const archipelago = generateArchipelago(seed);
    const places = planPlaces(archipelago, []);

    it(`puts places on every island, apart, dry and level (seed ${seed})`, () => {
      for (const island of archipelago.islands) expect(places.filter((p) => p.island === island.index).length, island.name).toBeGreaterThanOrEqual(2);
      for (const p of places) {
        expect(p.center.y).toBeGreaterThan(SEA_LEVEL + 1.5);
        expect(p.plinthDepth).toBeLessThan(3);
        expect(p.loot.length).toBeGreaterThan(2);
        for (const q of places) if (q !== p) expect(Math.hypot(p.center.x - q.center.x, p.center.z - q.center.z)).toBeGreaterThanOrEqual(45);
        // Off the trails.
        const terrain = archipelago.islands[p.island]!.terrain;
        expect(terrain.trailDistanceAt(p.center.x, p.center.z)).toBeGreaterThan(Math.min(...PLACE_KINDS[p.kind].half));
      }
    });

    it(`gives every door a walkable way in (seed ${seed})`, () => {
      for (const p of places) {
        if (p.kind === 'rock_shelter') continue;
        const terrain = archipelago.islands[p.island]!.terrain;
        const { door, half } = PLACE_KINDS[p.kind];
        const last = p.steps[p.steps.length - 1];
        const top = last ? last.top : 0;
        const z = (last ? last.z : half[1]) + PLACE_STEP.run * 0.75;
        const w = p.toWorld({ x: door, y: 0, z });
        // From the ground just past the last tread (or the door) it's one step up.
        expect(p.center.y + top - terrain.heightAt(w.x, w.z), p.id).toBeLessThan(0.45);
      }
    });

    it(`backs rock shelters into a slope, with headroom under the slab (seed ${seed})`, () => {
      for (const p of places.filter((q) => q.kind === 'rock_shelter')) {
        const terrain = archipelago.islands[p.island]!.terrain;
        const { halfWidth, back, front } = ROCK_SHELTER.inner;
        const slab = p.rocks.find((r) => r.model === 'rock_07')!;
        for (const [x, z] of [[0, back], [-halfWidth, 0], [halfWidth, 0], [0, front], [0, 0]] as const) {
          const w = p.toWorld({ x, y: 0, z });
          expect(slab.y + p.center.y - terrain.heightAt(w.x, w.z), p.id).toBeGreaterThan(ROCK_SHELTER.headroom - 0.2);
        }
        const backW = p.toWorld({ x: 0, y: 0, z: back });
        const frontW = p.toWorld({ x: 0, y: 0, z: front });
        expect(terrain.heightAt(backW.x, backW.z)).toBeGreaterThan(terrain.heightAt(frontW.x, frontW.z));
        expect(p.plinthDepth).toBe(0);
        expect(p.rocks.length).toBeGreaterThanOrEqual(5);
      }
    });

    it(`is the same for the same seed (seed ${seed})`, () => {
      const again = planPlaces(generateArchipelago(seed), []);
      expect(again.map((p) => [p.id, p.kind, p.center])).toEqual(places.map((p) => [p.id, p.kind, p.center]));
    });
  }

  it('keeps clear of what it should avoid', () => {
    const archipelago = generateArchipelago(2);
    const { x, z } = archipelago.islands[0]!.terrain.center;
    const avoid = [{ x, z, radius: 150 }];
    for (const p of planPlaces(archipelago, avoid)) expect(Math.hypot(p.center.x - x, p.center.z - z)).toBeGreaterThan(150);
  });
});

describe('loot', () => {
  const spots = planPlaces(generateArchipelago(1), []).flatMap((p) => p.loot);

  it('places every guaranteed item and fills crates', () => {
    const guaranteed = ['circuit_board', 'circuit_board', 'gas_canister', 'wrench'];
    const loot = distributeLoot(spots, TABLES, guaranteed, 7);
    const all = [...loot.values()].flat();
    expect(all.filter((i) => i === 'circuit_board').length).toBeGreaterThanOrEqual(2);
    expect(all).toContain('gas_canister');
    for (const spot of spots) if (spot.kind !== 'surface') expect(loot.get(spot.id)!.length).toBeGreaterThanOrEqual(1);
    expect(distributeLoot(spots, TABLES, guaranteed, 7)).toEqual(loot);
  });

  it('never locks a tool or the crate opener away', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const guaranteed = ['wrench', 'wrench', 'crowbar', 'crowbar', 'battery', 'battery'];
      const loot = distributeLoot(spots, TABLES.map((t) => ({ ...t, entries: [{ item: 'battery', weight: 1 }] })), guaranteed, seed, new Set(['crowbar', 'wrench']));
      const open = spots.filter((s) => s.kind !== 'locked_crate').flatMap((s) => loot.get(s.id)!);
      expect(open.filter((i) => i === 'crowbar').length).toBe(2);
      expect(open.filter((i) => i === 'wrench').length).toBe(2);
    }
  });

  it('asks for every part, a spare of each, and two of each tool', () => {
    expect(
      guaranteedLoot([
        { parts: [{ item: 'battery', count: 1 }], tool: 'wrench' },
        { parts: [{ item: 'gas_canister', count: 2 }] },
        { parts: [], tool: 'crowbar' },
      ]),
    ).toEqual(['battery', 'battery', 'gas_canister', 'gas_canister', 'gas_canister', 'crowbar', 'crowbar', 'wrench', 'wrench']);
  });
});
