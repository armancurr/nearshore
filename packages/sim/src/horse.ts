import { pushOut, type CollisionWorld } from './collision.ts';
import { supportHeight } from './character.ts';
import { PLAYER_MOVEMENT } from './movement.ts';
import { createRng } from './rng.ts';
import { SEA_LEVEL, type Terrain, type Vec3 } from './terrain.ts';
import type { Trail } from './trails.ts';

/**
 * Horses: draft horses grazing beside the paths that a player can mount and
 * ride bareback. Kinematic like the bikes: throttle picks up the pace (W canters,
 * with sprint it gallops), the reins turn it (tight at a walk, wide at a
 * gallop), it slides along trunks and walls, wades the shallows and stops
 * short of anything steeper than a person can climb, so a horse never opens
 * a way up the cliffs. Pure, so the server can step it later.
 */
export const HORSE = {
  /** Nose to tail, m; the collision circles sit at ±`reach` along the body. */
  length: 2.4,
  reach: 0.75,
  radius: 0.45,
  /** Height of the back, for wall checks. */
  height: 1.7,
  /** Where the rider's hips sit, above the hooves. */
  saddleHeight: 1.6,
  /** Speed with the throttle held, and with sprint too, m/s. */
  canterSpeed: 8,
  gallopSpeed: 15,
  reverseSpeed: 1.2,
  accel: 4.5,
  brake: 9,
  /** Slowing with no throttle: a fraction of the speed plus a constant, per second. */
  drag: 0.5,
  dragConstant: 1.5,
  /** Turn rate at a standstill and at a gallop, rad/s. */
  turnStill: 1.9,
  turnGallop: 0.85,
  /** How much of a hill's pull (g · sin slope) reaches the speed. */
  slopePull: 0.35,
  /** Ground steeper than this, rising ahead, stops the horse (never more than a person can climb). */
  maxClimbDeg: Math.min(40, PLAYER_MOVEMENT.maxSlopeDeg),
  /** Water deeper than this over the ground stops it. */
  wadeDepth: 1.1,
  /** Ledges up to this high are stepped over. */
  stepHeight: 0.5,
  gravity: 22,
  stick: 0.12,
} as const;

/** Pace names, slowest first, with the speed each begins at (m/s); the client picks the clip from these. */
export const HORSE_GAITS = [
  { gait: 'idle', from: 0 },
  { gait: 'walk', from: 0.3 },
  { gait: 'trot', from: 2.8 },
  { gait: 'canter', from: 6 },
  { gait: 'gallop', from: 11 },
] as const;
export type Gait = (typeof HORSE_GAITS)[number]['gait'];

export function gaitFor(speed: number): Gait {
  let g: Gait = 'idle';
  for (const { gait, from } of HORSE_GAITS) if (Math.abs(speed) >= from) g = gait;
  return g;
}

export interface HorseState {
  readonly x: number;
  /** Where the hooves touch (the ground under its middle, or the air). */
  readonly y: number;
  readonly z: number;
  /** Heading, camera convention: 0 faces −z, positive turns toward −x. */
  readonly yaw: number;
  /** Signed speed along the heading, m/s. */
  readonly speed: number;
  readonly vy: number;
  readonly grounded: boolean;
}

export interface HorseInput {
  /** −1 (rein in, then back up) .. 1 (go on). */
  readonly throttle: number;
  /** −1 (left) .. 1 (right). */
  readonly steer: number;
  /** Gallop instead of canter. */
  readonly sprint: boolean;
}

export function createHorse(x: number, y: number, z: number, yaw: number): HorseState {
  return { x, y, z, yaw, speed: 0, vy: 0, grounded: true };
}

const clamp1 = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

/** Pushes the two body circles out of whatever stands taller than a ledge; returns the moved middle. */
function slideOut(world: CollisionWorld, x: number, z: number, y: number, fx: number, fz: number): { x: number; z: number } {
  for (let iter = 0; iter < 3; iter++) {
    let mx = 0;
    let mz = 0;
    for (const along of [HORSE.reach, -HORSE.reach]) {
      const px = x + fx * along;
      const pz = z + fz * along;
      world.near(px, pz, HORSE.radius, (s) => {
        if (s.top <= y + HORSE.stepHeight || s.bottom >= y + HORSE.height) return;
        const push = pushOut(s, px, pz, HORSE.radius);
        if (!push) return;
        if (Math.abs(push.x) > Math.abs(mx)) mx = push.x;
        if (Math.abs(push.z) > Math.abs(mz)) mz = push.z;
      });
    }
    if (mx === 0 && mz === 0) break;
    x += mx;
    z += mz;
  }
  return { x, z };
}

/** One fixed step. */
export function stepHorse(world: CollisionWorld, s: HorseState, input: HorseInput, dt: number): HorseState {
  const throttle = clamp1(input.throttle);
  const steerIn = clamp1(input.steer);
  let speed = s.speed;

  if (s.grounded) {
    if (throttle > 0.05) {
      const target = (input.sprint ? HORSE.gallopSpeed : HORSE.canterSpeed) * throttle;
      if (speed < 0) speed = Math.min(0, speed + HORSE.brake * dt);
      else if (speed < target) speed = Math.min(target, speed + HORSE.accel * dt);
      else speed = Math.max(target, speed - HORSE.brake * 0.5 * dt);
    } else if (throttle < -0.05) {
      if (speed > 0) speed = Math.max(0, speed - HORSE.brake * dt);
      else speed = Math.max(-HORSE.reverseSpeed * -throttle, speed - HORSE.accel * 0.3 * dt);
    } else {
      const loss = (HORSE.drag * Math.abs(speed) + HORSE.dragConstant) * dt;
      speed = Math.abs(speed) <= loss ? 0 : speed - Math.sign(speed) * loss;
    }
    // Hills: the ground's rise between the hind and fore legs.
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const rise = world.ground.heightAt(s.x + fx * HORSE.reach, s.z + fz * HORSE.reach) -
      world.ground.heightAt(s.x - fx * HORSE.reach, s.z - fz * HORSE.reach);
    const sin = rise / Math.hypot(rise, HORSE.reach * 2);
    if (speed !== 0) speed -= 9.81 * HORSE.slopePull * sin * dt;
  }

  // Reins: turn on the spot at a standstill, in wider arcs the faster it goes.
  const pace = Math.min(1, Math.abs(speed) / HORSE.gallopSpeed);
  const turn = HORSE.turnStill + (HORSE.turnGallop - HORSE.turnStill) * pace;
  const yaw = s.grounded ? s.yaw - steerIn * turn * dt * (speed < -0.1 ? -1 : 1) : s.yaw;
  const hx = -Math.sin(yaw);
  const hz = -Math.cos(yaw);

  const want = { x: s.x + hx * speed * dt, z: s.z + hz * speed * dt };
  let { x, z } = slideOut(world, want.x, want.z, s.y, hx, hz);
  let blocked = Math.hypot(x - want.x, z - want.z) > 1e-4;

  // Too steep to climb under the leading hooves, deep water, or the edge of the world: stop short.
  const lead = (speed >= 0 ? 1 : -1) * HORSE.reach;
  const lx = x + hx * lead;
  const lz = z + hz * lead;
  const ahead = world.ground.heightAt(lx, lz);
  const rising = ahead > world.ground.heightAt(x, z) + 1e-3;
  const tooSteep = s.grounded && Math.abs(speed) > 1e-3 && rising && world.ground.slopeAt(lx, lz) > HORSE.maxClimbDeg;
  const outside = Math.abs(x) > world.bound || Math.abs(z) > world.bound;
  const deep = world.ground.heightAt(x, z) < SEA_LEVEL - HORSE.wadeDepth || ahead < SEA_LEVEL - HORSE.wadeDepth;
  if (tooSteep || outside || deep) {
    x = s.x;
    z = s.z;
    blocked = true;
  }
  if (blocked) {
    const along = ((x - s.x) * hx + (z - s.z) * hz) / dt;
    speed = Math.abs(speed) < 0.5 ? 0 : Math.sign(speed) * Math.min(Math.abs(speed), Math.max(0, Math.abs(along))) * 0.9;
    if (x === s.x && z === s.z) speed = 0;
  }

  // Up and down: follow the ground, unless it falls away faster than the horse would.
  const support = horseSupport(world, x, z, s.y);
  let y: number;
  let vy: number;
  let grounded: boolean;
  if (s.grounded) {
    const ballistic = s.y + s.vy * dt - HORSE.gravity * dt * dt;
    if (support >= ballistic - HORSE.stick) {
      y = support;
      vy = Math.max(-25, Math.min(12, (support - s.y) / dt));
      grounded = true;
    } else {
      vy = s.vy - HORSE.gravity * dt;
      y = s.y + vy * dt;
      grounded = false;
    }
  } else {
    vy = s.vy - HORSE.gravity * dt;
    y = s.y + vy * dt;
    grounded = false;
    if (y <= support) {
      y = support;
      vy = 0;
      grounded = true;
    }
  }
  return { x, y, z, yaw, speed, vy, grounded };
}

/** Where the hooves stand at (x, z): terrain, or a deck no higher than a ledge above `y`. */
export function horseSupport(world: CollisionWorld, x: number, z: number, y: number): number {
  return supportHeight(world, x, z, y + HORSE.stepHeight - PLAYER_MOVEMENT.stepHeight);
}

/** Where the rider gets down: on the left (as riders do), else the right, else behind. */
export function dismountHorse(world: CollisionWorld, h: HorseState): Vec3 {
  const fx = -Math.sin(h.yaw);
  const fz = -Math.cos(h.yaw);
  const rx = -fz;
  const rz = fx;
  const out = HORSE.radius + PLAYER_MOVEMENT.radius + 0.35;
  for (const [ax, az] of [
    [-rx * out, -rz * out],
    [rx * out, rz * out],
    [-fx * (HORSE.length / 2 + 0.7), -fz * (HORSE.length / 2 + 0.7)],
    [-rx * (out + 0.8), -rz * (out + 0.8)],
  ] as const) {
    const x = h.x + ax;
    const z = h.z + az;
    let clear = true;
    world.near(x, z, PLAYER_MOVEMENT.radius, (s) => {
      if (clear && s.top > h.y + PLAYER_MOVEMENT.stepHeight && s.bottom < h.y + PLAYER_MOVEMENT.height && pushOut(s, x, z, PLAYER_MOVEMENT.radius)) clear = false;
    });
    const y = supportHeight(world, x, z, h.y + 0.3);
    if (clear && Math.abs(y - h.y) < 1) return { x, y: Math.max(y, Math.min(h.y, y + 0.05)), z };
  }
  return { x: h.x, y: h.y + 0.05, z: h.z };
}

/** Steepest ground a horse is left standing on, degrees (and the most it settles for where nothing's flatter). */
const GRAZE_SLOPE = 14;
const GRAZE_MAX_SLOPE = 22;

/**
 * Where an island's horses are left: one beside each beach path a little way
 * up from the beach (where the players start), and one up on the summit
 * plateau by the end of the main path, each a few meters off the path on
 * level ground, facing along it. Seeded, so every client and the server agree.
 */
export function placeHorses(
  terrain: Pick<Terrain, 'heightAt' | 'slopeAt' | 'trailDistanceAt'>,
  trails: readonly Trail[],
  seed: number,
): HorseState[] {
  const rng = createRng(seed);
  const out: HorseState[] = [];
  /** Stretches of path to look along (point indexes, 1 m apart) and the spot preferred. */
  const spots: { trail: Trail; from: number; to: number; prefer: number }[] = [];
  for (const t of trails) {
    if (t.kind !== 'main' && t.kind !== 'trailhead') continue;
    spots.push({ trail: t, from: 12, to: 140, prefer: 22 + rng.next() * 12 });
  }
  const main = trails.find((t) => t.kind === 'main');
  if (main) spots.push({ trail: main, from: main.points.length - 90, to: main.points.length - 25, prefer: main.points.length - 50 });

  for (const { trail, from, to, prefer } of spots) {
    const pts = trail.points;
    const jitter = (rng.next() - 0.5) * 0.8;
    let best: { x: number; z: number; yaw: number; score: number; slope: number } | null = null;
    for (let i = Math.max(1, from); i <= Math.min(pts.length - 2, to); i += 3) {
      const a = pts[i - 1]!;
      const b = pts[i + 1]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const ux = (b.x - a.x) / len;
      const uz = (b.z - a.z) / len;
      for (const side of [6, -6, 8, -8, 10, -10, 13, -13]) {
        const x = pts[i]!.x - uz * side;
        const z = pts[i]!.z + ux * side;
        if (terrain.heightAt(x, z) < SEA_LEVEL + 0.6) continue;
        if (terrain.trailDistanceAt(x, z) < 4) continue;
        const slope = Math.max(terrain.slopeAt(x, z), terrain.slopeAt(x + ux, z + uz), terrain.slopeAt(x - ux, z - uz));
        if (slope > GRAZE_MAX_SLOPE) continue;
        // Level first (anything under GRAZE_SLOPE will do), then near the preferred spot and the path.
        const score = Math.max(0, slope - GRAZE_SLOPE) * 10 + slope * 0.2 + Math.abs(i - prefer) * 0.08 + Math.abs(side) * 0.3;
        if (!best || score < best.score) {
          // Along the path, the way it climbs, angled a little off it.
          best = { x, z, yaw: Math.atan2(-ux, -uz) + jitter, score, slope };
        }
      }
    }
    if (best) out.push(createHorse(best.x, terrain.heightAt(best.x, best.z), best.z, best.yaw));
  }
  return out;
}
