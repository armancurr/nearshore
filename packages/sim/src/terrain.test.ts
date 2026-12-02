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
    const x = island.origin + ix * island.cellSize;
    const z = island.origin + iz * island.cellSize;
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

  it('finds a deterministic spawn on gentle ground above the sea', () => {
    const spawn = findSpawnPoint(island, 1234);
    expect(findSpawnPoint(island, 1234)).toEqual(spawn);
    expect(spawn.y).toBeGreaterThan(SEA_LEVEL);
    expect(island.slopeAt(spawn.x, spawn.z)).toBeLessThan(15);
  });
});
