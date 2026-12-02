import { describe, expect, it } from 'vitest';
import { createForestField, FOREST_THRESHOLD, scatterLayer, type ScatterLayer } from './scatter.ts';
import { generateIsland } from './terrain.ts';

const island = generateIsland(42);
const trees: ScatterLayer = {
  models: ['a', 'b', 'c'],
  density: 1,
  height: [2, 40],
  maxSlopeDeg: 30,
  habitat: 'forest',
  scale: [1, 2],
  sink: 0.2,
  trailClearance: 0,
};

describe('scatterLayer', () => {
  const placements = scatterLayer(island, trees, 0);

  it('is deterministic', () => {
    expect(scatterLayer(island, trees, 0)).toEqual(placements);
    expect(scatterLayer(island, trees, 1)).not.toEqual(placements);
  });

  it('places a reasonable number of instances', () => {
    expect(placements.length).toBeGreaterThan(100);
  });

  it('respects height, slope, scale and model rules', () => {
    for (const p of placements) {
      const h = island.heightAt(p.x, p.z);
      expect(h).toBeGreaterThanOrEqual(2);
      expect(h).toBeLessThanOrEqual(40);
      expect(p.y).toBeCloseTo(h - 0.2, 5);
      expect(island.slopeAt(p.x, p.z)).toBeLessThanOrEqual(30);
      expect(p.scale).toBeGreaterThanOrEqual(1);
      expect(p.scale).toBeLessThanOrEqual(2);
      expect([0, 1, 2]).toContain(p.model);
    }
  });

  it('sinks bigger instances deeper with sinkScale', () => {
    const sunk = scatterLayer(island, { ...trees, sinkScale: 0.25 }, 0);
    expect(sunk.length).toBe(placements.length);
    sunk.forEach((p, i) => {
      expect(p.x).toBe(placements[i]!.x);
      expect(p.y).toBeCloseTo(placements[i]!.y - 0.25 * p.scale, 5);
    });
  });

  it('honors model weights', () => {
    const weighted = scatterLayer(island, { ...trees, weights: [8, 1, 1] }, 0);
    const share = weighted.filter((p) => p.model === 0).length / weighted.length;
    expect(share).toBeGreaterThan(0.7);
    expect(share).toBeLessThan(0.9);
  });

  it('keeps forest layers mostly in forest and open layers mostly out of it', () => {
    const forest = createForestField(island.seed);
    const open = scatterLayer(island, { ...trees, habitat: 'open' }, 0);
    const inForest = (ps: typeof placements) =>
      ps.filter((p) => forest(p.x, p.z) > FOREST_THRESHOLD).length / ps.length;
    expect(inForest(placements)).toBeGreaterThan(0.85);
    expect(inForest(open)).toBeLessThan(0.15);
  });

  it('keeps clear of trails', () => {
    const nearTrail = (ps: typeof placements, d: number) => ps.filter((p) => island.trailDistanceAt(p.x, p.z) < d).length;
    expect(nearTrail(placements, 3)).toBeGreaterThan(0);
    const cleared = scatterLayer(island, { ...trees, trailClearance: 3 }, 0);
    expect(nearTrail(cleared, 3)).toBe(0);
    expect(cleared.length).toBeGreaterThan(placements.length * 0.8);
  });

  it('grows clumped layers in drifts with bare gaps', () => {
    const flat = { ...trees, habitat: 'any' as const, maxSlopeDeg: 90, height: [-100, 200] as [number, number] };
    const even = scatterLayer(island, flat, 0);
    const clumped = scatterLayer(island, { ...flat, clumping: 1, patchScale: 40 }, 0);
    expect(scatterLayer(island, { ...flat, clumping: 1, patchScale: 40 }, 0)).toEqual(clumped);
    expect(clumped.length).toBeLessThan(even.length);
    // Instances per 30 m cell (empty cells included): clumping makes counts uneven.
    const spread = (ps: typeof placements) => {
      const counts = new Map<string, number>();
      for (const p of even) counts.set(`${Math.floor(p.x / 30)},${Math.floor(p.z / 30)}`, 0);
      for (const p of ps) {
        const key = `${Math.floor(p.x / 30)},${Math.floor(p.z / 30)}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const values = [...counts.values()];
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
      return Math.sqrt(variance) / mean;
    };
    expect(spread(clumped)).toBeGreaterThan(spread(even) * 2);
  });
});
