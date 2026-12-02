import { createRng } from './rng.ts';

/**
 * Droplet-based hydraulic erosion (after Hans Theobald Beyer, "Implementation
 * of a method for hydraulic erosion", 2015). Simulated rain droplets run
 * downhill, pick up sediment on steep stretches and drop it where they slow
 * down, carving gullies and ridges and filling valley floors.
 *
 * Deterministic: seeded RNG and only +, -, *, / and sqrt, so the client and
 * server get the same heights.
 */

export interface ErosionParams {
  /** Number of simulated droplets. */
  droplets: number;
  /** Max steps per droplet. */
  lifetime: number;
  /** 0 = droplets follow the slope exactly, 1 = they never turn. */
  inertia: number;
  /** Sediment a droplet can carry per unit of speed, water and drop. */
  capacity: number;
  minCapacity: number;
  /** Fraction of free capacity picked up per step. */
  erodeRate: number;
  /** Fraction of excess sediment dropped per step. */
  depositRate: number;
  evaporation: number;
  gravity: number;
  /** Erosion brush radius, in cells. */
  radius: number;
  /** Droplets only start above this height (no rain simulated on the seabed). */
  minStartHeight: number;
  /** Droplets that run below this height reach the sea and vanish with their sediment. */
  seaHeight: number;
}

export const DEFAULT_EROSION: ErosionParams = {
  droplets: 60_000,
  lifetime: 40,
  inertia: 0.08,
  capacity: 3.5,
  minCapacity: 0.01,
  erodeRate: 0.2,
  depositRate: 0.3,
  evaporation: 0.02,
  gravity: 6,
  radius: 3,
  minStartHeight: 1,
  seaHeight: 0,
};

/** Erodes `heights` (row-major, `res` × `res`) in place. */
export function erode(heights: Float32Array, res: number, seed: number, p: ErosionParams): void {
  const rng = createRng(seed);
  const brush = createBrush(p.radius);
  const max = res - 1;

  // Bilinear height and gradient (per cell) at a fractional grid position.
  let gh = 0;
  let ggx = 0;
  let ggz = 0;
  const sample = (x: number, z: number): void => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const i = iz * res + ix;
    const h00 = heights[i]!;
    const h10 = heights[i + 1]!;
    const h01 = heights[i + res]!;
    const h11 = heights[i + res + 1]!;
    ggx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
    ggz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
    gh = h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
  };

  for (let d = 0; d < p.droplets; d++) {
    let x = rng.next() * (max - 1);
    let z = rng.next() * (max - 1);
    sample(x, z);
    if (gh < p.minStartHeight) continue;

    let dirX = 0;
    let dirZ = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;

    for (let step = 0; step < p.lifetime; step++) {
      const ix = Math.floor(x);
      const iz = Math.floor(z);
      const fx = x - ix;
      const fz = z - iz;
      sample(x, z);
      const h = gh;

      dirX = dirX * p.inertia - ggx * (1 - p.inertia);
      dirZ = dirZ * p.inertia - ggz * (1 - p.inertia);
      const len = Math.sqrt(dirX * dirX + dirZ * dirZ);
      if (len < 1e-9) break;
      dirX /= len;
      dirZ /= len;
      x += dirX;
      z += dirZ;
      if (x < 0 || z < 0 || x >= max - 1 || z >= max - 1) break;

      sample(x, z);
      if (gh < p.seaHeight) break;
      const dh = gh - h;
      const capacity = Math.max(-dh * speed * water * p.capacity, p.minCapacity);
      const i = iz * res + ix;

      if (sediment > capacity || dh > 0) {
        // Fill pits up to the droplet's height, otherwise drop the excess.
        const amount = dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * p.depositRate;
        sediment -= amount;
        heights[i] = heights[i]! + amount * (1 - fx) * (1 - fz);
        heights[i + 1] = heights[i + 1]! + amount * fx * (1 - fz);
        heights[i + res] = heights[i + res]! + amount * (1 - fx) * fz;
        heights[i + res + 1] = heights[i + res + 1]! + amount * fx * fz;
      } else {
        // Never dig deeper than the drop, or droplets carve holes.
        const amount = Math.min((capacity - sediment) * p.erodeRate, -dh);
        for (let b = 0; b < brush.dx.length; b++) {
          const bx = ix + brush.dx[b]!;
          const bz = iz + brush.dz[b]!;
          if (bx < 0 || bz < 0 || bx > max || bz > max) continue;
          const j = bz * res + bx;
          heights[j] = heights[j]! - amount * brush.w[b]!;
        }
        sediment += amount;
      }

      speed = Math.sqrt(Math.max(0, speed * speed - dh * p.gravity));
      water *= 1 - p.evaporation;
    }
  }
}

function createBrush(radius: number): { dx: Int8Array; dz: Int8Array; w: Float32Array } {
  const dx: number[] = [];
  const dz: number[] = [];
  const w: number[] = [];
  const r = Math.ceil(radius);
  let total = 0;
  for (let z = -r; z <= r; z++) {
    for (let x = -r; x <= r; x++) {
      const dist = Math.sqrt(x * x + z * z);
      if (dist >= radius) continue;
      dx.push(x);
      dz.push(z);
      w.push(radius - dist);
      total += radius - dist;
    }
  }
  return { dx: Int8Array.from(dx), dz: Int8Array.from(dz), w: Float32Array.from(w, (v) => v / total) };
}
