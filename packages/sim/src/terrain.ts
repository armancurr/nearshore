import { createRng } from './rng.ts';
import { clamp, createNoise2D, deriveSeed, fbm, lerp, smoothstep } from './noise.ts';

/**
 * Island heightmap (§3: one template, varied per island by noise). Pure and
 * deterministic: the server uses the same heights for movement validation, the
 * client for rendering and Rapier collision.
 */

export const SEA_LEVEL = 0;

export interface IslandParams {
  /** Side length of the square heightmap, in meters, centered on the origin. */
  size: number;
  /** Vertices per side. */
  resolution: number;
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
}

export const DEFAULT_ISLAND: IslandParams = {
  size: 640,
  resolution: 321,
  radius: 230,
  coastWarp: 0.35,
  baseHeight: 3,
  hillHeight: 24,
  peakHeight: 78,
  seabedDepth: 14,
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Terrain {
  readonly seed: number;
  readonly params: IslandParams;
  /** Row-major heights: `heights[iz * resolution + ix]`. */
  readonly heights: Float32Array;
  /** Distance between neighboring vertices, in meters. */
  readonly cellSize: number;
  /** World x/z of vertex (0, 0). */
  readonly origin: number;
  /** Bilinear height at a world position (clamped to the heightmap edge). */
  heightAt(x: number, z: number): number;
  /** Unit surface normal at a world position. */
  normalAt(x: number, z: number): Vec3;
  /** Slope in degrees (0 = flat). */
  slopeAt(x: number, z: number): number;
}

export function generateIsland(seed: number, params: IslandParams = DEFAULT_ISLAND): Terrain {
  const { size, resolution: res, radius } = params;
  const cellSize = size / (res - 1);
  const origin = -size / 2;

  const coastNoise = createNoise2D(deriveSeed(seed, 1));
  const hillNoise = createNoise2D(deriveSeed(seed, 2));
  const ridgeNoise = createNoise2D(deriveSeed(seed, 3));
  const rng = createRng(deriveSeed(seed, 4));
  const peakAngle = rng.next() * Math.PI * 2;
  const peakDist = rng.next() * radius * 0.3;
  const peakX = Math.cos(peakAngle) * peakDist;
  const peakZ = Math.sin(peakAngle) * peakDist;
  const peakRadius = radius * 0.5;

  const heights = new Float32Array(res * res);
  for (let iz = 0; iz < res; iz++) {
    const z = origin + iz * cellSize;
    for (let ix = 0; ix < res; ix++) {
      const x = origin + ix * cellSize;
      const warp = fbm(coastNoise, x / 140, z / 140, 3) * params.coastWarp;
      const rn = (Math.hypot(x, z) / radius) * (1 + warp);
      const land = smoothstep(1.05, 0.7, rn);
      const inland = smoothstep(0.95, 0.35, rn);
      const hills = fbm(hillNoise, x / 110, z / 110, 4) * 0.5 + 0.5;
      const ridged = 1 - Math.abs(fbm(ridgeNoise, x / 60, z / 60, 4));
      const dp = Math.hypot(x - peakX, z - peakZ) / peakRadius;
      const peak = Math.exp(-dp * dp * 2.2);
      const landHeight =
        params.baseHeight +
        hills * params.hillHeight * inland +
        params.peakHeight * peak * (0.7 + 0.3 * ridged);
      heights[iz * res + ix] = lerp(-params.seabedDepth, landHeight, land);
    }
  }

  const sample = (ix: number, iz: number): number =>
    heights[clamp(iz, 0, res - 1) * res + clamp(ix, 0, res - 1)]!;

  const heightAt = (x: number, z: number): number => {
    const gx = clamp((x - origin) / cellSize, 0, res - 1);
    const gz = clamp((z - origin) / cellSize, 0, res - 1);
    const ix = Math.min(Math.floor(gx), res - 2);
    const iz = Math.min(Math.floor(gz), res - 2);
    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = sample(ix, iz);
    const h10 = sample(ix + 1, iz);
    const h01 = sample(ix, iz + 1);
    const h11 = sample(ix + 1, iz + 1);
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
  };

  const normalAt = (x: number, z: number): Vec3 => {
    const d = cellSize;
    const dx = (heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d);
    const dz = (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d);
    const len = Math.hypot(dx, 1, dz);
    return { x: -dx / len, y: 1 / len, z: -dz / len };
  };

  const slopeAt = (x: number, z: number): number =>
    (Math.acos(clamp(normalAt(x, z).y, -1, 1)) * 180) / Math.PI;

  return { seed, params, heights, cellSize, origin, heightAt, normalAt, slopeAt };
}

/**
 * A flat spot just above the beach. Deterministic per seed; Phase 4 replaces
 * this with per-player spawn slots.
 */
export function findSpawnPoint(terrain: Terrain, seed: number): Vec3 {
  const rng = createRng(deriveSeed(seed, 5));
  const r = terrain.params.radius;
  let best: Vec3 | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < 4000; i++) {
    const a = rng.next() * Math.PI * 2;
    const d = (0.5 + rng.next() * 0.6) * r;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const y = terrain.heightAt(x, z);
    const slope = terrain.slopeAt(x, z);
    if (y >= 1.5 && y <= 6 && slope < 12) return { x, y, z };
    const score = Math.abs(y - 3) + slope;
    if (y > SEA_LEVEL && score < bestScore) {
      bestScore = score;
      best = { x, y, z };
    }
  }
  return best ?? { x: 0, y: terrain.heightAt(0, 0), z: 0 };
}
