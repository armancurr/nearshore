import type { Vec3 } from './terrain.ts';

/**
 * Items lying in the world, and the rules for reaching and dropping them
 * (§5.4). Pure functions; the client renders and the server (Phase 4) decides.
 */

export interface WorldItem {
  /** World-unique instance id; an item keeps it in inventories and when dropped. */
  readonly uid: number;
  /** Content item id. */
  readonly item: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Rotation about the vertical axis, in radians. */
  readonly rotY: number;
}

export const INTERACT = {
  /** Farthest an item can be from the eye and still be picked up, in meters. */
  range: 2.6,
  /** How far off the view ray an item's center may be, at 1 m (grows with distance). */
  aim: 0.22,
} as const;

/** Where a dropped item lands: a little in front of the player, on the ground. */
export const DROP_DISTANCE = 0.8;

/** Anything that can be aimed at: an item, a console. `aimHeight` is how far above `y` to aim (default 0.08). */
export interface AimPoint extends Vec3 {
  readonly aimHeight?: number;
  /** Reach for this target instead of the default (big things like boats can be used from farther). */
  readonly range?: number;
}

/**
 * The target the player is aiming at: the one closest to the view ray within
 * `range`, favoring targets near the center of view. `dir` must be unit length.
 */
export function findInteractTarget<T extends AimPoint>(
  eye: Vec3,
  dir: Vec3,
  items: Iterable<T>,
  opts: { range: number; aim: number } = INTERACT,
): T | null {
  let best: T | null = null;
  let bestScore = Infinity;
  for (const it of items) {
    // Aim at the item's middle, a little above the ground.
    const dx = it.x - eye.x;
    const dy = it.y + (it.aimHeight ?? 0.08) - eye.y;
    const dz = it.z - eye.z;
    const dist = Math.hypot(dx, dy, dz);
    const range = it.range ?? opts.range;
    if (dist > range) continue;
    const along = dx * dir.x + dy * dir.y + dz * dir.z;
    if (along <= 0) continue;
    const off = Math.sqrt(Math.max(dist * dist - along * along, 0));
    const allowed = opts.aim * Math.max(along, 0.5);
    if (off > allowed) continue;
    const score = off / allowed + dist / range;
    if (score < bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}

/** Ground position for an item dropped by a player at `feet` facing `yaw` (0 = toward -z). */
export function dropPosition(feet: Vec3, yaw: number, heightAt: (x: number, z: number) => number): Vec3 {
  const x = feet.x - Math.sin(yaw) * DROP_DISTANCE;
  const z = feet.z - Math.cos(yaw) * DROP_DISTANCE;
  return { x, y: heightAt(x, z), z };
}
