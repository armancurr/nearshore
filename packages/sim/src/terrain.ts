import { createRng } from './rng.ts';
import { clamp, createNoise2D, deriveSeed, fbm, lerp, smoothstep } from './noise.ts';
import {
  DEFAULT_EROSION,
  DEFAULT_THERMAL,
  blurPass,
  erode,
  thermalErode,
  type ErosionParams,
  type ThermalParams,
} from './erosion.ts';
import { carveTrails, DEFAULT_TRAILS, planTrails, type TrailNetwork, type TrailParams } from './trails.ts';
import { createForestField, FOREST_THRESHOLD } from './scatter.ts';
import { createMassif, type Massif, type MassifParams } from './massif.ts';

/**
 * Island heightmap (§3: one template, varied per island by noise). Pure and
 * deterministic: the server uses the same heights for movement validation, the
 * client for rendering and Rapier collision.
 *
 * Pipeline: noise shape on a coarse grid → hydraulic erosion (gullies) →
 * thermal erosion (no slope steeper than the talus angle) → bicubic upsample
 * to the final grid plus fine detail → trails planned and cut in.
 */

export const SEA_LEVEL = 0;

export interface IslandParams {
  /** Side length of the square heightmap, in meters, centered on the origin. */
  size: number;
  /** Vertices per side of the final heightmap. */
  resolution: number;
  /** Vertices per side of the coarse grid the shape and erosion run on. */
  shapeResolution: number;
  /** Nominal coastline radius, in meters. */
  radius: number;
  /** How irregular the coastline is (0 = circle). */
  coastWarp: number;
  /** Height of the flat lowland just inside the beach. */
  baseHeight: number;
  /** Extra height of rolling inland hills. */
  hillHeight: number;
  /** Height of the main peak (the summit escape slot lives up here later). */
  peakHeight: number;
  /** Depth of the seabed around the island. */
  seabedDepth: number;
  /** Amplitude of the fine surface detail added after upsampling, in meters. */
  detail: number;
  erosion: ErosionParams;
  thermal: ThermalParams;
  trails: TrailParams;
  /** Flat pad cut into the summit for the summit escape site (§3 escape slots). */
  summitPad: { radius: number; blend: number };
  /** A stretch of sea cliff on one side of the island, with a pad on top (cliff slot). */
  cliff?: CliffParams | undefined;
  /** A sheltered lagoon basin with a channel out to the sea (lagoon slot). */
  lagoon?: LagoonParams | undefined;
  /** A level clearing deep in the forest (canopy slot). */
  canopy?: { radius: number; blend: number } | undefined;
  /**
   * A tall mountain of unclimbable cliff tiers in the middle, reached only by
   * the paths cut into it (replaces the planned trail network).
   */
  massif?: MassifParams | undefined;
  /** Where the beach ends and the land is at full height, in normalized coast distance (defaults to `BEACH`). */
  beach?: { back: number; landFull: number } | undefined;
}

export interface CliffParams {
  /** Half-width of the cliff stretch, as an angle around the island center (radians). */
  halfAngle: number;
  /** Height of the cliff top above the sea, in meters. */
  height: number;
  /** Depth of the sea at the cliff foot, in meters. */
  footDepth: number;
  /** Radius of the level pad on the cliff top. */
  padRadius: number;
}

export interface LagoonParams {
  /** Basin radius, in meters. */
  radius: number;
  /** Water depth in the middle of the basin. */
  depth: number;
  /** Basin center, as a fraction of the coastline radius out from the island center. */
  offset: number;
  /** Width and depth of the channel out to the sea. */
  channelWidth: number;
  channelDepth: number;
}

export const DEFAULT_ISLAND: IslandParams = {
  size: 640,
  resolution: 641,
  shapeResolution: 321,
  radius: 230,
  coastWarp: 0.35,
  baseHeight: 3,
  hillHeight: 16,
  peakHeight: 58,
  seabedDepth: 14,
  detail: 0.12,
  erosion: DEFAULT_EROSION,
  thermal: DEFAULT_THERMAL,
  trails: DEFAULT_TRAILS,
  summitPad: { radius: 17, blend: 16 },
};

/** The trail distance field is exact up to this far from a trail. */
export const TRAIL_DISTANCE_MAX = 16;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A level building site cut into the terrain, where an escape can be placed. */
export interface SiteSlot {
  x: number;
  /** Ground height of the level pad. */
  y: number;
  z: number;
  /** Radius of the level part, in meters. */
  radius: number;
}

export type SiteSlotName = 'summit' | 'cliff' | 'lagoon' | 'canopy';

export interface IslandSites {
  /** Level pad on the highest point; every island has one. */
  readonly summit: SiteSlot;
  /** Level pad on a sea-cliff top; `y` is the pad height. */
  readonly cliff?: SiteSlot & { readonly yaw: number };
  /** Lagoon basin: `y` is the floor at its center; `shore` is where the trail reaches the water. */
  readonly lagoon?: SiteSlot & { readonly shore: Vec3 };
  /** Level clearing in the forest. */
  readonly canopy?: SiteSlot;
}

export interface Terrain {
  readonly seed: number;
  readonly params: IslandParams;
  /** Row-major heights: `heights[iz * resolution + ix]`. */
  readonly heights: Float32Array;
  /** Distance between neighboring vertices, in meters. */
  readonly cellSize: number;
  /** World x of vertex (0, 0). */
  readonly originX: number;
  /** World z of vertex (0, 0). */
  readonly originZ: number;
  /** World position of the island's middle (the heightmap is centered on it). */
  readonly center: { readonly x: number; readonly z: number };
  /** Trails from the beaches to the peaks. */
  readonly trails: TrailNetwork;
  /** Level pads for escape sites, by slot. */
  readonly sites: IslandSites;
  /** Per vertex: distance to the nearest trail centerline, capped at TRAIL_DISTANCE_MAX. */
  readonly trailDistance: Float32Array;
  /** Bilinear height at a world position (clamped to the heightmap edge). */
  heightAt(x: number, z: number): number;
  /** Unit surface normal at a world position. */
  normalAt(x: number, z: number): Vec3;
  /** Slope in degrees (0 = flat). */
  slopeAt(x: number, z: number): number;
  /** Distance to the nearest trail centerline, in meters (capped). */
  trailDistanceAt(x: number, z: number): number;
}

/** Generated data that can be structured-cloned without the sampling closures. */
export type TerrainSnapshot = Pick<Terrain, 'heights' | 'trailDistance' | 'trails' | 'sites'>;

/** Bilinear sampler over a row-major grid. */
export function createGridSampler(
  values: Float32Array,
  res: number,
  cellSize: number,
  originX: number,
  originZ: number = originX,
): (x: number, z: number) => number {
  return (x, z) => {
    const gx = clamp((x - originX) / cellSize, 0, res - 1);
    const gz = clamp((z - originZ) / cellSize, 0, res - 1);
    const ix = Math.min(Math.floor(gx), res - 2);
    const iz = Math.min(Math.floor(gz), res - 2);
    const fx = gx - ix;
    const fz = gz - iz;
    const i = iz * res + ix;
    return lerp(lerp(values[i]!, values[i + 1]!, fx), lerp(values[i + res]!, values[i + res + 1]!, fx), fz);
  };
}

/** Width of the band along the heightmap edge that is eased down to the seabed, in meters. */
const EDGE_FADE = 24;

/**
 * Generates one island. Everything is built in the island's own frame
 * (centered on the origin) and then moved to `center`, so the same seed and
 * params give the same island wherever it sits in the archipelago.
 */
export function generateIsland(
  seed: number,
  params: IslandParams = DEFAULT_ISLAND,
  center: { x: number; z: number } = { x: 0, z: 0 },
): Terrain {
  const { size, resolution: res } = params;
  const cellSize = size / (res - 1);
  const origin = -size / 2;

  // 1. Shape on the coarse grid, then erosion.
  const shapeRes = params.shapeResolution;
  const shapeCell = size / (shapeRes - 1);
  // A massif's mountain goes into the shape, so it erodes like any hill; its cliffs come after.
  const massif = params.massif ? createMassif(deriveSeed(seed, 14), params.massif) : null;
  const shape = islandShape(seed, params, shapeRes, shapeCell, origin, massif);
  const uneroded = shape.slice();
  erode(shape, shapeRes, deriveSeed(seed, 6), params.erosion);
  // Erosion shapes the hills; the beach and seabed keep their smooth shape,
  // and land never erodes below sea level (no stray inland ponds).
  for (let i = 0; i < shape.length; i++) {
    const before = uneroded[i]!;
    let h = lerp(before, shape[i]!, smoothstep(0.5, 5, before));
    if (before > 0.5) h = Math.max(h, Math.min(before, 0.6));
    shape[i] = h;
  }
  thermalErode(shape, shapeRes, shapeCell, params.thermal);
  // Wash out droplet speckle on land; keeps ridges rounded rather than crinkled.
  blurPass(shape, shapeRes, (i) => smoothstep(1, 4, uneroded[i]!) * 0.6);

  // 2. Bicubic upsample to the final grid, plus fine detail on land.
  const detailNoise = createNoise2D(deriveSeed(seed, 7));
  const heights = new Float32Array(res * res);
  const scale = cellSize / shapeCell;
  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      let h = bicubic(shape, shapeRes, ix * scale, iz * scale);
      const x = origin + ix * cellSize;
      const z = origin + iz * cellSize;
      const land = smoothstep(-1, 2, h);
      h += fbm(detailNoise, x / 12, z / 12, 3) * params.detail * land;
      heights[iz * res + ix] = h;
    }
  }

  // 3. Coast features that erosion would wear away: sea cliffs and a lagoon.
  //    Then the outer band eases down to the seabed, so islands meet the open sea seamlessly.
  const rng = createRng(deriveSeed(seed, 10));
  const coast = createCoastField(seed, params);
  const cliffAngle = rng.next() * Math.PI * 2;
  // The lagoon faces away from the cliff, so the two never fight.
  const lagoonAngle = cliffAngle + Math.PI + (rng.next() - 0.5) * 1.2;
  if (params.cliff) cutCliff(heights, res, cellSize, origin, params, params.cliff, cliffAngle, coast, seed);
  const lagoon = params.lagoon ? cutLagoon(heights, res, cellSize, origin, params, params.lagoon, lagoonAngle, seed) : null;
  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      const edge = Math.min(ix, iz, res - 1 - ix, res - 1 - iz) * cellSize;
      const i = iz * res + ix;
      heights[i] = lerp(-params.seabedDepth, heights[i]!, smoothstep(0, EDGE_FADE, edge));
    }
  }

  // 3b. The massif's cliff bands, after erosion so they stay sheer.
  if (massif) massif.raise(heights, res, cellSize, origin);

  // 4. Level pads for escape sites, before the trails, so trails climb onto them.
  const summit = flattenPad(heights, res, cellSize, origin, params.summitPad.radius, params.summitPad.blend, massif?.center);
  let cliff: (SiteSlot & { yaw: number }) | null = null;
  if (params.cliff) {
    const at = cliffPadCenter(params, params.cliff, cliffAngle, coast);
    const pad = flattenPad(heights, res, cellSize, origin, params.cliff.padRadius, 8, at);
    // Local +z of the site points out to sea, over the cliff edge.
    cliff = { ...pad, yaw: Math.atan2(Math.cos(cliffAngle), Math.sin(cliffAngle)) };
  }
  let canopy: SiteSlot | null = null;
  if (params.canopy) {
    const at = findCanopySpot(heights, res, cellSize, origin, seed, summit, lagoon);
    if (at) canopy = flattenPad(heights, res, cellSize, origin, params.canopy.radius, params.canopy.blend, at);
  }

  // 5. Trails, planned on the uncut ground and then cut in: beaches to the
  //    summit, branches to the other peaks and to every escape slot.
  const destinations = [cliff, canopy, lagoon?.shore].filter((d): d is { x: number; y: number; z: number } => d !== null && d !== undefined);
  const ground = createGridSampler(heights, res, cellSize, origin);
  const localTrails = massif
    ? massif.planTrails(ground, summit, size, deriveSeed(seed, 8), params.trails)
    : planTrails(ground, size, deriveSeed(seed, 8), params.trails, destinations);
  const trailDistance = carveTrails(
    heights,
    res,
    cellSize,
    origin,
    localTrails.trails,
    params.trails,
    TRAIL_DISTANCE_MAX,
    massif ? (x, z) => massif.bankSlopeAt(x, z, params.trails.bankSlope) : undefined,
  );

  // 6. Into world space.
  const cx = center.x;
  const cz = center.z;
  const move = <T extends { x: number; z: number }>(p: T): T => ({ ...p, x: p.x + cx, z: p.z + cz });
  const trails: TrailNetwork = {
    trails: localTrails.trails.map((t) => ({ kind: t.kind, points: t.points.map(move) })),
    trailheads: localTrails.trailheads.map(move),
    summit: move(localTrails.summit),
    peaks: localTrails.peaks.map(move),
  };
  const sites: IslandSites = {
    summit: move(summit),
    ...(cliff ? { cliff: move(cliff) } : {}),
    ...(lagoon ? { lagoon: { ...move(lagoon.slot), shore: move(lagoon.shore) } } : {}),
    ...(canopy ? { canopy: move(canopy) } : {}),
  };

  return restoreTerrain(seed, params, center, { heights, trailDistance, trails, sites });
}

export function restoreTerrain(
  seed: number,
  params: IslandParams,
  center: Terrain['center'],
  snapshot: TerrainSnapshot,
): Terrain {
  const res = params.resolution;
  const cellSize = params.size / (res - 1);
  const originX = center.x - params.size / 2;
  const originZ = center.z - params.size / 2;
  const { heights, trailDistance } = snapshot;
  const heightAt = createGridSampler(heights, res, cellSize, originX, originZ);
  const trailDistanceAt = createGridSampler(trailDistance, res, cellSize, originX, originZ);

  const normalAt = (x: number, z: number): Vec3 => {
    const d = cellSize;
    const dx = (heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d);
    const dz = (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d);
    const len = Math.hypot(dx, 1, dz);
    return { x: -dx / len, y: 1 / len, z: -dz / len };
  };

  const slopeAt = (x: number, z: number): number =>
    (Math.acos(clamp(normalAt(x, z).y, -1, 1)) * 180) / Math.PI;

  return {
    ...snapshot,
    seed,
    params,
    cellSize,
    originX,
    originZ,
    center: { x: center.x, z: center.z },
    heightAt,
    normalAt,
    slopeAt,
    trailDistanceAt,
  };
}

/**
 * Normalized distance from the island center to a point, against the
 * coastline (1 ≈ where the beach meets the sea). Matches the shape noise.
 */
function createCoastField(seed: number, params: IslandParams): (x: number, z: number) => number {
  const coastNoise = createNoise2D(deriveSeed(seed, 1));
  return (x, z) => {
    const warp = fbm(coastNoise, x / 140, z / 140, 3) * params.coastWarp;
    return (Math.hypot(x, z) / params.radius) * (1 + warp);
  };
}

/** The coastline sits about here in normalized coast distance (the waterline of `BEACH`). */
const COAST_RN = 0.95;

/**
 * A sea cliff: on one side of the island the land keeps its height right up
 * to the shore and then drops sheer into deep water. Applied after erosion
 * (thermal erosion would grade it into a slope).
 */
function cutCliff(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  params: IslandParams,
  cliff: CliffParams,
  angle: number,
  coast: (x: number, z: number) => number,
  seed: number,
): void {
  const edgeNoise = createNoise2D(deriveSeed(seed, 11));
  const topNoise = createNoise2D(deriveSeed(seed, 12));
  for (let iz = 0; iz < res; iz++) {
    const z = origin + iz * cellSize;
    for (let ix = 0; ix < res; ix++) {
      const x = origin + ix * cellSize;
      const off = Math.abs(Math.atan2(Math.sin(Math.atan2(z, x) - angle), Math.cos(Math.atan2(z, x) - angle)));
      const w = smoothstep(cliff.halfAngle, cliff.halfAngle * 0.55, off);
      if (w <= 0) continue;
      // Meters inland from the cliff edge (negative = out at sea). Headlands and
      // coves at a large scale, crumbled rock at a small one.
      const inland =
        (COAST_RN - coast(x, z)) * params.radius +
        fbm(edgeNoise, x / 55, z / 55, 2) * 9 +
        fbm(edgeNoise, x / 8 + 17.1, z / 8 - 3.7, 2) * 1.4;
      const i = iz * res + ix;
      const h = heights[i]!;
      let target: number;
      if (inland < 0) {
        target = Math.min(h, -cliff.footDepth + Math.max(inland, -40) * 0.15);
      } else {
        // A steep face that rounds over at the top (with a ledge part-way up),
        // then a plateau that slopes gently inland.
        const top =
          cliff.height * (0.82 + 0.18 * fbm(topNoise, x / 70, z / 70, 2)) - Math.max(0, inland - 45) * 0.22;
        const t = clamp(inland / CLIFF_FACE_RUN, 0, 1);
        const ledge = 0.08 * smoothstep(0.35, 0.5, t) * (1 - smoothstep(0.5, 0.75, t));
        const face = Math.pow(smoothstep(0, 1, t), 0.65) - ledge;
        target = Math.max(h, lerp(-cliff.footDepth, top, face));
      }
      heights[i] = lerp(h, target, w);
    }
  }
}

/** Horizontal run of a cliff face from the waterline to the top edge, in meters. */
const CLIFF_FACE_RUN = 9;

/** Center of the cliff-top pad: on the cliff's middle bearing, a little back from the edge. */
function cliffPadCenter(
  params: IslandParams,
  cliff: CliffParams,
  angle: number,
  coast: (x: number, z: number) => number,
): { x: number; z: number } {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  // March out along the bearing to the cliff edge, then step back inland.
  let r = 0;
  while (r < params.size / 2 && coast(dx * r, dz * r) < COAST_RN) r += 1;
  const back = cliff.padRadius + 7;
  return { x: dx * (r - back), z: dz * (r - back) };
}

/**
 * A lagoon: a shallow sheltered basin cut into the lowland, joined to the
 * sea by a channel. Only ever lowers the ground, along banks that grade back
 * into the surrounding land.
 */
function cutLagoon(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  params: IslandParams,
  lagoon: LagoonParams,
  angle: number,
  seed: number,
): { slot: SiteSlot; shore: Vec3 } {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const dist = params.radius * lagoon.offset;
  const lx = dx * dist;
  const lz = dz * dist;
  const mouth = params.radius * 1.5;
  const shoreNoise = createNoise2D(deriveSeed(seed, 13));
  // Not a circle: stretched along the coast, with a wobbly shoreline.
  const along = { x: -dz, z: dx };
  for (let iz = 0; iz < res; iz++) {
    const z = origin + iz * cellSize;
    for (let ix = 0; ix < res; ix++) {
      const x = origin + ix * cellSize;
      const i = iz * res + ix;
      // Basin: flat-ish floor, sandy shelf, banks at a walkable grade beyond the rim.
      const rx = x - lx;
      const rz = z - lz;
      const a = rx * along.x + rz * along.z;
      const b = rx * dx + rz * dz;
      const d = Math.hypot(a / 1.35, b) * (1 + fbm(shoreNoise, x / 26, z / 26, 3) * 0.32);
      const basin =
        -lagoon.depth + (lagoon.depth + 0.6) * smoothstep(lagoon.radius * 0.35, lagoon.radius, d) + Math.max(0, d - lagoon.radius) * 0.35;
      // Channel: from the basin straight out to sea along the bearing.
      const t = clamp(((x - lx) * dx + (z - lz) * dz) / (mouth - dist), 0, 1);
      const cdist = Math.hypot(x - (lx + dx * (mouth - dist) * t), z - (lz + dz * (mouth - dist) * t));
      const channel = -lagoon.channelDepth + Math.max(0, cdist - lagoon.channelWidth / 2) * 0.4;
      heights[i] = Math.min(heights[i]!, basin, channel);
    }
  }
  // The trail ends on the landward rim, on the side facing the island's middle:
  // march inland from the middle until the ground is dry, then a few meters more.
  const sampler = createGridSampler(heights, res, cellSize, origin);
  let r = 0;
  while (r < dist && sampler(lx - dx * r, lz - dz * r) < 0.6) r += 1;
  const sx = lx - dx * (r + 4);
  const sz = lz - dz * (r + 4);
  return {
    slot: { x: lx, y: sampler(lx, lz), z: lz, radius: lagoon.radius },
    shore: { x: sx, y: sampler(sx, sz), z: sz },
  };
}

/**
 * A level spot deep in the forest for the canopy labs: gentle ground well
 * above the beach, away from the summit and the lagoon, where the forest
 * field is densest.
 */
function findCanopySpot(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  seed: number,
  summit: SiteSlot,
  lagoon: { slot: SiteSlot } | null,
): { x: number; z: number } | null {
  const forest = createForestField(seed);
  const at = createGridSampler(heights, res, cellSize, origin);
  let best: { x: number; z: number } | null = null;
  let bestScore = -Infinity;
  const step = 6;
  for (let z = origin + 30; z < -origin - 30; z += step) {
    for (let x = origin + 30; x < -origin - 30; x += step) {
      const h = at(x, z);
      if (h < 6 || h > 32) continue;
      const f = forest(x, z);
      if (f < FOREST_THRESHOLD + 0.08) continue;
      // Gentle ground over the whole pad.
      let rough = 0;
      for (const [ox, oz] of [[-8, 0], [8, 0], [0, -8], [0, 8]] as const) rough = Math.max(rough, Math.abs(at(x + ox, z + oz) - h));
      if (rough > 3.5) continue;
      if (Math.hypot(x - summit.x, z - summit.z) < 70) continue;
      if (lagoon && Math.hypot(x - lagoon.slot.x, z - lagoon.slot.z) < lagoon.slot.radius + 50) continue;
      const score = f - rough * 0.03;
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
  }
  return best;
}

/**
 * Levels a disc around the highest point (or `at`) to the mean height inside it (cuts
 * the top, fills the shoulders) and eases back into the hillside over `blend`.
 */
function flattenPad(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  radius: number,
  blend: number,
  at?: { x: number; z: number },
): SiteSlot {
  let top = 0;
  if (at) {
    const gx = clamp(Math.round((at.x - origin) / cellSize), 0, res - 1);
    const gz = clamp(Math.round((at.z - origin) / cellSize), 0, res - 1);
    top = gz * res + gx;
  } else {
    for (let i = 1; i < heights.length; i++) if (heights[i]! > heights[top]!) top = i;
  }
  const x = origin + (top % res) * cellSize;
  const z = origin + Math.floor(top / res) * cellSize;

  const reach = Math.ceil((radius + blend) / cellSize);
  const cx = top % res;
  const cz = Math.floor(top / res);
  let sum = 0;
  let count = 0;
  for (let iz = Math.max(0, cz - reach); iz <= Math.min(res - 1, cz + reach); iz++) {
    for (let ix = Math.max(0, cx - reach); ix <= Math.min(res - 1, cx + reach); ix++) {
      if (Math.hypot(ix - cx, iz - cz) * cellSize > radius) continue;
      sum += heights[iz * res + ix]!;
      count++;
    }
  }
  const y = sum / Math.max(count, 1);
  for (let iz = Math.max(0, cz - reach); iz <= Math.min(res - 1, cz + reach); iz++) {
    for (let ix = Math.max(0, cx - reach); ix <= Math.min(res - 1, cx + reach); ix++) {
      const d = Math.hypot(ix - cx, iz - cz) * cellSize;
      const t = smoothstep(radius + blend, radius, d);
      const i = iz * res + ix;
      heights[i] = lerp(heights[i]!, y, t);
    }
  }
  return { x, y, z, radius };
}

/**
 * The beach ring, in normalized coast distance (1 ≈ the nominal coastline):
 * the sea meets the sand at `waterline`, the sand rises to `top` meters by
 * `back` (about 45 m inland on a 230 m island), and the land is at full
 * height by `landFull`.
 */
const BEACH = { waterline: 0.95, back: 0.76, top: 2, landFull: 0.55 } as const;

/** Noise-based island shape: wide beach ring, rolling hills, one ridged peak. */
function islandShape(
  seed: number,
  params: IslandParams,
  res: number,
  cellSize: number,
  origin: number,
  massif: Massif | null,
): Float32Array {
  const { radius } = params;
  const beachShape = { ...BEACH, ...params.beach };
  const coastNoise = createNoise2D(deriveSeed(seed, 1));
  const hillNoise = createNoise2D(deriveSeed(seed, 2));
  const ridgeNoise = createNoise2D(deriveSeed(seed, 3));
  const warpNoise = createNoise2D(deriveSeed(seed, 9));
  const rng = createRng(deriveSeed(seed, 4));
  const peakAngle = rng.next() * Math.PI * 2;
  const peakDist = rng.next() * radius * 0.3;
  const peakX = Math.cos(peakAngle) * peakDist;
  const peakZ = Math.sin(peakAngle) * peakDist;
  const peakRadius = radius * 0.8;

  const heights = new Float32Array(res * res);
  for (let iz = 0; iz < res; iz++) {
    const z = origin + iz * cellSize;
    for (let ix = 0; ix < res; ix++) {
      const x = origin + ix * cellSize;
      const warp = fbm(coastNoise, x / 140, z / 140, 3) * params.coastWarp;
      const rn = (Math.hypot(x, z) / radius) * (1 + warp);
      const inland = smoothstep(0.95, 0.35, rn);
      // Domain warp so hills and ridges don't line up on the noise lattice.
      const wx = x + fbm(warpNoise, x / 120, z / 120, 2) * 30;
      const wz = z + fbm(warpNoise, x / 120 + 31.7, z / 120 - 12.3, 2) * 30;
      // Low gain: each fbm octave adds as much slope as the first, so few and soft.
      const hills = fbm(hillNoise, wx / 150, wz / 150, 3, 2, 0.35) * 0.5 + 0.5;
      // Soft ridges: few octaves, squared, so crests stay rounded.
      const ridged = 1 - Math.abs(fbm(ridgeNoise, wx / 110, wz / 110, 3, 2, 0.4));
      const dp = Math.hypot(x - peakX, z - peakZ) / peakRadius;
      const peak = Math.exp(-dp * dp * 2.2);
      const landHeight =
        params.baseHeight +
        hills * params.hillHeight * inland +
        params.peakHeight * peak * (0.75 + 0.25 * ridged * ridged) +
        (massif ? massif.base(x, z) : 0);
      // The seabed shelves up to the waterline, then a wide sand beach rises
      // gently to its back edge, then the land climbs away from it.
      const beach = BEACH.top * smoothstep(BEACH.waterline, beachShape.back, rn);
      const coastY = lerp(-params.seabedDepth, beach, smoothstep(BEACH.waterline + 0.12, BEACH.waterline, rn));
      heights[iz * res + ix] = lerp(coastY, landHeight, smoothstep(beachShape.back + 0.04, beachShape.landFull, rn));
    }
  }
  return heights;
}

/** Catmull-Rom bicubic sample of a row-major grid at fractional grid coordinates. */
function bicubic(values: Float32Array, res: number, gx: number, gz: number): number {
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const row = (z: number): number => {
    const r = clamp(z, 0, res - 1) * res;
    const p0 = values[r + clamp(ix - 1, 0, res - 1)]!;
    const p1 = values[r + clamp(ix, 0, res - 1)]!;
    const p2 = values[r + clamp(ix + 1, 0, res - 1)]!;
    const p3 = values[r + clamp(ix + 2, 0, res - 1)]!;
    return catmullRom(p0, p1, p2, p3, fx);
  };
  return catmullRom(row(iz - 1), row(iz), row(iz + 1), row(iz + 2), fz);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return (
    p1 +
    0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
  );
}

export interface SpawnPoint extends Vec3 {
  /** Yaw facing up the trail (0 = looking toward -z). */
  yaw: number;
}

/**
 * A trailhead on the beach, facing up the trail. Deterministic per seed;
 * Phase 4 replaces this with per-player spawn slots.
 */
export function findSpawnPoint(terrain: Terrain, seed: number): SpawnPoint {
  const starts = terrain.trails.trails.filter((t) => t.kind === 'main' || t.kind === 'trailhead');
  if (starts.length === 0) {
    const { x, z } = terrain.center;
    return { x, y: terrain.heightAt(x, z), z, yaw: 0 };
  }
  const trail = createRng(deriveSeed(seed, 5)).pick(starts);
  const start = trail.points[0]!;
  const ahead = trail.points[Math.min(10, trail.points.length - 1)]!;
  return {
    x: start.x,
    y: terrain.heightAt(start.x, start.z),
    z: start.z,
    // Camera yaw: 0 looks down -z, positive turns toward -x.
    yaw: Math.atan2(-(ahead.x - start.x), -(ahead.z - start.z)),
  };
}
