import { overFootprint, type CollisionWorld } from './collision.ts';
import { supportHeight } from './character.ts';
import { JET_SKI_HULL, MARINA_BOAT } from './marina.ts';
import { PLAYER_MOVEMENT } from './movement.ts';
import { SEA_LEVEL, type Vec3 } from './terrain.ts';

/**
 * Motorboats and jet skis (§Phase 5, Phase 10): a kinematic hull on the sea.
 * Throttle pushes it along its heading, the rudder turns it (harder the
 * faster it goes), water drag slows it, and it stops dead against shallows,
 * the shore and piers. Pure, so the server can step it the same way once
 * boats go online. Each kind of craft is a `Hull`: its size and handling.
 */
export interface Hull {
  readonly length: number;
  readonly beam: number;
  readonly draft: number;
  readonly maxSpeed: number;
  readonly reverseSpeed: number;
  /** Throttle acceleration and braking (m/s²). */
  readonly accel: number;
  readonly brake: number;
  /** Coasting: speed lost per second, as a fraction of speed plus a constant. */
  readonly drag: number;
  readonly dragConstant: number;
  /** Turn rate at speed (rad/s), and how quickly the rudder gets there. */
  readonly turnRate: number;
  readonly turnAccel: number;
  /** Speed at which the rudder has full authority. */
  readonly fullRudderSpeed: number;
  /** Keel clearance the hull needs under it. */
  readonly minDepth: number;
}

/** The old fishing motorboat: slow, heavy, steady. */
export const BOAT: Hull = {
  ...MARINA_BOAT,
  maxSpeed: 12,
  reverseSpeed: 3,
  /** Throttle acceleration and braking (m/s²). */
  accel: 3,
  brake: 6,
  /** Coasting: speed lost per second, as a fraction of speed plus a constant. */
  drag: 0.3,
  dragConstant: 0.4,
  /** Turn rate at speed (rad/s), and how quickly the rudder gets there. */
  turnRate: 0.7,
  turnAccel: 2.2,
  fullRudderSpeed: 4,
  minDepth: MARINA_BOAT.draft + 0.15,
};

/** The jet ski: quick off the mark, fast, turns on the spot, rides in shallow water. */
export const JET_SKI: Hull = {
  ...JET_SKI_HULL,
  maxSpeed: 19,
  reverseSpeed: 2.5,
  accel: 7,
  brake: 9,
  drag: 0.45,
  dragConstant: 0.6,
  turnRate: 1.5,
  turnAccel: 6,
  fullRudderSpeed: 2.5,
  minDepth: JET_SKI_HULL.draft + 0.12,
};

export interface BoatState {
  readonly x: number;
  readonly z: number;
  /** Heading, camera convention: 0 faces −z, positive turns toward −x. */
  readonly yaw: number;
  /** Signed speed along the heading, m/s. */
  readonly speed: number;
  /** Current turn rate, rad/s. */
  readonly turn: number;
}

export interface BoatInput {
  /** −1 (astern) .. 1 (full ahead). */
  readonly throttle: number;
  /** −1 (port, left) .. 1 (starboard, right). */
  readonly steer: number;
}

export function createBoat(x: number, z: number, yaw: number): BoatState {
  return { x, z, yaw, speed: 0, turn: 0 };
}

const clamp1 = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

/** Points around the hull that must stay in open water: bow, stern, both sides. */
function hullProbes(x: number, z: number, yaw: number, hull: Hull): { x: number; z: number }[] {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  // Right of the heading.
  const rx = -fz;
  const rz = fx;
  const half = hull.length / 2;
  const side = hull.beam / 2;
  return [
    { x: x + fx * half, z: z + fz * half },
    { x: x + fx * half * 0.5 + rx * side * 0.6, z: z + fz * half * 0.5 + rz * side * 0.6 },
    { x: x + fx * half * 0.5 - rx * side * 0.6, z: z + fz * half * 0.5 - rz * side * 0.6 },
    { x: x + rx * side, z: z + rz * side },
    { x: x - rx * side, z: z - rz * side },
    { x: x - fx * half, z: z - fz * half },
  ];
}

/** Whether a hull at (x, z, yaw) floats free: deep water under every probe and no pier or rock in the way. */
export function boatFits(world: CollisionWorld, x: number, z: number, yaw: number, hull: Hull = BOAT): boolean {
  if (Math.abs(x) > world.bound || Math.abs(z) > world.bound) return false;
  for (const p of hullProbes(x, z, yaw, hull)) {
    if (SEA_LEVEL - world.ground.heightAt(p.x, p.z) < hull.minDepth) return false;
    let hit = false;
    world.near(p.x, p.z, 0.2, (s) => {
      if (!hit && s.bottom < SEA_LEVEL + 0.5 && s.top > SEA_LEVEL - 0.5 && overFootprint(s, p.x, p.z, 0.15)) hit = true;
    });
    if (hit) return false;
  }
  return true;
}

/** One step. `speedScale` lowers the top speed in rough water (weather `boatSpeedScale`). */
export function stepBoat(world: CollisionWorld, s: BoatState, input: BoatInput, dt: number, speedScale = 1, hull: Hull = BOAT): BoatState {
  const throttle = clamp1(input.throttle);
  const steer = clamp1(input.steer);
  let speed = s.speed;

  if (throttle > 0.05) {
    const target = hull.maxSpeed * speedScale * throttle;
    speed = speed < target ? Math.min(target, speed + hull.accel * dt) : Math.max(target, speed - hull.drag * speed * dt);
    if (speed < 0) speed = Math.min(0, speed + hull.brake * dt);
  } else if (throttle < -0.05) {
    if (speed > 0) speed = Math.max(0, speed - hull.brake * dt);
    else speed = Math.max(-hull.reverseSpeed * -throttle, speed - hull.accel * 0.5 * dt);
  } else {
    const loss = (hull.drag * Math.abs(speed) + hull.dragConstant) * dt;
    speed = Math.abs(speed) <= loss ? 0 : speed - Math.sign(speed) * loss;
  }

  // The rudder bites harder with way on; a little steerage even when slow.
  const authority = Math.max(0.15, Math.min(1, Math.abs(speed) / hull.fullRudderSpeed)) * (speed < -0.1 ? -1 : 1);
  const targetTurn = -steer * hull.turnRate * authority;
  const dTurn = targetTurn - s.turn;
  const turn = s.turn + Math.sign(dTurn) * Math.min(Math.abs(dTurn), hull.turnAccel * dt);

  const yaw = s.yaw + turn * dt;
  const x = s.x - Math.sin(yaw) * speed * dt;
  const z = s.z - Math.cos(yaw) * speed * dt;
  if (boatFits(world, x, z, yaw, hull)) return { x, z, yaw, speed, turn };
  // Aground or against the pier: stop with a small knock back, keep turning if that still fits.
  if (boatFits(world, s.x, s.z, yaw, hull)) return { x: s.x, z: s.z, yaw, speed: -speed * 0.15, turn };
  return { x: s.x, z: s.z, yaw: s.yaw, speed: -speed * 0.15, turn: 0 };
}

/**
 * Where a player steps off the boat: onto a pier deck or dry ground beside
 * the hull if there is one (nearest the helm first), otherwise into the
 * water over the side.
 */
export function disembarkPoint(world: CollisionWorld, boat: BoatState, hull: Hull = BOAT): Vec3 {
  const fx = -Math.sin(boat.yaw);
  const fz = -Math.cos(boat.yaw);
  const rx = -fz;
  const rz = fx;
  const out = hull.beam / 2 + PLAYER_MOVEMENT.radius + 0.5;
  const high = SEA_LEVEL + 3;
  const reach = hull.length / 6.2;
  for (const along of [0.6, 0, 1.6, -1.2, 2.4, -2.2].map((a) => a * reach)) {
    for (const side of [1, -1]) {
      for (const extra of [0, 0.8, 1.6, 2.6, 3.8]) {
        const x = boat.x + fx * along + rx * side * (out + extra);
        const z = boat.z + fz * along + rz * side * (out + extra);
        const y = supportHeight(world, x, z, high);
        if (y > SEA_LEVEL - 0.3 && y < high) return { x, y, z };
      }
    }
  }
  return { x: boat.x + rx * out, y: SEA_LEVEL - PLAYER_MOVEMENT.floatDepth, z: boat.z + rz * out };
}
