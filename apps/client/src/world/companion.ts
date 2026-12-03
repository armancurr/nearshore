import type { Archipelago, Trail } from '@nearshore/sim';
import { Character, type CharacterModel } from './characters.ts';

/**
 * Solo play's second player: player 2's body, out on the path nearest your
 * spawn, walking up it a way and back down, jogging every other lap. Only a
 * figure to see the characters moving beside you (online, the second player
 * is a real one); it doesn't block or interact.
 */

/** Stretch of the path walked (point indexes, 1 m apart), and the step to the side of its centerline, m. */
const FROM = 4;
const TO = 110;
const SIDE = 0.9;
/** Walking and jogging pace, m/s, and the pause at each end, s. */
const PACES = [1.5, 3.4];
const PAUSE = 2.5;

export function createCompanion(model: CharacterModel, archipelago: Archipelago, near: { x: number; z: number }) {
  const trails: Trail[] = archipelago.islands.flatMap((i) => i.terrain.trails.trails).filter((t) => t.kind === 'main' || t.kind === 'trailhead');
  const nearest = (t: Trail) => Math.hypot(t.points[0]!.x - near.x, t.points[0]!.z - near.z);
  const trail = trails.reduce<Trail | null>((a, t) => (a && nearest(a) <= nearest(t) ? a : t), null);
  const character = new Character(model);
  character.root.name = 'companion';
  if (!trail || trail.points.length < FROM + 4) return { root: character.root, update: () => {} };
  const pts = trail.points.slice(FROM, Math.min(TO, trail.points.length));

  // Distance along the walked stretch, and where each point sits on it.
  const along: number[] = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
  const length = along[along.length - 1]!;

  let s = 0;
  let dir = 1;
  let lap = 0;
  let wait = PAUSE;
  return {
    root: character.root,
    update(dt: number) {
      let speed = 0;
      if (wait > 0) wait -= dt;
      else {
        speed = PACES[lap % PACES.length]!;
        s += dir * speed * dt;
        if (s >= length || s <= 0) {
          s = Math.max(0, Math.min(length, s));
          dir = -dir;
          lap++;
          wait = PAUSE;
        }
      }
      let i = 1;
      while (i < along.length - 1 && along[i]! < s) i++;
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const t = (s - along[i - 1]!) / Math.max(along[i]! - along[i - 1]!, 1e-6);
      const dx = (b.x - a.x) * dir;
      const dz = (b.z - a.z) * dir;
      const len = Math.hypot(dx, dz) || 1;
      // Keep to the right of the path, whichever way he's going.
      const x = a.x + (b.x - a.x) * t - (dz / len) * SIDE;
      const z = a.z + (b.z - a.z) * t + (dx / len) * SIDE;
      character.root.position.set(x, archipelago.heightAt(x, z), z);
      character.root.rotation.set(0, Math.atan2(-dx, -dz), 0);
      character.update(dt, { speed, grounded: true, swimming: false, pose: 'stand' });
    },
  };
}
