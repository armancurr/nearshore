import { describe, expect, it } from 'vitest';
import { generateArchipelago, ISLANDS, OPEN_SEA_DEPTH, PARKED_ISLANDS, restoreArchipelago, snapshotArchipelago } from './archipelago.ts';
import { SEA_LEVEL } from './terrain.ts';

describe('archipelago', () => {
  const a = generateArchipelago(11);

  it('has every island, land in the middle of each', () => {
    expect(a.islands.map((i) => i.id)).toEqual(ISLANDS.map((s) => s.id));
    for (const island of a.islands) {
      const { x, z } = island.terrain.trails.summit;
      expect(a.heightAt(x, z)).toBeGreaterThan(SEA_LEVEL + 10);
      expect(a.islandAt(x, z)).toBe(island);
    }
  });

  it('heightmaps never overlap and meet the open sea seamlessly', () => {
    const t = a.islands.map((i) => i.terrain);
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length; j++) {
        const A = t[i]!;
        const B = t[j]!;
        const overlapX = A.originX < B.originX + B.params.size && B.originX < A.originX + A.params.size;
        const overlapZ = A.originZ < B.originZ + B.params.size && B.originZ < A.originZ + A.params.size;
        expect(overlapX && overlapZ).toBe(false);
      }
    }
    for (const terrain of t) {
      const edge = terrain.originX + terrain.params.size;
      // Along the heightmap edge, inside and outside agree with the open seabed.
      for (let z = terrain.originZ; z < terrain.originZ + terrain.params.size; z += 37) {
        expect(a.heightAt(edge - 0.01, z)).toBeCloseTo(-OPEN_SEA_DEPTH, 1);
        expect(a.heightAt(edge + 0.5, z)).toBe(-OPEN_SEA_DEPTH);
      }
    }
  });

  it('is deterministic per seed', () => {
    const b = generateArchipelago(11);
    for (let i = 0; i < a.islands.length; i++) {
      expect(b.islands[i]!.terrain.heights).toEqual(a.islands[i]!.terrain.heights);
    }
  });

  it('restores cached terrain and sampling from cloned data', () => {
    const snapshot = snapshotArchipelago(a).map((terrain) => ({
      ...terrain,
      heights: terrain.heights.slice(),
      trailDistance: terrain.trailDistance.slice(),
    }));
    const restored = restoreArchipelago(a.seed, snapshot);
    expect(restored.bound).toBe(a.bound);
    for (const island of a.islands) {
      const original = island.terrain;
      const restoredTerrain = restored.islands[island.index]!.terrain;
      const { x, z } = original.trails.trailheads[0]!;
      expect(restoredTerrain.sites).toEqual(original.sites);
      expect(restoredTerrain.trails).toEqual(original.trails);
      expect(restoredTerrain.heightAt(x, z)).toBe(original.heightAt(x, z));
      expect(restoredTerrain.trailDistanceAt(x, z)).toBe(original.trailDistanceAt(x, z));
      expect(restoredTerrain.normalAt(x, z)).toEqual(original.normalAt(x, z));
    }
    expect(() => restoreArchipelago(a.seed, snapshot.slice(1))).toThrow('Invalid cached island count');
  });

  it('keeps the parked islands clear of the ones in play', () => {
    const every = generateArchipelago(11, [...ISLANDS, ...PARKED_ISLANDS]);
    const t = every.islands.map((i) => i.terrain);
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length; j++) {
        const A = t[i]!;
        const B = t[j]!;
        const overlapX = A.originX < B.originX + B.params.size && B.originX < A.originX + A.params.size;
        const overlapZ = A.originZ < B.originZ + B.params.size && B.originZ < A.originZ + A.params.size;
        expect(overlapX && overlapZ).toBe(false);
      }
    }
  });

  it('cuts every escape slot: cliff pad high above the sea, lagoon under water, canopy clearing', () => {
    const a = generateArchipelago(11, [...ISLANDS, ...PARKED_ISLANDS]);
    const cliffIsland = a.islands.find((i) => i.terrain.params.cliff)!;
    const cliff = cliffIsland.terrain.sites.cliff!;
    expect(cliff.y).toBeGreaterThan(14);
    // Straight out to sea from the pad, the ground drops below the water within a few dozen meters.
    const out = { x: Math.sin(cliff.yaw), z: Math.cos(cliff.yaw) };
    let drop = Infinity;
    for (let d = 0; d < 60; d++) {
      if (a.heightAt(cliff.x + out.x * d, cliff.z + out.z * d) < SEA_LEVEL - 2) {
        drop = d;
        break;
      }
    }
    expect(drop).toBeLessThan(40);

    const lagoonIsland = a.islands.find((i) => i.terrain.params.lagoon)!;
    const lagoon = lagoonIsland.terrain.sites.lagoon!;
    expect(lagoon.y).toBeLessThan(SEA_LEVEL - 2);
    expect(lagoon.shore.y).toBeGreaterThan(SEA_LEVEL);
    expect(lagoonIsland.terrain.sites.canopy).toBeDefined();
  });

  it('runs a trail to every escape slot', () => {
    for (const island of a.islands) {
      const { cliff, canopy, lagoon } = island.terrain.sites;
      for (const site of [cliff, canopy, lagoon?.shore]) {
        if (!site) continue;
        expect(island.terrain.trailDistanceAt(site.x, site.z)).toBeLessThan(8);
      }
    }
  });
});
