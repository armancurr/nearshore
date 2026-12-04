import { overFootprint, pushOut, type CollisionWorld } from './collision.ts';
import { approach, moveMode, PLAYER_MOVEMENT as P, speedFor, wishVelocity, type MoveMode } from './movement.ts';
import { SEA_LEVEL } from './terrain.ts';

/**
 * Kinematic character controller (§7.4): a capsule walking on the heightmap
 * and the static shapes in a `CollisionWorld`. Pure: the server steps it
 * authoritatively and the client steps the same function to predict its own
 * player, then replays unacknowledged inputs on top of each server state.
 */

export interface CharacterState {
  /** Feet position. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly grounded: boolean;
  readonly mode: MoveMode;
}

/** One fixed step of player intent. */
export interface CharacterInput {
  /** Strafe and forward, each -1..1 (clamped to length 1). */
  readonly mx: number;
  readonly my: number;
  /** View yaw (0 looks toward -z). */
  readonly yaw: number;
  readonly sprint: boolean;
  /** A jump press to use this step. */
  readonly jump: boolean;
}

/** Fixed step length for player movement, seconds (inputs are one step each). */
export const CHARACTER_STEP = 1 / 60;
/** Keep the feet on the ground walking downhill, within this drop per step. */
const SNAP = 0.4;
/** Longest horizontal move per collision sub-step, meters. */
const SUBSTEP = 0.2;

export function createCharacter(x: number, y: number, z: number): CharacterState {
  return { x, y: y + 0.05, z, vx: 0, vy: 0, vz: 0, grounded: false, mode: 'walk' };
}

/** What the feet can stand on at (x, z): terrain, or the top of a shape within step height. */
export function supportHeight(world: CollisionWorld, x: number, z: number, feetY: number): number {
  let h = world.ground.heightAt(x, z);
  world.near(x, z, P.radius, (s) => {
    if (s.top > h && s.top <= feetY + P.stepHeight && overFootprint(s, x, z, P.radius * 0.5)) h = s.top;
  });
  return h;
}

/** Pushes the capsule out of shapes that are walls at this height (taller than a step). */
function resolveWalls(world: CollisionWorld, x: number, z: number, feetY: number): { x: number; z: number } {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    world.near(x, z, P.radius, (s) => {
      if (s.top <= feetY + P.stepHeight || s.bottom >= feetY + P.height) return;
      const push = pushOut(s, x, z, P.radius);
      if (!push) return;
      x += push.x;
      z += push.z;
      moved = true;
    });
    if (!moved) break;
  }
  return { x, z };
}

const clampInput = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

export function stepCharacter(world: CollisionWorld, s: CharacterState, input: CharacterInput, dt: number): CharacterState {
  const move = { x: clampInput(input.mx), y: clampInput(input.my) };
  const yaw = Number.isFinite(input.yaw) ? input.yaw : 0;
  const depth = Math.max(0, SEA_LEVEL - s.y);
  const mode = s.mode === 'swim' && depth > P.swimExitDepth ? 'swim' : moveMode(s.y, input.sprint, move.y > 0.1);
  const wade = Math.min(1, Math.max(0, (depth - 0.08) / (P.swimDepth - 0.08)));
  const speed = speedFor(mode);
  const wish = wishVelocity(move, yaw, mode === 'swim' ? speed : speed + (P.swimSpeed - speed) * wade);
  let { vx, vy, vz } = s;
  let grounded = s.grounded;

  if (mode === 'swim') {
    const response = 1 - Math.exp(-P.swimResponse * dt);
    vx += (wish.x - vx) * response;
    vz += (wish.z - vz) * response;
    // Critically damped buoyancy. Preserve entry momentum and settle at the surface.
    const spring = P.buoyancyResponse;
    const displacement = s.y - (SEA_LEVEL - P.floatDepth);
    const equilibriumVelocity = (vy - spring * (vy + spring * displacement) * dt) * Math.exp(-spring * dt);
    vy = Math.max(-5, Math.min(4, equilibriumVelocity));
  } else {
    const h = approach({ x: vx, z: vz }, wish, (grounded ? P.groundAccel : P.airAccel) * dt);
    vx = h.x;
    vz = h.z;
    if (grounded && input.jump) {
      vy = P.jumpSpeed;
      grounded = false;
    } else {
      vy -= P.gravity * dt;
    }
  }

  // Horizontal: sub-stepped so fast moves can't tunnel through a trunk.
  const wantX = vx * dt;
  const wantZ = vz * dt;
  const steps = Math.max(1, Math.ceil(Math.hypot(wantX, wantZ) / SUBSTEP));
  let x = s.x;
  let z = s.z;
  const climbLimit = P.maxSlopeDeg;
  for (let i = 0; i < steps; i++) {
    const px = x;
    const pz = z;
    x += wantX / steps;
    z += wantZ / steps;
    // Too steep to walk up: stay put on this sub-step. In the air too, while
    // the face is within reach of the feet, or jumping at a cliff would land
    // you a little higher up it every time.
    const airborne = !grounded && mode !== 'swim';
    const before = world.ground.heightAt(px, pz);
    const after = world.ground.heightAt(x, z);
    const rising = airborne
      ? after > before + 1e-3 && after > s.y - 1
      : after > Math.max(before, mode === 'swim' ? s.y : before) + 1e-3;
    if ((rising && world.ground.slopeAt(x, z) > climbLimit) || (mode === 'swim' && after > s.y + P.stepHeight)) {
      x = px;
      z = pz;
      continue;
    }
    ({ x, z } = resolveWalls(world, x, z, s.y));
  }
  x = Math.max(-world.bound, Math.min(world.bound, x));
  z = Math.max(-world.bound, Math.min(world.bound, z));

  // Vertical.
  let y = s.y + vy * dt;
  const floor = supportHeight(world, x, z, Math.max(s.y, y));
  if (mode === 'swim') {
    if (y < floor) {
      y = floor;
      if (vy < 0) vy = 0;
    }
    grounded = false;
  } else if (y <= floor) {
    y = floor;
    if (vy < 0) vy = 0;
    grounded = true;
  } else if (s.grounded && vy <= 0 && y - floor <= SNAP) {
    y = floor;
    vy = 0;
    grounded = true;
  } else {
    grounded = false;
  }

  // Blocked horizontally (tree, wall): don't keep pushing into it.
  if (dt > 0) {
    const movedX = x - s.x;
    const movedZ = z - s.z;
    if (Math.abs(movedX) < Math.abs(wantX) * 0.5) vx = movedX / dt;
    if (Math.abs(movedZ) < Math.abs(wantZ) * 0.5) vz = movedZ / dt;
  }

  return { x, y, z, vx, vy, vz, grounded, mode };
}
