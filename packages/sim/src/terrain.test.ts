import { describe, expect, it } from 'vitest';
import { createNoise2D } from './noise.ts';
import { DEFAULT_ISLAND, SEA_LEVEL, findSpawnPoint, generateIsland } from './terrain.ts';

describe('noise', () => {
  it('is deterministic and bounded', () => {
    const a = createNoise2D(7);
    const b = createNoise2D(7);
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37;
      const y = i * -0.71;
      expect(a(x, y)).toBe(b(x, y));
      expect(Math.abs(a(x, y))).toBeLessThanOrEqual(1.01);
    }
    expect(createNoise2D(8)(1.3, 2.1)).not.toBe(a(1.3, 2.1));
  });
});

describe('generateIsland', () => {
  const island = generateIsland(1234);
  const { resolution: res, size } = DEFAULT_ISLAND;

  it('is deterministic per seed', () => {
    expect(generateIsland(1234).heights).toEqual(island.heights);
    expect(generateIsland(99).heights).not.toEqual(island.heights);
  });

  it('is an island: land in the middle, sea at the edges', () => {
    expect(island.heightAt(0, 0)).toBeGreaterThan(SEA_LEVEL + 5);
    const half = size / 2;
    for (const [x, z] of [[-half, -half], [half, -half], [-half, half], [half, half], [0, half]] as const) {
      expect(island.heightAt(x, z)).toBeLessThan(SEA_LEVEL - 5);
    }
  });

  it('has a summit well above the lowland', () => {
    const max = island.heights.reduce((m, h) => Math.max(m, h), -Infinity);
    expect(max).toBeGreaterThan(50);
  });

  it('heightAt matches grid vertices and interpolates between them', () => {
    const ix = 100;
    const iz = 140;
    const x = island.originX + ix * island.cellSize;
    const z = island.originZ + iz * island.cellSize;
    expect(island.heightAt(x, z)).toBeCloseTo(island.heights[iz * res + ix]!, 4);
    const mid = island.heightAt(x + island.cellSize / 2, z);
    const a = island.heights[iz * res + ix]!;
    const b = island.heights[iz * res + ix + 1]!;
    expect(mid).toBeCloseTo((a + b) / 2, 4);
  });

  it('reports flat normals on flat ground', () => {
    const n = island.normalAt(size / 2 - 1, size / 2 - 1);
    expect(n.y).toBeCloseTo(1, 3);
    expect(island.slopeAt(size / 2 - 1, size / 2 - 1)).toBeLessThan(1);
  });

  it('spawns on a beach trailhead, facing up the trail', () => {
    const spawn = findSpawnPoint(island, 1234);
    expect(findSpawnPoint(island, 1234)).toEqual(spawn);
    expect(spawn.y).toBeGreaterThan(SEA_LEVEL);
    expect(spawn.y).toBeLessThan(6);
    expect(island.slopeAt(spawn.x, spawn.z)).toBeLessThan(15);
    expect(island.trailDistanceAt(spawn.x, spawn.z)).toBeLessThan(0.5);
    // Looking along the yaw (0 = -z) goes uphill.
    const ahead = { x: spawn.x - Math.sin(spawn.yaw) * 15, z: spawn.z - Math.cos(spawn.yaw) * 15 };
    expect(island.heightAt(ahead.x, ahead.z)).toBeGreaterThan(spawn.y);
  });
});

describe('trails', () => {
  const seeds = [1, 3, 42, 1234];
  const islands = seeds.map((seed) => generateIsland(seed));

  it('run from the beach to within a few meters of the summit', () => {
    for (const island of islands) {
      const { trails, summit } = island.trails;
      const main = trails[0]!;
      expect(main.kind).toBe('main');
      const start = main.points[0]!;
      const end = main.points[main.points.length - 1]!;
      expect(start.y).toBeLessThan(5);
      expect(Math.hypot(end.x - summit.x, end.z - summit.z)).toBeLessThan(6);
      expect(end.y).toBeGreaterThan(summit.y - 6);
      // Nothing on the island stands much above the trail's end.
      const max = island.heights.reduce((m, h) => Math.max(m, h), -Infinity);
      expect(max - end.y).toBeLessThan(5);
    }
  });

  it('have more than one trailhead', () => {
    for (const island of islands) expect(island.trails.trailheads.length).toBeGreaterThanOrEqual(2);
  });

  it('climb at walkable grades and stay above the sea', () => {
    for (const island of islands) {
      const grades: number[] = [];
      for (const trail of island.trails.trails) {
        for (let i = 1; i < trail.points.length; i++) {
          const a = trail.points[i - 1]!;
          const b = trail.points[i]!;
          grades.push(Math.abs(b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
          expect(b.y).toBeGreaterThan(SEA_LEVEL);
        }
      }
      grades.sort((a, b) => a - b);
      expect(grades[Math.floor(grades.length / 2)]!).toBeLessThan(0.16);
      expect(grades[Math.floor(grades.length * 0.95)]!).toBeLessThan(0.5);
      // The character controller climbs up to 50 degrees (grade 1.19).
      expect(grades[grades.length - 1]!).toBeLessThan(1.15);
    }
  });

  it('are cut into the heightmap as a level tread', () => {
    for (const island of islands) {
      const { halfWidth } = island.params.trails;
      let checked = 0;
      let tilted = 0;
      for (const trail of island.trails.trails) {
        for (let i = 5; i < trail.points.length - 5; i += 3) {
          const p = trail.points[i]!;
          const q = trail.points[i + 1]!;
          // Sideways across the tread, the ground matches the trail height.
          const len = Math.hypot(q.x - p.x, q.z - p.z);
          const sx = -(q.z - p.z) / len;
          const sz = (q.x - p.x) / len;
          for (const off of [-halfWidth * 0.6, 0, halfWidth * 0.6]) {
            checked++;
            if (Math.abs(island.heightAt(p.x + sx * off, p.z + sz * off) - p.y) > 0.35) tilted++;
          }
        }
      }
      // Only where trails cross or join can the tread disagree with one of them.
      expect(tilted / checked).toBeLessThan(0.01);
    }
  });
});

describe('summit site', () => {
  const island = generateIsland(1234);
  const site = island.sites.summit;

  it('is a level pad near the top of the island', () => {
    const max = island.heights.reduce((m, h) => Math.max(m, h), -Infinity);
    expect(site.y).toBeGreaterThan(max - 8);
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      for (const r of [0, site.radius * 0.5, site.radius * 0.9]) {
        const x = site.x + Math.cos(a) * r;
        const z = site.z + Math.sin(a) * r;
        // Trails may cut a shallow tread across the pad; otherwise it's level.
        expect(Math.abs(island.heightAt(x, z) - site.y)).toBeLessThan(0.6);
      }
    }
  });
});
