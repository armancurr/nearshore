import { clamp, createNoise2D, deriveSeed, fbm, lerp, smoothstep, type Noise2D } from './noise.ts';
import { createRng } from './rng.ts';
import { profile, type Trail, type TrailNetwork, type TrailPoint } from './trails.ts';

/**
 * A massif: a tall mountain of stacked cliff tiers in the middle of an
 * island, like an eroded basalt mesa. Every cliff face is steeper than the
 * character can walk (PLAYER_MOVEMENT.maxSlopeDeg), so the only ways up are
 * the paths cut into the faces as ledges:
 *
 *  - Several beach paths, from evenly spread sides of the coast, cross the
 *    lowland and climb the lowest cliff (the Wall) on a ledge, each on its
 *    own stretch of it.
 *  - They come out on the Shelf, the first bench, where a level ring road
 *    joins them.
 *  - One main path (it carries on from the first beach path) spirals on up,
 *    a ledge across each higher face and a short walk along each bench,
 *    to a level pad on the summit dome.
 *
 * Built in the island's local frame (centered on the origin), after erosion:
 * erosion and thermal settling would grade the cliffs into walkable slopes.
 */

export interface MassifTier {
  /** Height of the cliff face, in meters. */
  rise: number;
  /** Horizontal run of the face, in meters: rise/run is kept well above tan(50°). */
  run: number;
  /** Width of the bench on top of the face, in meters (unused on the last tier). */
  bench: number;
  /** How much the bench climbs from its outer lip to the foot of the next face. */
  benchRise: number;
}

export interface MassifParams {
  /** Radius of the foot of the lowest face (the Wall), in meters. */
  radius: number;
  /** Ground height at the foot of the Wall. */
  footHeight: number;
  /** Width of the apron over which the lowland climbs to the foot. */
  apron: number;
  /** Cliff tiers from the bottom up. */
  tiers: readonly MassifTier[];
  /** Height of the summit dome above the top of the last face. */
  dome: number;
  /** How far the outline strays from a circle, as a fraction of the radius. */
  warp: number;
  /** How much bench widths vary around the mountain (0..0.35 of the narrowest neighboring bench). */
  benchVariation: number;
  /** Most the massif sits off the island's middle, in meters. */
  maxOffset: number;
  /** Amplitude of the fluted relief on the cliff faces, in meters. */
  flute: number;
  /** Grade the ledges climb at (rise over run). */
  grade: number;
  /** How far the ledge centerline is set back into the face, in meters. */
  inset: number;
  /** Bank (rise over run) cut above and filled below the ledges, steeper than any face. */
  bankSlope: number;
  /** Beach paths, from evenly spread sides of the coast. */
  paths: number;
  /** How far round the lowland stretch of each path swings before it reaches the Wall (radians). */
  lowlandSwing: number;
  /** Where the ring road runs across the Shelf (0 = outer lip, 1 = foot of the next face). */
  ringAt: number;
}

export const DEFAULT_MASSIF: MassifParams = {
  radius: 215,
  footHeight: 14,
  apron: 60,
  tiers: [
    { rise: 46, run: 15, bench: 32, benchRise: 3 },
    { rise: 44, run: 15, bench: 22, benchRise: 3 },
    { rise: 44, run: 14, bench: 20, benchRise: 3 },
    { rise: 42, run: 14, bench: 18, benchRise: 3 },
    { rise: 40, run: 13, bench: 0, benchRise: 0 },
  ],
  dome: 9,
  warp: 0.13,
  benchVariation: 0.34,
  maxOffset: 15,
  flute: 1.2,
  grade: 0.14,
  inset: 2,
  bankSlope: 5,
  paths: 3,
  lowlandSwing: 0.45,
  ringAt: 0.4,
};

export interface Massif {
  readonly params: MassifParams;
  /** Middle of the massif (local frame); the summit pad sits here. */
  readonly center: { readonly x: number; readonly z: number };
  /** Nominal summit height (top of the dome). */
  readonly summitHeight: number;
  /** Height of the ring road on the Shelf. */
  readonly shelfHeight: number;
  /** Raises a row-major heightmap to the massif in place (the lowland keeps whatever is higher). */
  raise(heights: Float32Array, res: number, cellSize: number, origin: number): void;
  /** Bank slope for carving trails: `lowland` away from the massif, steep on and around it. */
  bankSlopeAt(x: number, z: number, lowland: number): number;
  /**
   * The trail network: beach paths, the Shelf ring road and the main path
   * to `summit`. `ground` samples the heightmap (lowland plus massif).
   */
  planTrails(ground: (x: number, z: number) => number, summit: TrailPoint, size: number, seed: number): TrailNetwork;
}

const TAU = Math.PI * 2;
/** Samples per turn in the angular lookup tables. */
const TABLE = 2048;
/** Spacing of the raw path points, in meters (smoothed and resampled to 1 m after). */
const STEP = 2;

/** A smooth periodic function of the angle around the massif, roughly in [-1, 1]. */
function circleNoise(noise: Noise2D, frequency: number, octaves: number): Float64Array {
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

/** Face shape: nearly straight, with the foot and the lip slightly rounded (slope 0.75–1.125 of the mean). */
const faceShape = (t: number) => t + 0.25 * (t * t * (3 - 2 * t) - t);

function faceShapeInverse(v: number): number {
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (faceShape(mid) < v) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function createMassif(seed: number, params: MassifParams = DEFAULT_MASSIF): Massif {
  const { tiers } = params;
  if (tiers.length === 0) throw new Error('massif needs at least one tier');
  const rng = createRng(deriveSeed(seed, 1));
  const offAngle = rng.next() * TAU;
  const offDist = Math.sqrt(rng.next()) * params.maxOffset;
  const center = { x: Math.cos(offAngle) * offDist, z: Math.sin(offAngle) * offDist };

  // Outline warp and per-tier shifts, as functions of the angle only: a shift
  // that depends on the angle alone never makes a face less steep, it only
  // swings it round. So the cliffs stay unclimbable however the outline bends.
  const warp = circleNoise(createNoise2D(deriveSeed(seed, 2)), 1.1, 3);
  const shifts = tiers.map((_, i) => {
    const below = i === 0 ? tiers[0]!.bench : tiers[i - 1]!.bench;
    const above = i === tiers.length - 1 ? below : tiers[i]!.bench;
    const amount = params.benchVariation * Math.min(below, above);
    const table = circleNoise(createNoise2D(deriveSeed(seed, 10 + i)), 1.9, 2);
    for (let j = 0; j < table.length; j++) table[j] = table[j]! * amount;
    return table;
  });
  const fluteNoise = createNoise2D(deriveSeed(seed, 3));

  // Nominal breakpoints (normalized radius) and heights per tier.
  const outer: number[] = [];
  const bottom: number[] = [];
  const top: number[] = [];
  {
    let r = params.radius;
    let h = params.footHeight;
    for (const tier of tiers) {
      outer.push(r);
      bottom.push(h);
      top.push(h + tier.rise);
      r -= tier.run + tier.bench;
      h += tier.rise + tier.benchRise;
    }
  }
  const last = tiers.length - 1;
  const summitHeight = top[last]! + params.dome;

  const W = (a: number) => sampleTable(warp, a) * params.warp;
  /** Foot of face `i` at angle `a`, in normalized radius. */
  const footAt = (i: number, a: number) => outer[i]! + sampleTable(shifts[i]!, a);
  /** Lip (top) of face `i` at angle `a`. */
  const lipAt = (i: number, a: number) => footAt(i, a) - tiers[i]!.run;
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

  /** Height of the massif at normalized radius `u` and angle `a`; `face` is the face tier or -1, `t` how far up it. */
  const shape = (u: number, a: number): { h: number; face: number; t: number } => {
    for (let i = 0; i <= last; i++) {
      const foot = footAt(i, a);
      if (u >= foot) {
        if (i === 0) return { h: params.footHeight * smoothstep(foot + params.apron, foot, u), face: -1, t: 0 };
        // On the bench above face i - 1.
        const lip = lipAt(i - 1, a);
        const f = clamp((lip - u) / Math.max(lip - foot, 1), 0, 1);
        return { h: top[i - 1]! + f * tiers[i - 1]!.benchRise, face: -1, t: 0 };
      }
      const lip = foot - tiers[i]!.run;
      if (u > lip) {
        const t = (foot - u) / tiers[i]!.run;
        return { h: bottom[i]! + tiers[i]!.rise * faceShape(t), face: i, t };
      }
    }
    const k = u / lipAt(last, a);
    return { h: top[last]! + params.dome * (1 - k * k), face: -1, t: 0 };
  };

  const benchU = (i: number, a: number, f: number) => lerp(lipAt(i, a), footAt(i + 1, a), f);
  const benchH = (i: number, f: number) => top[i]! + f * tiers[i]!.benchRise;
  const shelfHeight = tiers.length > 1 ? benchH(0, params.ringAt) : top[0]!;

  return {
    params,
    center,
    summitHeight,
    shelfHeight,

    raise(heights, res, cellSize, origin) {
      const reach = (params.radius + params.apron + params.benchVariation * tiers[0]!.bench) * (1 + params.warp) + 2;
      for (let iz = 0; iz < res; iz++) {
        const z = origin + iz * cellSize;
        if (Math.abs(z - center.z) > reach) continue;
        for (let ix = 0; ix < res; ix++) {
          const x = origin + ix * cellSize;
          if (Math.abs(x - center.x) > reach) continue;
          const { a, u } = polar(x, z);
          const s = shape(u, a);
          // Out past the apron: leave the lowland (and the sea) alone.
          if (s.h <= 0) continue;
          let h = s.h;
          // Fluted rock on the faces, fading out at the foot and the lip so benches stay smooth.
          if (s.face >= 0) h += Math.sin(Math.PI * s.t) * params.flute * fbm(fluteNoise, x / 7, z / 7, 2);
          const i = iz * res + ix;
          if (h > heights[i]!) heights[i] = h;
        }
      }
    },

    bankSlopeAt(x, z, lowland) {
      const { a, u } = polar(x, z);
      const foot = footAt(0, a);
      return lerp(lowland, params.bankSlope, smoothstep(foot + 8, foot + 2, u));
    },

    planTrails(ground, summit, size, seed) {
      const base = createRng(seed).next() * TAU;
      const inset = params.inset;

      /** A path being laid: raw points about STEP apart, and the angle it has reached. */
      interface Builder {
        pts: TrailPoint[];
        a: number;
      }
      const push = (b: Builder, a: number, u: number, h: number) => {
        b.a = a;
        b.pts.push({ ...toWorld(a, u), y: h });
      };

      /** Ledge up face `i`, from the current angle, climbing at the grade. */
      const climb = (b: Builder, i: number, from: number) => {
        const tier = tiers[i]!;
        let a = b.a;
        let h = from;
        for (;;) {
          const t = faceShapeInverse(clamp((h - bottom[i]!) / tier.rise, 0, 1));
          // Set back into the face once it has risen a little off the bench.
          const u = footAt(i, a) - t * tier.run - inset * smoothstep(from, from + 3, h);
          push(b, a, u, Math.min(h, top[i]!));
          if (h >= top[i]!) break;
          a += STEP / (u * (1 + W(a)));
          h += params.grade * STEP;
        }
      };

      /** Across bench `i` from fraction f0 to f1 (0 = lip, 1 = next foot), going `meters` round. */
      const walkBench = (b: Builder, i: number, f0: number, f1: number, meters: number) => {
        const a0 = b.a;
        const mid = benchU(i, a0, 0.5) * (1 + W(a0));
        const span = meters / mid;
        const n = Math.max(2, Math.ceil(meters / STEP));
        for (let k = 1; k <= n; k++) {
          const s = k / n;
          const f = lerp(f0, f1, smoothstep(0, 1, s));
          const a = a0 + span * s;
          push(b, a, benchU(i, a, f), benchH(i, f));
        }
      };

      /** Fraction across bench `i` where a ledge up face `i` comes out. */
      const lipFraction = (i: number, a: number) => clamp(inset / Math.max(lipAt(i, a) - footAt(i + 1, a), 1), 0, 1);

      /** From the beach along `angle` (from the island's middle) round to the foot of the Wall. */
      const lowland = (angle: number): Builder => {
        const ux = Math.cos(angle);
        const uz = Math.sin(angle);
        let r = size / 2;
        while (r > 0 && ground(ux * r, uz * r) < 1) r -= 0.5;
        const start = polar(ux * (r - 4), uz * (r - 4));
        const gateA = start.a + params.lowlandSwing;
        // Measured out from the foot of the Wall, so it never cuts a corner across the cliff.
        const startGap = start.u - footAt(0, start.a);
        const gateGap = 1;
        // Heads straight inland off the beach, then swings round to meet the Wall side-on,
        // already heading the way its ledge climbs.
        const length = Math.hypot(startGap - gateGap, params.lowlandSwing * (start.u + footAt(0, gateA)) * 0.5);
        const n = Math.max(4, Math.ceil(length));
        const xz: { x: number; z: number }[] = [];
        for (let k = 0; k <= n; k++) {
          const s = k / n;
          const a = start.a + params.lowlandSwing * s * s;
          xz.push(toWorld(a, footAt(0, a) + startGap + (gateGap - startGap) * (1 - (1 - s) * (1 - s))));
        }
        return { pts: profile(xz, ground, null, null), a: gateA };
      };

      const trails: Trail[] = [];
      const builders: Builder[] = [];
      for (let k = 0; k < params.paths; k++) {
        const b = lowland(base + (k * TAU) / params.paths);
        climb(b, 0, b.pts[b.pts.length - 1]!.y);
        builders.push(b);
      }

      // The ring road round the Shelf, joining every beach path.
      const ring: Builder = { pts: [], a: 0 };
      if (tiers.length > 1) {
        const n = Math.ceil((TAU * benchU(0, 0, params.ringAt) * (1 + params.warp)) / STEP);
        for (let k = 0; k <= n; k++) push(ring, (k / n) * TAU, benchU(0, (k / n) * TAU, params.ringAt), shelfHeight);
      }

      builders.forEach((b, k) => {
        if (tiers.length === 1) return;
        const f0 = lipFraction(0, b.a);
        if (k > 0) {
          // Out onto the Shelf and into the ring road.
          walkBench(b, 0, f0, params.ringAt, 18);
          return;
        }
        // The main path: across each bench to the next face, and up it.
        walkBench(b, 0, f0, 1, 34);
        for (let i = 1; i <= last; i++) {
          climb(b, i, bottom[i]!);
          if (i < last) walkBench(b, i, lipFraction(i, b.a), 1, 24);
        }
      });

      // Main path onto the summit pad, curling in over the dome.
      const main = builders[0]!;
      {
        const a0 = main.a;
        const u0 = lipAt(last, a0) - inset;
        const n = Math.ceil((u0 + 30) / STEP);
        for (let k = 1; k < n; k++) {
          const s = k / n;
          const a = a0 + 0.9 * s;
          // An even climb from the lip onto the pad (cut into the dome where it bulges).
          main.pts.push({ ...toWorld(a, u0 * (1 - s)), y: lerp(top[last]!, summit.y, s) });
        }
        main.pts.push({ x: summit.x, y: summit.y, z: summit.z });
      }

      builders.forEach((b, k) => trails.push({ kind: k === 0 ? 'main' : 'trailhead', points: finish(b.pts) }));
      if (ring.pts.length > 1) trails.push({ kind: 'ring', points: finish(ring.pts) });

      return {
        trails,
        trailheads: trails.filter((t) => t.kind === 'main' || t.kind === 'trailhead').map((t) => t.points[0]!),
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
