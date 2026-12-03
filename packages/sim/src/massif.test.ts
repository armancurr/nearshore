import { describe, expect, it } from 'vitest';
import { ASHPEAK } from './archipelago.ts';
import { DEFAULT_MASSIF } from './massif.ts';
import { PLAYER_MOVEMENT } from './movement.ts';
import { generateIsland, SEA_LEVEL, type Terrain } from './terrain.ts';
import type { Trail } from './trails.ts';

/**
 * Flood fill over the heightmap with the character's rule: you may always go
 * down, and go up only onto ground no steeper than the walk limit. Starts on
 * the beach; `keepOff` cells are out of bounds. Returns the cells reached.
 */
function walkable(terrain: Terrain, keepOff: (i: number) => boolean): Uint8Array {
  const res = terrain.params.resolution;
  const limit = PLAYER_MOVEMENT.maxSlopeDeg;
  const at = (ix: number, iz: number) => ({ x: terrain.originX + ix * terrain.cellSize, z: terrain.originZ + iz * terrain.cellSize });
  const slope = new Float32Array(res * res);
  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      const p = at(ix, iz);
      slope[iz * res + ix] = terrain.slopeAt(p.x, p.z);
    }
  }
  const seen = new Uint8Array(res * res);
  const stack: number[] = [];
  for (let i = 0; i < seen.length; i++) {
    const h = terrain.heights[i]!;
    if (h > SEA_LEVEL + 0.3 && h < SEA_LEVEL + 1.5 && !keepOff(i)) {
      seen[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length > 0) {
    const i = stack.pop()!;
    const ix = i % res;
    const iz = (i - ix) / res;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const jx = ix + dx;
        const jz = iz + dz;
        if ((!dx && !dz) || jx < 1 || jz < 1 || jx >= res - 1 || jz >= res - 1) continue;
        const j = jz * res + jx;
        if (seen[j] || keepOff(j)) continue;
        if (terrain.heights[j]! > terrain.heights[i]! + 1e-3) {
          // Uphill: the target and the point between must both be walkable.
          const mid = at(ix + dx / 2, iz + dz / 2);
          if (slope[j]! > limit || terrain.slopeAt(mid.x, mid.z) > limit) continue;
        }
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  return seen;
}

function grades(trail: Trail): number[] {
  const out: number[] = [];
  for (let i = 1; i < trail.points.length; i++) {
    const a = trail.points[i - 1]!;
    const b = trail.points[i]!;
    out.push(Math.abs(b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
  }
  return out;
}

function nearest(trail: Trail, p: { x: number; z: number }): number {
  let best = Infinity;
  for (const q of trail.points) best = Math.min(best, Math.hypot(q.x - p.x, q.z - p.z));
  return best;
}

describe('Ashpeak massif', () => {
  const island = generateIsland(11, ASHPEAK.params);
  const { trails } = island.trails;
  const main = trails.find((t) => t.kind === 'main')!;
  const beachPaths = trails.filter((t) => t.kind === 'main' || t.kind === 'trailhead');
  const ring = trails.find((t) => t.kind === 'ring')!;
  const res = island.params.resolution;
  const summitCell = Math.round((island.sites.summit.z - island.originZ) / island.cellSize) * res +
    Math.round((island.sites.summit.x - island.originX) / island.cellSize);

  it('is big and tall', () => {
    expect(island.params.size).toBeGreaterThanOrEqual(1000);
    expect(island.sites.summit.y).toBeGreaterThan(220);
  });

  it('has three beach paths, from three different sides of the island', () => {
    expect(beachPaths).toHaveLength(3);
    const bearings = beachPaths.map((t) => Math.atan2(t.points[0]!.z, t.points[0]!.x));
    for (const t of beachPaths) {
      expect(t.points[0]!.y).toBeGreaterThan(SEA_LEVEL);
      expect(t.points[0]!.y).toBeLessThan(4);
    }
    for (let i = 0; i < 3; i++) {
      for (let j = i + 1; j < 3; j++) {
        const d = Math.abs(Math.atan2(Math.sin(bearings[i]! - bearings[j]!), Math.cos(bearings[i]! - bearings[j]!)));
        expect(d).toBeGreaterThan(Math.PI / 2);
      }
    }
  });

  it('joins the paths on the Shelf, and the main path goes on to the summit', () => {
    for (const t of beachPaths) {
      if (t === main) continue;
      const end = t.points[t.points.length - 1]!;
      expect(nearest(ring, end)).toBeLessThan(1.5);
      expect(end.y).toBeGreaterThan(DEFAULT_MASSIF.footHeight + DEFAULT_MASSIF.tiers[0]!.rise);
    }
    // The main path crosses the ring road on its way up.
    expect(main.points.some((p) => nearest(ring, p) < 1.5)).toBe(true);
    const end = main.points[main.points.length - 1]!;
    expect(Math.hypot(end.x - island.sites.summit.x, end.z - island.sites.summit.z)).toBeLessThan(1);
    expect(end.y).toBeCloseTo(island.sites.summit.y, 1);
  });

  it('winds round the mountain rather than heading straight up', () => {
    // The main path swings more than two full turns round the summit.
    let turned = 0;
    const { x: cx, z: cz } = island.sites.summit;
    for (let i = 1; i < main.points.length; i++) {
      const a = main.points[i - 1]!;
      const b = main.points[i]!;
      const da = Math.atan2(b.z - cz, b.x - cx) - Math.atan2(a.z - cz, a.x - cx);
      turned += Math.atan2(Math.sin(da), Math.cos(da));
    }
    expect(Math.abs(turned)).toBeGreaterThan(Math.PI * 4);
  });

  it('climbs at walkable grades everywhere', () => {
    for (const t of trails) {
      const g = grades(t).sort((a, b) => a - b);
      expect(g[Math.floor(g.length / 2)]!).toBeLessThan(0.16);
      expect(g[g.length - 1]!).toBeLessThan(0.45);
    }
  });

  it('can only be climbed on the paths', () => {
    // Off the paths (and their cut banks), you get no further than the foot of the Wall.
    const off = walkable(island, (i) => island.trailDistance[i]! < 6);
    let highest = 0;
    for (let i = 0; i < off.length; i++) if (off[i]) highest = Math.max(highest, island.heights[i]!);
    expect(highest).toBeLessThan(DEFAULT_MASSIF.footHeight + 15);
    expect(off[summitCell]).toBe(0);
    // On them, the summit.
    expect(walkable(island, () => false)[summitCell]).toBe(1);
  }, 30_000);

  it('is the same for the same seed', () => {
    const again = generateIsland(11, ASHPEAK.params);
    expect(again.heights).toEqual(island.heights);
    expect(again.trails).toEqual(island.trails);
  });
});
