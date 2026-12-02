import { createRng } from './rng.ts';
import { createNoise2D, deriveSeed, fbm, lerp, smoothstep } from './noise.ts';
import type { Terrain } from './terrain.ts';

/**
 * Deterministic vegetation scatter (§3: "random vegetation scatter"). Layers
 * come from content definitions; this only decides where things go. Each layer
 * gets its own RNG stream so adding a layer never reshuffles the others.
 */

export type Habitat = 'forest' | 'open' | 'any';

/** Structural subset of a content vegetation layer that scatter needs. */
export interface ScatterLayer {
  readonly models: readonly string[];
  /** Relative pick weight per model; equal if omitted. */
  readonly weights?: readonly number[] | undefined;
  /** Instances per 100 m² where the rules allow it. */
  readonly density: number;
  /** Allowed terrain height range [min, max], in meters. */
  readonly height: readonly [number, number];
  readonly maxSlopeDeg: number;
  readonly habitat: Habitat;
  readonly scale: readonly [number, number];
  /** How far to sink the model into the ground, so bases never float on slopes. */
  readonly sink: number;
  /** Extra sink as a fraction of the instance scale (0 if omitted). */
  readonly sinkScale?: number | undefined;
  /** Keep instances at least this far from a trail centerline, in meters. */
  readonly trailClearance: number;
  /**
   * 0 = spread evenly; 1 = grow in drifts and groves with bare gaps between
   * (density is modulated by a per-layer noise field).
   */
  readonly clumping?: number | undefined;
  /** Typical size of a drift or grove, in meters. */
  readonly patchScale?: number | undefined;
}

export interface Placement {
  /** Index into `layer.models`. */
  model: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
}

/** Above this value of the forest field, a point counts as forest. */
export const FOREST_THRESHOLD = 0.5;

/** Forest density field in [0, 1]: big patches of jungle with clearings between. */
export function createForestField(seed: number): (x: number, z: number) => number {
  const noise = createNoise2D(deriveSeed(seed, 100));
  return (x, z) => fbm(noise, x / 90, z / 90, 3) * 0.5 + 0.5;
}

/** The forest field of one island, in world coordinates (the field itself lives in the island's frame). */
export function islandForestField(terrain: Pick<Terrain, 'seed' | 'center'>): (x: number, z: number) => number {
  const field = createForestField(terrain.seed);
  const { x: cx, z: cz } = terrain.center;
  return (x, z) => field(x - cx, z - cz);
}

export function scatterLayer(terrain: Terrain, layer: ScatterLayer, layerIndex: number): Placement[] {
  const seed = deriveSeed(terrain.seed, 1000 + layerIndex);
  const rng = createRng(seed);
  const forest = islandForestField(terrain);
  const out: Placement[] = [];

  // Jittered grid: one candidate per cell keeps a rough minimum spacing.
  const cell = Math.sqrt(100 / layer.density);
  const { originX, originZ } = terrain;
  const { x: cx0, z: cz0 } = terrain.center;
  const cells = Math.floor(terrain.params.size / cell);
  const [minH, maxH] = layer.height;
  const pickModel = createPicker(layer.models.length, layer.weights);
  const clumping = layer.clumping ?? 0;
  const patchScale = layer.patchScale ?? 20;
  const patchNoise = clumping > 0 ? createNoise2D(deriveSeed(terrain.seed, 300 + layerIndex)) : null;

  for (let cz = 0; cz < cells; cz++) {
    for (let cx = 0; cx < cells; cx++) {
      // Always draw the same number of values per cell so rules don't shift the stream.
      const jx = rng.next();
      const jz = rng.next();
      const pick = rng.next();
      const rot = rng.next();
      const scl = rng.next();
      const keep = rng.next();

      const x = originX + (cx + jx) * cell;
      const z = originZ + (cz + jz) * cell;
      const h = terrain.heightAt(x, z);
      if (h < minH || h > maxH) continue;
      if (terrain.slopeAt(x, z) > layer.maxSlopeDeg) continue;
      if (layer.trailClearance > 0 && terrain.trailDistanceAt(x, z) < layer.trailClearance) continue;

      let p = 1;
      if (layer.habitat !== 'any') {
        const f = forest(x, z);
        // Soft edge: probability ramps across ±0.08 of the threshold.
        const t = (f - FOREST_THRESHOLD) / 0.08;
        const inForest = Math.min(1, Math.max(0, 0.5 + t * 0.5));
        p = layer.habitat === 'forest' ? inForest : 1 - inForest;
      }
      if (patchNoise) {
        const f = fbm(patchNoise, (x - cx0) / patchScale, (z - cz0) / patchScale, 2) * 0.5 + 0.5;
        p *= lerp(1, smoothstep(0.32, 0.68, f), clumping);
      }
      if (keep >= p) continue;

      const scale = lerp(layer.scale[0], layer.scale[1], scl);
      out.push({
        model: pickModel(pick),
        x,
        y: h - layer.sink - (layer.sinkScale ?? 0) * scale,
        z,
        rotY: rot * Math.PI * 2,
        scale,
      });
    }
  }
  return out;
}

/** Maps a uniform [0, 1) value to a model index, honoring optional weights. */
function createPicker(count: number, weights: readonly number[] | undefined): (u: number) => number {
  if (!weights || weights.length !== count) {
    return (u) => Math.min(count - 1, Math.floor(u * count));
  }
  const total = weights.reduce((a, b) => a + b, 0);
  const cumulative: number[] = [];
  let acc = 0;
  for (const w of weights) {
    acc += w / total;
    cumulative.push(acc);
  }
  return (u) => {
    const i = cumulative.findIndex((c) => u < c);
    return i === -1 ? count - 1 : i;
  };
}
