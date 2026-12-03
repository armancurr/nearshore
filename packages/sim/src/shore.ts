import type { Archipelago } from './archipelago.ts';
import type { StaticCylinder } from './collision.ts';
import { deriveSeed } from './noise.ts';
import { createRng } from './rng.ts';
import { SEA_LEVEL, type Terrain } from './terrain.ts';

/**
 * Shore dressing (Phase 8): boulders round each lagoon's waterline, some
 * standing in the shallows, and driftwood washed up on the lagoon shore and
 * the beaches. Seeded and pure; the bigger rocks are colliders.
 */

/** A scan from rocks.glb placed in world space (1 m footprint, resting on y = 0). */
export interface ShorePiece {
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  /** Lean about the piece's own x axis, radians. */
  readonly tilt: number;
  readonly scale: readonly [number, number, number];
  /** Which palette ramp it takes: rock, or bleached wood. */
  readonly look: 'rock' | 'driftwood';
}

export interface ShoreAvoid {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

const LAGOON_ROCKS = ['rock_moss_set_01_1', 'rock_moss_set_01_2', 'rock_moss_set_01_3', 'rock_moss_set_01_4', 'rock_moss_set_01_6', 'boulder_01'];
const SMALL_ROCKS = ['rock_moss_set_02_1', 'rock_moss_set_02_2', 'rock_moss_set_02_3', 'rock_moss_set_02_4', 'rock_moss_set_02_5'];
const DRIFTWOOD = 'dead_tree_trunk_02';

/** How the dressing is spread. */
export const SHORE = {
  /** Directions round a lagoon tried for a rock cluster, and the chance each gets one. */
  lagoonDirections: 80,
  lagoonChance: 0.55,
  /** Driftwood logs per lagoon, and per island along the open beaches. */
  lagoonLogs: 3,
  beachLogs: 7,
  /** Most the ground may rise or fall under a log's length, meters. */
  logLevel: 0.3,
  /** Rocks at least this wide (m) are colliders. */
  solidFrom: 0.9,
} as const;

/** Where the ground first comes out of the water, marching from (x, z) along (dx, dz). */
function waterline(terrain: Terrain, x: number, z: number, dx: number, dz: number, from: number, to: number): number | null {
  for (let r = from; r <= to; r += 0.4) {
    if (terrain.heightAt(x + dx * r, z + dz * r) > SEA_LEVEL + 0.05) return r;
  }
  return null;
}

/** Ground slope (rise per meter) at a point. */
function slopeAt(terrain: Terrain, x: number, z: number): number {
  const e = 1;
  return Math.hypot(terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z), terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e)) / (2 * e);
}

export function planShore(archipelago: Pick<Archipelago, 'islands' | 'seed'>, avoid: readonly ShoreAvoid[]) {
  const pieces: ShorePiece[] = [];
  const cylinders: StaticCylinder[] = [];
  const clear = (x: number, z: number, r: number) => !avoid.some((a) => Math.hypot(a.x - x, a.z - z) < a.radius + r);

  const rock = (rng: ReturnType<typeof createRng>, terrain: Terrain, model: string, x: number, z: number, size: number) => {
    const ground = terrain.heightAt(x, z);
    // Sunk a quarter of its height, so it sits in the ground (or the lagoon bed).
    const y = ground - size * 0.18;
    pieces.push({ model, x, y, z, rotY: rng.next() * Math.PI * 2, tilt: (rng.next() - 0.5) * 0.25, scale: [size, size * (0.8 + rng.next() * 0.4), size], look: 'rock' });
    if (size >= SHORE.solidFrom) cylinders.push({ x, y, z, radius: size * 0.38, height: size * 0.7 });
  };

  /** Lays a log along `along` if the ground under its whole length is dry and level enough; false if not. */
  const log = (rng: ReturnType<typeof createRng>, terrain: Terrain, x: number, z: number, along: number, short = false): boolean => {
    const length = short ? 0.9 + rng.next() * 1.4 : 3 + rng.next() * 2.2;
    const rotY = along + (rng.next() - 0.5) * 0.9;
    // The scan's long axis is its local x; rotated about y that points along (cos, −sin).
    const ex = Math.cos(rotY) * (length / 2);
    const ez = -Math.sin(rotY) * (length / 2);
    const under = [-1, -0.5, 0, 0.5, 1].map((t) => terrain.heightAt(x + ex * t, z + ez * t));
    const low = Math.min(...under);
    // No bridging a dip or hanging an end over the water: it would float.
    if (low < SEA_LEVEL + 0.15 || Math.max(...under) - low > SHORE.logLevel) return false;
    pieces.push({
      model: DRIFTWOOD,
      x,
      y: low - Math.min(0.12, length * 0.04),
      z,
      rotY,
      tilt: (rng.next() - 0.5) * 0.08,
      scale: [length, length * 0.7, length * 0.75],
      look: 'driftwood',
    });
    return true;
  };

  for (const island of archipelago.islands) {
    const { terrain } = island;
    const rng = createRng(deriveSeed(archipelago.seed, 9500 + island.index));
    const lagoon = terrain.sites.lagoon;

    if (lagoon) {
      const { x: cx, z: cz, radius } = lagoon;
      for (let k = 0; k < SHORE.lagoonDirections; k++) {
        const a = (k / SHORE.lagoonDirections) * Math.PI * 2 + rng.next() * 0.08;
        const chance = rng.next();
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const r = waterline(terrain, cx, cz, dx, dz, radius * 0.25, radius * 1.8);
        if (r === null || chance > SHORE.lagoonChance) continue;
        // The main rock straddles the waterline; one or two smaller ones lie about it.
        const into = -0.4 + rng.next() * 1.6;
        const x = cx + dx * (r - into);
        const z = cz + dz * (r - into);
        const size = 1.1 + rng.next() * 2.2;
        if (!clear(x, z, size) || terrain.trailDistanceAt(x, z) < 2 + size / 2) continue;
        rock(rng, terrain, rng.pick(LAGOON_ROCKS), x, z, size);
        const extra = rng.int(1, 3);
        for (let e = 0; e < extra; e++) {
          const b = rng.next() * Math.PI * 2;
          const d = size * 0.6 + rng.next() * 1.2;
          const ex = x + Math.cos(b) * d;
          const ez = z + Math.sin(b) * d;
          if (!clear(ex, ez, 0.5) || terrain.trailDistanceAt(ex, ez) < 1.5) continue;
          rock(rng, terrain, rng.pick(SMALL_ROCKS), ex, ez, 0.35 + rng.next() * 0.45);
        }
      }
      // Driftwood washed up just above the lagoon's waterline, lying along the shore.
      let logs = 0;
      for (let attempt = 0; attempt < 60 && logs < SHORE.lagoonLogs; attempt++) {
        const a = rng.next() * Math.PI * 2;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const r = waterline(terrain, cx, cz, dx, dz, radius * 0.25, radius * 1.8);
        if (r === null) continue;
        const inland = r + 1.2 + rng.next() * 1.5;
        const x = cx + dx * inland;
        const z = cz + dz * inland;
        if (terrain.heightAt(x, z) < SEA_LEVEL + 0.25) continue;
        if (!clear(x, z, 3) || terrain.trailDistanceAt(x, z) < 3 || slopeAt(terrain, x, z) > 0.3) continue;
        if (log(rng, terrain, x, z, Math.atan2(dx, dz) + Math.PI / 2)) logs++;
      }
    }

    // Driftwood along the island's beaches: low, gently sloping ground just above the sea.
    const { x: ix, z: iz } = terrain.center;
    let logs = 0;
    for (let attempt = 0; attempt < 200 && logs < SHORE.beachLogs; attempt++) {
      const a = rng.next() * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      // March in from beyond the island's edge to where the beach starts.
      let r = terrain.params.radius * 1.6;
      while (r > 0 && terrain.heightAt(ix + dx * r, iz + dz * r) < SEA_LEVEL + 0.3) r -= 1;
      if (r <= 0) continue;
      const inland = r - 0.5 - rng.next() * 3;
      const x = ix + dx * inland;
      const z = iz + dz * inland;
      const h = terrain.heightAt(x, z);
      if (h < SEA_LEVEL + 0.25 || h > SEA_LEVEL + 1.6 || slopeAt(terrain, x, z) > 0.22) continue;
      if (!clear(x, z, 3) || terrain.trailDistanceAt(x, z) < 3) continue;
      if (pieces.some((p) => p.look === 'driftwood' && Math.hypot(p.x - x, p.z - z) < 40)) continue;
      if (log(rng, terrain, x, z, a + Math.PI / 2)) logs++;
    }

    // Mixed wrack deposits near the high-water mark, in irregular patches.
    // A separate stream keeps this dressing independent of lagoon placement.
    const beachRng = createRng(deriveSeed(archipelago.seed, 9610 + island.index));
    for (let attempt = 0; attempt < 64; attempt++) {
      const a = beachRng.next() * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      let r = terrain.params.radius * 1.6;
      while (r > 0 && terrain.heightAt(ix + dx * r, iz + dz * r) < SEA_LEVEL + 0.42) r -= 1;
      if (r <= 0) continue;
      const x = ix + dx * r;
      const z = iz + dz * r;
      if (terrain.heightAt(x, z) > SEA_LEVEL + 1.2 || slopeAt(terrain, x, z) > 0.32) continue;
      if (!clear(x, z, 2) || terrain.trailDistanceAt(x, z) < 2.5) continue;

      const count = beachRng.int(3, 7);
      for (let i = 0; i < count; i++) {
        const along = (beachRng.next() - 0.5) * 5;
        const across = (beachRng.next() - 0.5) * 1.4;
        const px = x - dz * along + dx * across;
        const pz = z + dx * along + dz * across;
        const h = terrain.heightAt(px, pz);
        if (h < SEA_LEVEL - 0.15 || h > SEA_LEVEL + 1.3 || !clear(px, pz, 0.6)) continue;
        const size = 0.07 + beachRng.next() ** 2 * 0.32;
        rock(beachRng, terrain, `${beachRng.pick(SMALL_ROCKS)}_pebble`, px, pz, size);
      }
      if (beachRng.next() < 0.19 && !pieces.some((p) => p.look === 'driftwood' && Math.hypot(p.x - x, p.z - z) < 7)) {
        log(beachRng, terrain, x, z, a + Math.PI / 2, true);
      }
    }
  }
  return { pieces, cylinders };
}
