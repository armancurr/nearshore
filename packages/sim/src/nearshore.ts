import type { Archipelago } from './archipelago.ts';
import { deriveSeed } from './noise.ts';
import { createRng } from './rng.ts';
import type { Vec3 } from './terrain.ts';

/**
 * The Nearshore (§2, Phase 7): the one rescue ship, flying a slow loop over
 * the archipelago. Its loop passes over every island, so each one sees it
 * come overhead every few minutes. Pure and seeded: the server and every
 * client put it in the same place at the same match time, so a launch can
 * meet it.
 */

export const NEARSHORE = {
  /** Cruising height above the sea, meters. */
  altitude: 620,
  /** One full loop, ms. */
  periodMs: 6 * 60_000,
  /** Hull length, meters (the client model is built to it). */
  length: 300,
  /** The docking bay under the hull, in the ship's frame (+z forward, y up). */
  bay: { x: 0, y: -24, z: 55 },
} as const;

export interface NearshoreOrbit {
  /** The loop, sampled evenly along its length (closed: the last point joins the first). */
  readonly points: readonly { readonly x: number; readonly z: number }[];
  /** Total length of the loop, meters. */
  readonly length: number;
  /** +1 or −1: which way round it flies. */
  readonly direction: 1 | -1;
  /** Fraction of the loop done at match time 0. */
  readonly phase: number;
}

export interface NearshorePose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Heading, in the player yaw convention: 0 flies toward −z. */
  readonly yaw: number;
  /** Bank into the turn, radians. */
  readonly roll: number;
}

const SAMPLES = 512;

/** Closed Catmull–Rom through `knots`, at parameter u ∈ [0, knots.length). */
function loopPoint(knots: readonly { x: number; z: number }[], u: number) {
  const n = knots.length;
  const i = Math.floor(u);
  const t = u - i;
  const p = (k: number) => knots[(((i + k) % n) + n) % n]!;
  const [p0, p1, p2, p3] = [p(-1), p(0), p(1), p(2)];
  const c = (a: number, b: number, c2: number, d: number) =>
    0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t * t + (-a + 3 * b - 3 * c2 + d) * t * t * t);
  return { x: c(p0.x, p1.x, p2.x, p3.x), z: c(p0.z, p1.z, p2.z, p3.z) };
}

/**
 * The loop for this match: a smooth closed curve through every island's
 * middle, in order around the archipelago, flown at a steady speed.
 */
export function nearshoreOrbit(archipelago: Pick<Archipelago, 'islands' | 'seed'>): NearshoreOrbit {
  const centers = archipelago.islands.map((i) => i.terrain.center);
  const cx = centers.reduce((s, c) => s + c.x, 0) / Math.max(1, centers.length);
  const cz = centers.reduce((s, c) => s + c.z, 0) / Math.max(1, centers.length);
  let knots = [...centers].sort((a, b) => Math.atan2(a.z - cz, a.x - cx) - Math.atan2(b.z - cz, b.x - cx));
  // Too few islands for a loop: circle the middle instead.
  if (knots.length < 3) {
    knots = Array.from({ length: 6 }, (_, k) => ({ x: cx + Math.cos((k / 6) * Math.PI * 2) * 300, z: cz + Math.sin((k / 6) * Math.PI * 2) * 300 }));
  }
  // Sample densely, then resample evenly by length.
  const dense: { x: number; z: number }[] = [];
  const steps = knots.length * 200;
  for (let k = 0; k < steps; k++) dense.push(loopPoint(knots, (k / steps) * knots.length));
  const cum = [0];
  for (let k = 1; k <= dense.length; k++) {
    const a = dense[k - 1]!;
    const b = dense[k % dense.length]!;
    cum.push(cum[k - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const length = cum[cum.length - 1]!;
  const points: { x: number; z: number }[] = [];
  let j = 0;
  for (let k = 0; k < SAMPLES; k++) {
    const target = (k / SAMPLES) * length;
    while (cum[j + 1]! < target) j++;
    const a = dense[j]!;
    const b = dense[(j + 1) % dense.length]!;
    const f = (target - cum[j]!) / Math.max(1e-9, cum[j + 1]! - cum[j]!);
    points.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f });
  }
  const rng = createRng(deriveSeed(archipelago.seed, 9200));
  return { points, length, direction: rng.next() < 0.5 ? 1 : -1, phase: rng.next() };
}

/** Where the ship is at match time `elapsedMs`. */
export function nearshoreAt(orbit: NearshoreOrbit, elapsedMs: number): NearshorePose {
  const n = orbit.points.length;
  const f = orbit.phase + orbit.direction * (elapsedMs / NEARSHORE.periodMs);
  const u = (((f % 1) + 1) % 1) * n;
  const i = Math.floor(u) % n;
  const t = u - Math.floor(u);
  const at = (k: number) => orbit.points[((k % n) + n) % n]!;
  const a = at(i);
  const b = at(i + 1);
  const x = a.x + (b.x - a.x) * t;
  const z = a.z + (b.z - a.z) * t;
  // Heading from the local tangent (in the direction of travel), roll from how fast it turns.
  const tangent = (k: number) => {
    const p = at(k - 1);
    const q = at(k + 1);
    return { x: (q.x - p.x) * orbit.direction, z: (q.z - p.z) * orbit.direction };
  };
  const d0 = tangent(i);
  const d1 = tangent(i + 1);
  const dx = d0.x + (d1.x - d0.x) * t;
  const dz = d0.z + (d1.z - d0.z) * t;
  const yaw = Math.atan2(-dx, -dz);
  const ahead = tangent(i + orbit.direction * 8);
  const turn = Math.atan2(dx * ahead.z - dz * ahead.x, dx * ahead.x + dz * ahead.z);
  const y = NEARSHORE.altitude + Math.sin(f * Math.PI * 2 * 3) * 18;
  return { x, y, z, yaw, roll: Math.max(-0.2, Math.min(0.2, -turn * 2)) };
}

/** The docking bay in world space for a pose. */
export function nearshoreBay(pose: NearshorePose): Vec3 {
  const { bay } = NEARSHORE;
  // Ship frame: +z forward. Forward in world = (−sin yaw, −cos yaw); right = (cos yaw, −sin yaw).
  const fx = -Math.sin(pose.yaw);
  const fz = -Math.cos(pose.yaw);
  const rx = Math.cos(pose.yaw);
  const rz = -Math.sin(pose.yaw);
  return { x: pose.x + rx * bay.x + fx * bay.z, y: pose.y + bay.y, z: pose.z + rz * bay.x + fz * bay.z };
}
