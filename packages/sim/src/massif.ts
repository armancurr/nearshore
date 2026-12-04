import { clamp, createNoise2D, deriveSeed, fbm, lerp, smoothstep, type Noise2D } from './noise.ts';
import { createRng } from './rng.ts';
import {
  chaikin,
  createTrailRouter,
  profile,
  resample,
  type Trail,
  type TrailNetwork,
  type TrailParams,
  type TrailPoint,
} from './trails.ts';

/**
 * A massif: a big eroded mountain in the middle of an island, girdled by
 * escarpments, sheer cliff bands that run all the way round it, like the
 * rim of a table mountain. The slopes between the bands are grass and loose
 * rock you can walk anywhere on; the bands themselves are steeper than the
 * character can climb (PLAYER_MOVEMENT.maxSlopeDeg), so the only ways up are
 * the ledges cut across them:
 *
 *  - Several beach paths, from evenly spread sides of the coast, switch back
 *    up the lower slopes and climb the lower escarpment (the Wall) on ledges,
 *    each on its own stretch of it.
 *  - Above the Wall they join the main path (it carries on from the first
 *    beach path), which climbs the upper escarpment on one long ledge to the
 *    summit plateau and its pad.
 *
 * Two stages, so the mountain looks weathered rather than extruded:
 *  1. `base`: the mountain without the bands, added to the island shape
 *     before erosion, so rain cuts gullies and spurs into it like any hill.
 *  2. `raise`: after erosion, the cliff bands are stacked on (erosion would
 *     grade them into walkable slopes), plus broken rock outcrops on the
 *     open slopes.
 *
 * Why the bands can't be climbed whatever the noise does: each band adds a
 * step of at least ~34 m over ~13 m of distance from the middle, and every
 * wobble in where it runs (outline, wander, gullies) depends on the bearing
 * alone. A shift that depends on the bearing alone swings a face round but
 * never makes it less steep, and the eroded ground under it slopes far less
 * than the step does.
 */

export interface MassifBand {
  /** Foot of the cliff, in (outline-warped) meters from the massif's middle. */
  radius: number;
  /** Horizontal run of the face, in meters. */
  run: number;
  /** Height of the face, in meters. */
  height: number;
  /** How much the height varies round the mountain (fraction of `height`). */
  variation: number;
}

export interface MassifParams {
  /**
   * The mountain under the bands, before erosion: (distance from the middle,
   * height) pairs going outward, ending at 0 where it meets the lowland.
   */
  profile: readonly (readonly [number, number])[];
  /** Escarpments from the bottom up: the Wall first, the summit cliffs last. */
  bands: readonly MassifBand[];
  /** Amplitude of the rolling relief on the slopes (before erosion), in meters. */
  relief: number;
  /** How far the outline strays from a circle, as a fraction of the distance. */
  warp: number;
  /** How far each escarpment's line wanders in and out, in meters. */
  bandWander: number;
  /** Depth of the gullies and buttresses ribbing the cliff faces, in meters. */
  gullies: number;
  /** Amplitude of the fluted rock texture on the faces, in meters. */
  flute: number;
  /** Amplitude of the bulges and hollows breaking up the faces, in meters. */
  faceRelief: number;
  /** Height of the rock beds stepping the cliff faces, in meters (0 = smooth faces). */
  bedding: number;
  /** Height of the scree banked against the foot of each cliff, in meters. */
  scree: number;
  /** Height of the steps in the rock outcrops on the open slopes, in meters (0 = none). */
  outcrops: number;
  /** Most the massif sits off the island's middle, in meters. */
  maxOffset: number;
  /** Grade the ledges climb at (rise over run). */
  grade: number;
  /** How far a ledge's centerline is set back into the face, in meters. */
  inset: number;
  /** Bank (rise over run) cut above and filled below the ledges, steeper than any face. */
  bankSlope: number;
  /** Beach paths, from evenly spread sides of the coast. */
  paths: number;
  /** How far round from its beach each path meets the Wall (radians). */
  approachSwing: number;
}

export const DEFAULT_MASSIF: MassifParams = {
  profile: [
    [0, 150],
    [100, 117],
    [112, 117],
    [202, 60],
    [215, 60],
    [320, 5],
    [365, 0],
  ],
  bands: [
    { radius: 215, run: 13, height: 40, variation: 0.15 },
    { radius: 112, run: 12, height: 58, variation: 0.12 },
  ],
  relief: 14,
  warp: 0.1,
  bandWander: 7,
  gullies: 5,
  flute: 0.5,
  faceRelief: 3.5,
  bedding: 16,
  scree: 6,
  outcrops: 6,
  maxOffset: 15,
  grade: 0.14,
  inset: 2,
  bankSlope: 5,
  paths: 3,
  approachSwing: 0.35,
};

export interface Massif {
  readonly params: MassifParams;
  /** Middle of the massif (local frame); the summit pad sits here. */
  readonly center: { readonly x: number; readonly z: number };
  /** The mountain without its cliff bands (local frame), to add to the island before erosion. */
  base(x: number, z: number): number;
  /** Adds the cliff bands and the rock outcrops to an eroded row-major heightmap, in place. */
  raise(heights: Float32Array, res: number, cellSize: number, origin: number): void;
  /** Bank slope for carving trails: `lowland` on the open slopes, steep across the escarpments. */
  bankSlopeAt(x: number, z: number, lowland: number): number;
  /**
   * The trail network: beach paths up to the main path, and the main path on
   * to `summit`. `ground` samples the finished heightmap before the trails are cut.
   */
  planTrails(
    ground: (x: number, z: number) => number,
    summit: TrailPoint,
    size: number,
    seed: number,
    trails: TrailParams,
  ): TrailNetwork;
}

const TAU = Math.PI * 2;
/** Samples per turn in the bearing lookup tables. */
const TABLE = 4096;
/** Spacing of the raw ledge points, in meters (smoothed and resampled to 1 m after). */
const STEP = 2;

/** A smooth periodic function of the bearing round the massif, roughly in [-1, 1]. */
function bearingNoise(noise: Noise2D, frequency: number, octaves: number): Float64Array {
  const t = new Float64Array(TABLE + 1);
  for (let j = 0; j <= TABLE; j++) {
    const a = (j / TABLE) * TAU;
    t[j] = clamp(fbm(noise, Math.cos(a) * frequency + 7.3, Math.sin(a) * frequency - 2.9, octaves) * 1.6, -1, 1);
  }
  return t;
}

function sampleTable(t: Float64Array, a: number): number {
  let p = (a / TAU) * TABLE;
  p = ((p % TABLE) + TABLE) % TABLE;
  const j = Math.floor(p);
  return lerp(t[j]!, t[j + 1]!, p - j);
}

/** Monotone cubic (Fritsch–Carlson) through (x, y) pairs, x increasing; flat beyond the ends. */
function monotoneCurve(points: readonly (readonly [number, number])[]): (x: number) => number {
  const n = points.length;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  const m: number[] = [0];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2);
  m.push(0);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i]!;
      m[i + 1] = k * b * d[i]!;
    }
  }
  return (x) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;
    let i = 0;
    while (x > xs[i + 1]!) i++;
    const h = xs[i + 1]! - xs[i]!;
    const t = (x - xs[i]!) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i]! +
      (t3 - 2 * t2 + t) * h * m[i]! +
      (-2 * t3 + 3 * t2) * ys[i + 1]! +
      (t3 - t2) * h * m[i + 1]!
    );
  };
}

export function createMassif(seed: number, params: MassifParams = DEFAULT_MASSIF): Massif {
  const { bands } = params;
  if (bands.length === 0) throw new Error('massif needs at least one band');
  const rng = createRng(deriveSeed(seed, 1));
  const offAngle = rng.next() * TAU;
  const offDist = Math.sqrt(rng.next()) * params.maxOffset;
  const center = { x: Math.cos(offAngle) * offDist, z: Math.sin(offAngle) * offDist };

  const mountain = monotoneCurve(params.profile);
  const extent = params.profile[params.profile.length - 1]![0];
  const warp = bearingNoise(createNoise2D(deriveSeed(seed, 2)), 1.1, 3);
  const wander = bands.map((_, k) => bearingNoise(createNoise2D(deriveSeed(seed, 10 + k)), 1.7, 2));
  // Buttresses and gullies: broad ones, and finer ribs on them.
  const buttresses = bands.map((_, k) => bearingNoise(createNoise2D(deriveSeed(seed, 20 + k)), 7, 3));
  const ribs = bands.map((_, k) => bearingNoise(createNoise2D(deriveSeed(seed, 40 + k)), 16, 2));
  const heightNoise = bands.map((_, k) => bearingNoise(createNoise2D(deriveSeed(seed, 30 + k)), 1.3, 2));
  const reliefNoise = createNoise2D(deriveSeed(seed, 3));
  const warpNoise = createNoise2D(deriveSeed(seed, 4));
  const fluteNoise = createNoise2D(deriveSeed(seed, 5));
  const outcropNoise = createNoise2D(deriveSeed(seed, 6));
  const faceNoise = createNoise2D(deriveSeed(seed, 7));
  const strataNoise = createNoise2D(deriveSeed(seed, 8));
  // Rock strata dip gently one way, so outcrops cross the contours at a slant.
  const dip = rng.next() * TAU;
  const dipX = Math.cos(dip) * 0.12;
  const dipZ = Math.sin(dip) * 0.12;

  const W = (a: number) => sampleTable(warp, a) * params.warp;
  /** Foot of band `k` at bearing `a`, in warped meters from the middle. */
  const footAt = (k: number, a: number) =>
    bands[k]!.radius +
    sampleTable(wander[k]!, a) * params.bandWander +
    (sampleTable(buttresses[k]!, a) * 0.85 + sampleTable(ribs[k]!, a) * 0.15) * params.gullies;
  const lipAt = (k: number, a: number) => footAt(k, a) - bands[k]!.run;
  const bandHeight = (k: number, a: number) => bands[k]!.height * (1 + bands[k]!.variation * sampleTable(heightNoise[k]!, a));
  const toWorld = (a: number, u: number) => {
    const d = u * (1 + W(a));
    return { x: center.x + Math.cos(a) * d, z: center.z + Math.sin(a) * d };
  };
  const polar = (x: number, z: number) => {
    const dx = x - center.x;
    const dz = z - center.z;
    const a = Math.atan2(dz, dx);
    return { a, u: Math.hypot(dx, dz) / (1 + W(a)) };
  };
  /** Meters outside the nearest band's face (negative on a face). */
  const clearOfBands = (a: number, u: number) => {
    let best = Infinity;
    for (let k = 0; k < bands.length; k++) best = Math.min(best, Math.max(lipAt(k, a) - u, u - footAt(k, a)));
    return best;
  };

  return {
    params,
    center,

    base(x, z) {
      const { u } = polar(x, z);
      if (u >= extent) return 0;
      // Rolling relief, strongest on the flanks and gentler on the summit plateau;
      // domain-warped so the knolls don't line up. Erosion turns it into gullies and spurs.
      const amp = params.relief * smoothstep(extent, extent - 90, u) * lerp(0.3, 1, smoothstep(60, 120, u));
      const wx = x + fbm(warpNoise, x / 160, z / 160, 2) * 45;
      const wz = z + fbm(warpNoise, x / 160 + 19.1, z / 160 - 7.7, 2) * 45;
      return mountain(u) + amp * fbm(reliefNoise, wx / 120, wz / 120, 4, 2, 0.45);
    },

    raise(heights, res, cellSize, origin) {
      const reach = extent * (1 + params.warp) + 2;
      const step = params.outcrops;
      for (let iz = 0; iz < res; iz++) {
        const z = origin + iz * cellSize;
        if (Math.abs(z - center.z) > reach) continue;
        for (let ix = 0; ix < res; ix++) {
          const x = origin + ix * cellSize;
          if (Math.abs(x - center.x) > reach) continue;
          const { a, u } = polar(x, z);
          if (u >= extent) continue;
          const i = iz * res + ix;
          let h = heights[i]!;

          // Broken rock outcrops on the open slopes: patches where the hillside
          // steps in short ledges along its contours. Kept off the beach and well
          // clear of the escarpments, which must stay unbroken.
          if (step > 0) {
            const mask =
              smoothstep(0.35, 0.6, fbm(outcropNoise, x / 90, z / 90, 3)) *
              smoothstep(6, 18, clearOfBands(a, u)) *
              smoothstep(8, 22, h);
            if (mask > 0) {
              // Terraced along tilted, warped strata rather than the contours.
              const s = h + dipX * x + dipZ * z + fbm(strataNoise, x / 40, z / 40, 2) * 5;
              const q = s / step;
              const f = q - Math.floor(q);
              h += step * (smoothstep(0.6, 1, f) - f) * mask * 0.6;
            }
          }

          // The escarpments: a step up across each band's face, rough rock on the
          // face, and scree banked against its foot (deepest under the gullies),
          // thinning out up the face so the two meet without a seam.
          for (let k = 0; k < bands.length; k++) {
            const foot = footAt(k, a);
            const scree = params.scree * (0.55 - 0.45 * sampleTable(buttresses[k]!, a));
            const t = (foot - u) / bands[k]!.run;
            if (t <= 0) {
              const s = -t * (bands[k]!.run / 16);
              if (s < 1) h += scree * (1 - s) * (1 - s);
              continue;
            }
            // The height varies round the mountain at the face and eases back to the
            // nominal height further in (or the bearings would meet in spokes at the middle).
            const lip = foot - bands[k]!.run;
            const rise = lerp(bands[k]!.height, bandHeight(k, a), smoothstep(lip - 80, lip, u));
            let tc = Math.min(t, 1);
            if (params.bedding > 0 && t < 1) {
              // Rock beds: the face climbs in steep risers with narrow ledges between,
              // the beds wavering a little in height. Every riser is steeper than the
              // face as a whole, so the ledges are no way up.
              const beds = Math.max(1, Math.round(rise / params.bedding));
              const q = tc * beds + fbm(strataNoise, x / 50, z / 50, 2) * 0.25;
              const f = q - Math.floor(q);
              tc = clamp((Math.floor(q) + smoothstep(0.4, 1, f)) / beds, 0, 1);
            }
            h += rise * tc * tc * (3 - 2 * tc);
            if (t < 1) {
              h += scree * (1 - t);
              h += Math.sin(Math.PI * t) * (params.flute * fbm(fluteNoise, x / 7, z / 7, 2) + params.faceRelief * fbm(faceNoise, x / 26, z / 26, 2));
            }
          }
          heights[i] = h;
        }
      }
    },

    bankSlopeAt(x, z, lowland) {
      const { a, u } = polar(x, z);
      return lerp(params.bankSlope, lowland, smoothstep(2, 8, clearOfBands(a, u)));
    },

    planTrails(ground, summit, size, seed, trailParams) {
      const router = createTrailRouter(ground, size, trailParams);
      const base = createRng(seed).next() * TAU;
      const inset = params.inset;
      const groundAt = (a: number, u: number) => {
        const p = toWorld(a, u);
        return ground(p.x, p.z);
      };

      /** Where band `k`'s face reaches height `h` at bearing `a` (the face rises inward). */
      const faceAt = (k: number, a: number, h: number) => {
        let lo = lipAt(k, a) - 3;
        let hi = footAt(k, a) + 18;
        for (let it = 0; it < 22; it++) {
          const mid = (lo + hi) / 2;
          if (groundAt(a, mid) > h) lo = mid;
          else hi = mid;
        }
        return (lo + hi) / 2;
      };

      /**
       * A ledge across band `k`, from bearing `a0` and height `h0` (where the
       * path below arrives, on the scree), climbing at the grade until it tops
       * the face, then a few steps on up the slope above it.
       */
      const ledge = (k: number, a0: number, h0: number): { pts: TrailPoint[]; a: number } => {
        const pts: TrailPoint[] = [];
        let a = a0;
        let h = h0;
        let u = footAt(k, a);
        for (let guard = 0; guard < 4000; guard++) {
          const top = groundAt(a, lipAt(k, a) - 2);
          const y = Math.min(h, top);
          u = faceAt(k, a, y) - inset * smoothstep(h0, h0 + 3, y);
          pts.push({ ...toWorld(a, u), y });
          if (h >= top) break;
          a += STEP / (u * (1 + W(a)));
          h += params.grade * STEP;
        }
        // Off the lip and onto the open slope above.
        const from = pts[pts.length - 1]!;
        const uEnd = lipAt(k, a) - 9;
        for (const s of [0.34, 0.67, 1]) {
          const ua = lerp(u, uEnd, s);
          const aa = a + (s * 14) / (ua * (1 + W(a)));
          pts.push({ ...toWorld(aa, ua), y: lerp(from.y, groundAt(aa, uEnd), s) });
        }
        return { pts, a: a + 14 / (uEnd * (1 + W(a))) };
      };

      /** A walking route over the open ground, with tread heights; pins hold the ends to trails they join. */
      const walk = (
        from: readonly { x: number; z: number }[],
        to: { x: number; z: number },
        startPin: number | null,
        endPin: number | null,
        exactStart: { x: number; z: number } | null,
      ): TrailPoint[] => {
        const path = router.route(from, to);
        if (!path || path.length < 2) {
          const f = from[0]!;
          throw new Error(`massif: no walking route from (${f.x.toFixed(0)}, ${f.z.toFixed(0)}) to (${to.x.toFixed(0)}, ${to.z.toFixed(0)})`);
        }
        if (exactStart) path[0] = exactStart;
        path[path.length - 1] = to;
        return profile(resample(chaikin(path, 3), 1), ground, startPin, endPin);
      };

      /**
       * The island's beach along `angle` (from the island's middle), a few meters up the
       * sand. Marched outward to the first water, so a sea stack offshore is never taken
       * for the coast.
       */
      const beachAt = (angle: number) => {
        const ux = Math.cos(angle);
        const uz = Math.sin(angle);
        let r = 0;
        while (r < size / 2 && ground(ux * r, uz * r) >= 1) r += 0.5;
        return { x: ux * (r - 6), z: uz * (r - 6) };
      };

      // Beach paths: switchbacks up the lower slopes to the foot of the Wall, then a ledge up it.
      const climbs = Array.from({ length: params.paths }, (_, k) => {
        const start = beachAt(base + (k * TAU) / params.paths);
        const gateA = polar(start.x, start.z).a + params.approachSwing;
        const lower = walk([start], toWorld(gateA, footAt(0, gateA) + 6), null, null, start);
        const up = bands.length > 1 ? ledge(0, gateA, lower[lower.length - 1]!.y) : { pts: [], a: gateA };
        return { pts: [...lower, ...up.pts], a: up.a };
      });

      const main = climbs[0]!;
      if (bands.length > 1) {
        // The main path: across the middle slopes to the summit cliffs, up them, over the plateau to the pad.
        const top = main.pts[main.pts.length - 1]!;
        const gateB = main.a + 0.5;
        const middle = walk([top], toWorld(gateB, footAt(1, gateB) + 6), top.y, null, top);
        router.mark(middle);
        main.pts.push(...middle);
        const up = ledge(1, gateB, middle[middle.length - 1]!.y);
        main.pts.push(...up.pts);
        const rim = up.pts[up.pts.length - 1]!;
        main.pts.push(...walk([rim], summit, rim.y, summit.y, rim));

        // The other beach paths come off their ledges and join it.
        for (const climb of climbs.slice(1)) {
          const end = climb.pts[climb.pts.length - 1]!;
          const join = walk(middle, end, null, end.y, null).reverse();
          const meet = join[join.length - 1]!;
          let y = meet.y;
          let best = Infinity;
          for (const q of middle) {
            const d = (q.x - meet.x) ** 2 + (q.z - meet.z) ** 2;
            if (d < best) {
              best = d;
              y = q.y;
            }
          }
          climb.pts.push(...profile(join, ground, end.y, y));
        }
      } else {
        const rim = main.pts[main.pts.length - 1]!;
        main.pts.push(...walk([rim], summit, rim.y, summit.y, rim));
      }

      const trails: Trail[] = climbs.map((c, k) => ({ kind: k === 0 ? 'main' : 'trailhead', points: finish(c.pts) }));
      return {
        trails,
        trailheads: trails.map((t) => t.points[0]!),
        summit: { x: summit.x, y: summit.y, z: summit.z },
        peaks: [],
      };
    },
  };
}

/** Rounds the corners (heights too, so grade changes ease in) and spaces points 1 m apart. */
function finish(pts: readonly TrailPoint[]): TrailPoint[] {
  let cur = pts.slice();
  for (let k = 0; k < 3 && cur.length > 2; k++) {
    const next = [cur[0]!];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i]!;
      const b = cur[i + 1]!;
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  const out = [cur[0]!];
  let carry = 0;
  for (let i = 0; i < cur.length - 1; i++) {
    const a = cur[i]!;
    const b = cur[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let t = 1 - carry;
    while (t <= len) {
      const f = t / len;
      out.push({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) });
      t += 1;
    }
    carry = len - (t - 1);
  }
  const end = cur[cur.length - 1]!;
  const tail = out[out.length - 1]!;
  if (Math.hypot(end.x - tail.x, end.z - tail.z) > 0.5 || out.length === 1) out.push(end);
  else out[out.length - 1] = end;
  return out;
}
