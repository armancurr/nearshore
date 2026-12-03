import { deriveSeed } from './noise.ts';
import {
  DEFAULT_ISLAND,
  generateIsland,
  restoreTerrain,
  TRAIL_DISTANCE_MAX,
  type IslandParams,
  type Terrain,
  type TerrainSnapshot,
  type Vec3,
} from './terrain.ts';
import { DEFAULT_TRAILS } from './trails.ts';
import { DEFAULT_MASSIF } from './massif.ts';

/**
 * The archipelago (§3): a handful of islands from the one template, each
 * with its own size and character, around a shared sea. Every island's
 * shape comes from the match seed; where they sit is fixed, so the map is
 * learnable while each match's islands are new.
 */

export interface IslandSpec {
  readonly id: string;
  readonly name: string;
  /** World position of the island's middle. */
  readonly center: { readonly x: number; readonly z: number };
  readonly params: IslandParams;
  /** Content vegetation set that grows here. */
  readonly vegetation: string;
}

/** Depth of the open sea between the islands. */
export const OPEN_SEA_DEPTH = DEFAULT_ISLAND.seabedDepth;

const sized = (size: number) => ({ size, resolution: size + 1, shapeResolution: size / 2 + 1 });

/**
 * The big one: a ~250 m mountain of sheer cliff tiers inside a ring of beach
 * and forest. Three paths leave the beach from three sides, each climbs the
 * lowest cliff on its own ledge, they meet on the Shelf's ring road, and one
 * main path spirals on up to the summit pad (the space station's slot).
 */
export const ASHPEAK: IslandSpec = {
  id: 'ashpeak',
  name: 'Ashpeak',
  center: { x: 0, z: 0 },
  params: {
    ...DEFAULT_ISLAND,
    ...sized(1024),
    radius: 380,
    coastWarp: 0.18,
    hillHeight: 9,
    peakHeight: 0,
    beach: { back: 0.87, landFull: 0.72 },
    summitPad: { radius: 16, blend: 12 },
    trails: { ...DEFAULT_TRAILS, trailheads: DEFAULT_MASSIF.paths, extraPeaks: 0 },
    massif: DEFAULT_MASSIF,
  },
  vegetation: 'jungle',
};

/** The islands in play. Only Ashpeak for now, while it's built out. */
export const ISLANDS: readonly IslandSpec[] = [ASHPEAK];

/**
 * Parked islands, out of play while Ashpeak is built out (add them back to
 * ISLANDS to bring them back). Moved out past the bigger Ashpeak.
 */
export const PARKED_ISLANDS: readonly IslandSpec[] = [
  {
    // A long grassy ridge: the radio mast's hilltop.
    id: 'harrow',
    name: 'Harrow Ridge',
    center: { x: 900, z: -200 },
    params: {
      ...DEFAULT_ISLAND,
      ...sized(500),
      radius: 175,
      coastWarp: 0.3,
      hillHeight: 20,
      peakHeight: 40,
      summitPad: { radius: 14, blend: 14 },
      trails: { ...DEFAULT_TRAILS, trailheads: 2, extraPeaks: 1 },
    },
    vegetation: 'jungle',
  },
  {
    // Low and lush: a lagoon on one side, the canopy labs in the forest.
    id: 'glasswater',
    name: 'Glasswater',
    center: { x: -150, z: -900 },
    params: {
      ...DEFAULT_ISLAND,
      ...sized(480),
      radius: 168,
      coastWarp: 0.4,
      baseHeight: 2.6,
      hillHeight: 11,
      peakHeight: 24,
      summitPad: { radius: 10, blend: 12 },
      lagoon: { radius: 40, depth: 3.2, offset: 0.52, channelWidth: 14, channelDepth: 2.6 },
      canopy: { radius: 11, blend: 10 },
      trails: { ...DEFAULT_TRAILS, trailheads: 3, extraPeaks: 1 },
    },
    vegetation: 'jungle',
  },
  {
    // Sheer sea cliffs on one side: the silo is sunk into the cliff top.
    id: 'gullcliff',
    name: 'Gullcliff',
    center: { x: -920, z: 180 },
    params: {
      ...DEFAULT_ISLAND,
      ...sized(540),
      radius: 190,
      hillHeight: 14,
      peakHeight: 48,
      summitPad: { radius: 12, blend: 14 },
      cliff: { halfAngle: 0.7, height: 26, footDepth: 9, padRadius: 10 },
      trails: { ...DEFAULT_TRAILS, trailheads: 2, extraPeaks: 1 },
    },
    vegetation: 'jungle',
  },
];

export interface Island {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly vegetation: string;
  readonly terrain: Terrain;
}

export interface Archipelago {
  readonly seed: number;
  readonly islands: readonly Island[];
  /** Players stay within ±bound on x and z. */
  readonly bound: number;
  /** Ground height anywhere: an island's heightmap, or the open seabed. */
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number): Vec3;
  slopeAt(x: number, z: number): number;
  trailDistanceAt(x: number, z: number): number;
  /** The island whose heightmap covers this point, if any. */
  islandAt(x: number, z: number): Island | null;
  /** The island closest to this point (by distance to its middle). */
  nearestIsland(x: number, z: number): Island;
}

/** Seed of island `index` in a match. */
export const islandSeed = (matchSeed: number, index: number) => deriveSeed(matchSeed, 50 + index);

export function generateArchipelago(seed: number, specs: readonly IslandSpec[] = ISLANDS): Archipelago {
  return assembleArchipelago(seed, specs, (spec, index) => generateIsland(islandSeed(seed, index), spec.params, spec.center));
}

export function snapshotArchipelago(world: Archipelago): TerrainSnapshot[] {
  return world.islands.map(({ terrain: { heights, trailDistance, trails, sites } }) => ({ heights, trailDistance, trails, sites }));
}

/** Restores data from the default world generator using this build's island specs. */
export function restoreArchipelago(seed: number, data: readonly TerrainSnapshot[]): Archipelago {
  if (!Array.isArray(data) || data.length !== ISLANDS.length) throw new Error('Invalid cached island count');
  return assembleArchipelago(seed, ISLANDS, (spec, index) => {
    const terrain = data[index];
    const size = spec.params.resolution ** 2;
    if (!(terrain?.heights instanceof Float32Array) || terrain.heights.length !== size ||
        !(terrain.trailDistance instanceof Float32Array) || terrain.trailDistance.length !== size ||
        !Array.isArray(terrain.trails?.trails) || !Array.isArray(terrain.trails.trailheads) ||
        !Array.isArray(terrain.trails.peaks) || !terrain.trails.summit || !terrain.sites?.summit) {
      throw new Error('Invalid cached terrain');
    }
    return restoreTerrain(islandSeed(seed, index), spec.params, spec.center, terrain);
  });
}

function assembleArchipelago(
  seed: number,
  specs: readonly IslandSpec[],
  terrainFor: (spec: IslandSpec, index: number) => Terrain,
): Archipelago {
  const islands: Island[] = specs.map((spec, index) => ({
    index,
    id: spec.id,
    name: spec.name,
    vegetation: spec.vegetation,
    terrain: terrainFor(spec, index),
  }));
  const boxes = islands.map((island) => {
    const t = island.terrain;
    const span = t.params.size;
    return { island, x0: t.originX, z0: t.originZ, x1: t.originX + span, z1: t.originZ + span };
  });

  const islandAt = (x: number, z: number): Island | null => {
    for (const b of boxes) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return b.island;
    return null;
  };
  const heightAt = (x: number, z: number): number => islandAt(x, z)?.terrain.heightAt(x, z) ?? -OPEN_SEA_DEPTH;
  const normalAt = (x: number, z: number): Vec3 => islandAt(x, z)?.terrain.normalAt(x, z) ?? { x: 0, y: 1, z: 0 };
  const slopeAt = (x: number, z: number): number => islandAt(x, z)?.terrain.slopeAt(x, z) ?? 0;
  const trailDistanceAt = (x: number, z: number): number =>
    islandAt(x, z)?.terrain.trailDistanceAt(x, z) ?? TRAIL_DISTANCE_MAX;

  let bound = 0;
  for (const b of boxes) bound = Math.max(bound, -b.x0, b.x1, -b.z0, b.z1);
  bound += 150;

  return {
    seed,
    islands,
    bound,
    heightAt,
    normalAt,
    slopeAt,
    trailDistanceAt,
    islandAt,
    nearestIsland(x, z) {
      let best = islands[0]!;
      let bestD = Infinity;
      for (const island of islands) {
        const d = Math.hypot(x - island.terrain.center.x, z - island.terrain.center.z);
        if (d < bestD) {
          bestD = d;
          best = island;
        }
      }
      return best;
    },
  };
}
