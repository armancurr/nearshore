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

export type SiteSlotName = 'summit';

export interface Terrain {
  readonly seed: number;
  readonly params: IslandParams;
  /** Row-major heights: `heights[iz * resolution + ix]`. */
  readonly heights: Float32Array;
  /** Distance between neighboring vertices, in meters. */
  readonly cellSize: number;
  /** World x/z of vertex (0, 0). */
  readonly origin: number;
  /** Trails from the beaches to the peaks. */
  readonly trails: TrailNetwork;
  /** Level pads for escape sites, by slot. */
  readonly sites: Readonly<Record<SiteSlotName, SiteSlot>>;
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

/** Bilinear sampler over a row-major grid. */
export function createGridSampler(
  values: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
): (x: number, z: number) => number {
  return (x, z) => {
    const gx = clamp((x - origin) / cellSize, 0, res - 1);
    const gz = clamp((z - origin) / cellSize, 0, res - 1);
    const ix = Math.min(Math.floor(gx), res - 2);
    const iz = Math.min(Math.floor(gz), res - 2);
    const fx = gx - ix;
    const fz = gz - iz;
    const i = iz * res + ix;
    return lerp(lerp(values[i]!, values[i + 1]!, fx), lerp(values[i + res]!, values[i + res + 1]!, fx), fz);
  };
}

export function generateIsland(seed: number, params: IslandParams = DEFAULT_ISLAND): Terrain {
  const { size, resolution: res } = params;
  const cellSize = size / (res - 1);
  const origin = -size / 2;

  // 1. Shape on the coarse grid, then erosion.
  const shapeRes = params.shapeResolution;
  const shapeCell = size / (shapeRes - 1);
  const shape = islandShape(seed, params, shapeRes, shapeCell, origin);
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

  // 3. A level pad on the summit for its escape site, before the trails, so
  //    the main trail climbs onto the pad.
  const summit = flattenPad(heights, res, cellSize, origin, params.summitPad.radius, params.summitPad.blend);

  // 4. Trails, planned on the uncut ground and then cut in.
  const trails = planTrails(
    createGridSampler(heights, res, cellSize, origin),
    size,
    deriveSeed(seed, 8),
    params.trails,
  );
  const trailDistance = carveTrails(
    heights,
    res,
    cellSize,
    origin,
    trails.trails,
    params.trails,
    TRAIL_DISTANCE_MAX,
  );

  const heightAt = createGridSampler(heights, res, cellSize, origin);
  const trailDistanceAt = createGridSampler(trailDistance, res, cellSize, origin);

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
    seed,
    params,
    heights,
    cellSize,
    origin,
    trails,
    sites: { summit },
    trailDistance,
    heightAt,
    normalAt,
    slopeAt,
    trailDistanceAt,
  };
}

/**
 * Levels a disc around the highest point to the mean height inside it (cuts
 * the top, fills the shoulders) and eases back into the hillside over `blend`.
 */
function flattenPad(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  radius: number,
  blend: number,
): SiteSlot {
  let top = 0;
  for (let i = 1; i < heights.length; i++) if (heights[i]! > heights[top]!) top = i;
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

/** Noise-based island shape: beach ring, rolling hills, one ridged peak. */
function islandShape(
  seed: number,
  params: IslandParams,
  res: number,
  cellSize: number,
  origin: number,
): Float32Array {
  const { radius } = params;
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
      const land = smoothstep(1.05, 0.7, rn);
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
        params.peakHeight * peak * (0.75 + 0.25 * ridged * ridged);
      heights[iz * res + ix] = lerp(-params.seabedDepth, landHeight, land);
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
  const starts = terrain.trails.trails.filter((t) => t.kind !== 'peak');
  if (starts.length === 0) {
    const y = terrain.heightAt(0, 0);
    return { x: 0, y, z: 0, yaw: 0 };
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
