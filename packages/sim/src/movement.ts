import { SEA_LEVEL } from './terrain.ts';

/**
 * Player movement rules shared by client prediction and (from Phase 4) the
 * authoritative server, which uses the same limits to validate speed.
 * Axes follow three.js: +y up, yaw 0 looks down -z.
 */
export const PLAYER_MOVEMENT = {
  radius: 0.35,
  height: 1.8,
  eyeHeight: 1.65,
  walkSpeed: 4.5,
  sprintSpeed: 13,
  swimSpeed: 2.6,
  jumpSpeed: 6.2,
  gravity: 20,
  /** Horizontal acceleration on the ground and in the air (m/s²). */
  groundAccel: 50,
  airAccel: 8,
  maxSlopeDeg: 50,
  stepHeight: 0.45,
  /** Feet deeper than this below the surface means swimming. */
  swimDepth: 1.2,
  /** A swimmer keeps swimming until the shoreline lifts them above this depth. */
  swimExitDepth: 0.98,
  /** Where the feet float while swimming, relative to the surface. */
  floatDepth: 1.35,
  /** Water damps lateral motion and keeps the float-height spring from bouncing. */
  swimResponse: 3.8,
  buoyancyResponse: 5.0,
} as const;

export interface MoveInput {
  /** Strafe, -1 (left) .. 1 (right). */
  x: number;
  /** Forward, -1 (back) .. 1 (forward). */
  y: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

/**
 * World-space horizontal velocity the player wants, from stick/keys input and
 * view yaw. Diagonal input is clamped to length 1, so it is never faster.
 */
export function wishVelocity(input: MoveInput, yaw: number, speed: number): Vec2 {
  let { x, y } = input;
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  // Forward is (-sin, -cos), right is (cos, -sin).
  return {
    x: (x * cos - y * sin) * speed,
    z: (-x * sin - y * cos) * speed,
  };
}

/** Moves `current` toward `target` by at most `maxDelta`, as a 2D vector. */
export function approach(current: Vec2, target: Vec2, maxDelta: number): Vec2 {
  const dx = target.x - current.x;
  const dz = target.z - current.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= maxDelta || dist === 0) return { x: target.x, z: target.z };
  return { x: current.x + (dx / dist) * maxDelta, z: current.z + (dz / dist) * maxDelta };
}

export type MoveMode = 'walk' | 'sprint' | 'swim';

export function moveMode(feetY: number, wantsSprint: boolean, movingForward: boolean): MoveMode {
  if (feetY < SEA_LEVEL - PLAYER_MOVEMENT.swimDepth) return 'swim';
  return wantsSprint && movingForward ? 'sprint' : 'walk';
}

export function speedFor(mode: MoveMode): number {
  switch (mode) {
    case 'swim':
      return PLAYER_MOVEMENT.swimSpeed;
    case 'sprint':
      return PLAYER_MOVEMENT.sprintSpeed;
    case 'walk':
      return PLAYER_MOVEMENT.walkSpeed;
  }
}
