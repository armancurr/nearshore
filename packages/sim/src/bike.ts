import { overFootprint, pushOut, type CollisionWorld } from './collision.ts';
import { supportHeight } from './character.ts';
import type { MarinaLayout } from './marina.ts';
import { PLAYER_MOVEMENT } from './movement.ts';
import { SEA_LEVEL, type SpawnPoint, type Terrain, type Vec3 } from './terrain.ts';

/**
 * Dirt bikes (Phase 10): a kinematic two-wheeler on the heightmap. Throttle
 * drives it along its heading, the bars steer it like a bicycle (the front
 * wheel turns less the faster it goes), hills slow it climbing and speed it
 * down, it slides along trees and walls and stops at cliffs too steep to
 * climb and water too deep to ford. Over a crest fast enough it leaves the
 * ground. Pure, like the boats, so the server can step it later.
 */
export const BIKE = {
  /** Model size (tools/assets/build-marina.ts `dirt_bike`). */
  length: 2.1,
  wheelbase: 1.38,
  maxSpeed: 17,
  reverseSpeed: 2.5,
  accel: 6.5,
  brake: 11,
  /** Rolling resistance: speed lost per second, as a fraction of speed plus a constant. */
  drag: 0.12,
  dragConstant: 1.2,
  /** Front wheel angle at a standstill (rad), how fast the bars turn, and the speed at which the angle halves. */
  maxSteer: 0.55,
  steerRate: 2.6,
  steerHalfSpeed: 7,
  /** Below this speed the rider can paddle the bike round on the spot (rad/s at a standstill). */
  paddleSpeed: 1.5,
  paddleTurn: 0.9,
  /** How much of a hill's pull (g · sin slope) reaches the speed. */
  slopePull: 0.7,
  /** Ground steeper than this (rising along the heading) stops the bike. */
  maxClimbDeg: 36,
  /** Water deeper than this over the ground stops it. */
  wadeDepth: 0.6,
  /** Collision circles at the front and rear wheel. */
  wheelRadius: 0.38,
  /** Ledges up to this high are ridden over (pier ramps, door sills). */
  stepHeight: 0.45,
  /** Height of the bike for wall checks. */
  height: 1.2,
  gravity: 22,
  /** The ground may drop this far below a step's ballistic path and the wheels still follow it. */
  stick: 0.08,
} as const;

export interface BikeState {
  readonly x: number;
  /** Where the wheels touch (ground under the bike's middle, or the air). */
  readonly y: number;
  readonly z: number;
  /** Heading, camera convention: 0 faces −z, positive turns toward −x. */
  readonly yaw: number;
  /** Signed speed along the heading, m/s. */
  readonly speed: number;
  /** Front wheel angle, rad (positive turns toward −x). */
  readonly steer: number;
  readonly vy: number;
  readonly grounded: boolean;
}

export interface BikeInput {
  /** −1 (brake, then back up) .. 1 (full throttle). */
  readonly throttle: number;
  /** −1 (left) .. 1 (right). */
  readonly steer: number;
}

export function createBike(x: number, y: number, z: number, yaw: number): BikeState {
  return { x, y, z, yaw, speed: 0, steer: 0, vy: 0, grounded: true };
}

const clamp1 = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

/** Where the wheels stand at (x, z): terrain, or a deck or slab no higher than a ledge above `y`. */
export function bikeSupport(world: CollisionWorld, x: number, z: number, y: number): number {
  let h = world.ground.heightAt(x, z);
  world.near(x, z, BIKE.wheelRadius, (s) => {
    if (s.top > h && s.top <= y + BIKE.stepHeight && overFootprint(s, x, z, BIKE.wheelRadius * 0.4)) h = s.top;
  });
  return h;
}

/** Pushes the two wheel circles out of whatever stands taller than a ledge; returns the moved center. */
function slideOut(world: CollisionWorld, x: number, z: number, y: number, fx: number, fz: number): { x: number; z: number } {
  const reach = BIKE.wheelbase / 2;
  for (let iter = 0; iter < 3; iter++) {
    let mx = 0;
    let mz = 0;
    for (const along of [reach, -reach]) {
      const px = x + fx * along;
      const pz = z + fz * along;
      world.near(px, pz, BIKE.wheelRadius, (s) => {
        if (s.top <= y + BIKE.stepHeight || s.bottom >= y + BIKE.height) return;
        const push = pushOut(s, px, pz, BIKE.wheelRadius);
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

/** Whether the bike can stand at (x, z): inside the world, out of deep water. */
function rideable(world: CollisionWorld, x: number, z: number): boolean {
  if (Math.abs(x) > world.bound || Math.abs(z) > world.bound) return false;
  return world.ground.heightAt(x, z) > SEA_LEVEL - BIKE.wadeDepth;
}

/** One fixed step. */
export function stepBike(world: CollisionWorld, s: BikeState, input: BikeInput, dt: number): BikeState {
  const throttle = clamp1(input.throttle);
  const steerIn = clamp1(input.steer);
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  let speed = s.speed;

  if (s.grounded) {
    if (throttle > 0.05) {
      const target = BIKE.maxSpeed * throttle;
      if (speed < 0) speed = Math.min(0, speed + BIKE.brake * dt);
      else if (speed < target) speed = Math.min(target, speed + BIKE.accel * dt * (1 - (speed / BIKE.maxSpeed) * 0.5));
      else speed = Math.max(target, speed - BIKE.drag * speed * dt * 4);
    } else if (throttle < -0.05) {
      if (speed > 0) speed = Math.max(0, speed - BIKE.brake * dt);
      else speed = Math.max(-BIKE.reverseSpeed * -throttle, speed - BIKE.accel * 0.4 * dt);
    } else {
      const loss = (BIKE.drag * Math.abs(speed) + BIKE.dragConstant) * dt;
      speed = Math.abs(speed) <= loss ? 0 : speed - Math.sign(speed) * loss;
    }
    // Hills: the wheels' height difference along the heading.
    const half = BIKE.wheelbase / 2;
    const rise = world.ground.heightAt(s.x + fx * half, s.z + fz * half) - world.ground.heightAt(s.x - fx * half, s.z - fz * half);
    const sin = rise / Math.hypot(rise, BIKE.wheelbase);
    if (speed !== 0 || Math.abs(sin) > 0.25) speed -= 9.81 * BIKE.slopePull * sin * dt;
  }

  // Bars: the front wheel turns toward the input, less at speed.
  const targetSteer = -steerIn * (BIKE.maxSteer / (1 + Math.abs(speed) / BIKE.steerHalfSpeed));
  const dSteer = targetSteer - s.steer;
  const steer = s.steer + Math.sign(dSteer) * Math.min(Math.abs(dSteer), BIKE.steerRate * dt);
  // Nearly stopped, the rider paddles the bike round with a foot down.
  const paddle = Math.abs(speed) < BIKE.paddleSpeed ? -steerIn * BIKE.paddleTurn * (1 - Math.abs(speed) / BIKE.paddleSpeed) : 0;
  const yaw = s.grounded ? s.yaw + ((speed * Math.tan(steer)) / BIKE.wheelbase + paddle) * dt : s.yaw;
  const hx = -Math.sin(yaw);
  const hz = -Math.cos(yaw);

  // Move, then slide out of trunks and walls.
  const want = { x: s.x + hx * speed * dt, z: s.z + hz * speed * dt };
  let { x, z } = slideOut(world, want.x, want.z, s.y, hx, hz);
  let blocked = Math.hypot(x - want.x, z - want.z) > 1e-4;

  // Too steep to climb (under the leading wheel), or deep water ahead: stop short.
  let support = bikeSupport(world, x, z, s.y);
  const lead = (speed >= 0 ? 1 : -1) * (BIKE.wheelbase / 2);
  const wx = x + hx * lead;
  const wz = z + hz * lead;
  const probe = 0.3 * Math.sign(lead);
  const climb = (world.ground.heightAt(wx + hx * probe, wz + hz * probe) - world.ground.heightAt(wx, wz)) / 0.3;
  const tooSteep = s.grounded && Math.abs(speed) > 1e-3 && climb > Math.tan((BIKE.maxClimbDeg * Math.PI) / 180);
  if (!rideable(world, x, z) || tooSteep) {
    x = s.x;
    z = s.z;
    support = bikeSupport(world, x, z, s.y);
    blocked = true;
  }
  if (blocked) {
    // Lose the speed that went into the obstacle.
    const along = ((x - s.x) * hx + (z - s.z) * hz) / dt;
    speed = Math.abs(speed) < 0.5 ? 0 : Math.sign(speed) * Math.min(Math.abs(speed), Math.max(0, Math.abs(along))) * 0.9;
    if (x === s.x && z === s.z) speed = -speed * 0.1;
  }

  // Up and down: follow the ground, unless it falls away faster than the bike would.
  let y: number;
  let vy: number;
  let grounded: boolean;
  if (s.grounded) {
    const ballistic = s.y + s.vy * dt - BIKE.gravity * dt * dt;
    if (support >= ballistic - BIKE.stick) {
      y = support;
      vy = Math.max(-25, Math.min(12, (support - s.y) / dt));
      grounded = true;
    } else {
      vy = s.vy - BIKE.gravity * dt;
      y = s.y + vy * dt;
      grounded = false;
    }
  } else {
    vy = s.vy - BIKE.gravity * dt;
    y = s.y + vy * dt;
    grounded = false;
    if (y <= support) {
      y = support;
      vy = 0;
      grounded = true;
    }
  }
  return { x, y, z, yaw, speed, steer, vy, grounded };
}

/** Where the rider steps off: beside the bike on the left, else the right, else behind it. */
export function dismountPoint(world: CollisionWorld, bike: BikeState): Vec3 {
  const fx = -Math.sin(bike.yaw);
  const fz = -Math.cos(bike.yaw);
  const rx = -fz;
  const rz = fx;
  const out = 0.5 + PLAYER_MOVEMENT.radius + 0.25;
  for (const [ax, az] of [
    [-rx * out, -rz * out],
    [rx * out, rz * out],
    [-fx * (BIKE.length / 2 + 0.6), -fz * (BIKE.length / 2 + 0.6)],
    [-rx * (out + 0.8), -rz * (out + 0.8)],
  ] as const) {
    const x = bike.x + ax;
    const z = bike.z + az;
    let clear = true;
    world.near(x, z, PLAYER_MOVEMENT.radius, (s) => {
      if (clear && s.top > bike.y + PLAYER_MOVEMENT.stepHeight && s.bottom < bike.y + PLAYER_MOVEMENT.height && pushOut(s, x, z, PLAYER_MOVEMENT.radius)) clear = false;
    });
    const y = supportHeight(world, x, z, bike.y + 0.3);
    if (clear && Math.abs(y - bike.y) < 1) return { x, y: Math.max(y, Math.min(bike.y, y + 0.05)), z };
  }
  return { x: bike.x, y: bike.y + 0.05, z: bike.z };
}

/** Steepest ground a bike is parked on, degrees. */
const PARK_MAX_SLOPE = 18;

/** Where an island's bike is left: beside the beach trailhead nearest the pier, facing up the trail (or, failing that, on the flat behind the pier). */
export function parkBike(terrain: Pick<Terrain, 'heightAt' | 'slopeAt'>, marina: MarinaLayout, trailheads: readonly SpawnPoint[]): BikeState | null {
  const { foot } = marina;
  const fits = (x: number, z: number, fx: number, fz: number) => {
    if (terrain.heightAt(x, z) < SEA_LEVEL + 0.4) return Infinity;
    // Level under both wheels.
    const slope = Math.max(terrain.slopeAt(x, z), terrain.slopeAt(x - fx, z - fz), terrain.slopeAt(x + fx, z + fz));
    return slope > PARK_MAX_SLOPE ? Infinity : slope;
  };
  let best: { x: number; z: number; yaw: number; score: number } | null = null;
  const head = trailheads.reduce<SpawnPoint | null>(
    (a, h) => (a && Math.hypot(a.x - foot.x, a.z - foot.z) <= Math.hypot(h.x - foot.x, h.z - foot.z) ? a : h),
    null,
  );
  if (head && Math.hypot(head.x - foot.x, head.z - foot.z) < 90) {
    // Up the trail, and across it (clear of where players land, ±3 m).
    const ux = -Math.sin(head.yaw);
    const uz = -Math.cos(head.yaw);
    for (const along of [2, 4, 0, 6]) {
      for (const side of [4.5, -4.5, 5.5, -5.5]) {
        const x = head.x + ux * along - uz * side;
        const z = head.z + uz * along + ux * side;
        const slope = fits(x, z, ux, uz);
        const score = slope + Math.abs(along - 2) * 0.5;
        // Angled a little in toward the trail.
        if (!best || score < best.score) best = { x, z, yaw: head.yaw + 0.3 * Math.sign(side), score };
      }
    }
  }
  if (!best || best.score === Infinity) {
    best = null;
    const { dirX: dx, dirZ: dz } = marina;
    for (let inland = 2; inland <= 12; inland += 1) {
      for (const side of [2.5, -2.5, 3.5, -3.5, 4.5, -4.5, 6, -6]) {
        const x = foot.x - dx * inland + dz * side;
        const z = foot.z - dz * inland - dx * side;
        // Flat first, then close to the pier.
        const score = fits(x, z, dx, dz) + Math.hypot(inland - 4, Math.abs(side) - 2.5) * 0.8;
        if (!best || score < best.score) best = { x, z, yaw: Math.atan2(dx, dz) + 0.5, score };
      }
    }
  }
  if (!best || best.score === Infinity) return null;
  return createBike(best.x, terrain.heightAt(best.x, best.z), best.z, best.yaw);
}
