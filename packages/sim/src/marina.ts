import type { StaticBox } from './collision.ts';
import { SEA_LEVEL, type Terrain, type Vec3 } from './terrain.ts';

/**
 * Marinas (§Phase 5): every island keeps a wooden pier on a beach near one of
 * its trailheads, with an old motorboat moored at its end. Pure layout from
 * the heightmap, shared by the client (which draws the pier and boat) and the
 * server (which collides players with the deck).
 *
 * The pier runs out from the shore along the coast's downhill direction: a
 * ramp up from the beach, plain sections, and an end section with a hoist,
 * as many plain sections as it takes to reach water deep enough for the boat.
 */
export const MARINA = {
  /** Deck height above the sea. */
  deckY: 1.3,
  /** Half the deck's width. */
  halfWidth: 1.15,
  /** Distance between plain sections (the scan's layout, tools/assets/build-marina.ts). */
  pitch: 2.915,
  /** Ramp center → first plain section. */
  rampToMid: 3.165,
  /** Last plain section → end section. */
  midToEnd: 2.985,
  /** Ramp center → its foot on the beach, and how far the foot is below the deck. */
  rampHalf: 1.58,
  rampDrop: 1.4,
  /** End section center → the end of the deck. */
  endHalf: 1.75,
  /** Ramp collision steps (each rise must stay under the player's step height). */
  rampSteps: 4,
  minMids: 2,
  maxMids: 6,
  /** Water at the berth must be at least this deep under the whole boat. */
  berthDepth: 1.6,
  /** Gap between the deck edge and the boat's side. */
  berthGap: 0.35,
} as const;

/** The marina's boat (tools/assets/build-marina.ts `fishing_boat`): about 6.2 × 2.5 m, 0.67 m draft. */
export const MARINA_BOAT = { length: 6.2, beam: 2.5, draft: 0.67 } as const;

/** The marina's jet ski (tools/assets/build-marina.ts `jet_ski`): 3.2 × 1.2 m, 0.26 m below the waterline. */
export const JET_SKI_HULL = { length: 3.2, beam: 1.2, draft: 0.3 } as const;
/** Water under a moored jet ski at least this deep. */
const JET_SKI_BERTH_DEPTH = 0.8;

type HullSize = { readonly length: number; readonly beam: number };
type Berth = { readonly x: number; readonly z: number; readonly yaw: number };

export type PierSectionKind = 'ramp' | 'mid' | 'mid_b' | 'end';

export interface PierSection {
  readonly kind: PierSectionKind;
  /** The section's origin (deck center at deck height), world space. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface MarinaLayout {
  /** Where the ramp meets the beach, world space. */
  readonly foot: Vec3;
  /** Direction out to sea, unit (x, z). */
  readonly dirX: number;
  readonly dirZ: number;
  /** three.js rotation about y that turns local +z (along the pier, out to sea) into the pier's direction. */
  readonly rotY: number;
  readonly sections: readonly PierSection[];
  /** Deck and ramp colliders. */
  readonly boxes: readonly StaticBox[];
  /** Where the boat is moored: alongside the end, bow out to sea. Yaw in the camera convention (0 faces −z). */
  readonly berth: Berth;
  /** Where the jet ski is moored: across the pier from the boat, or off the end. Null if the water there is too shallow. */
  readonly jetSki: Berth | null;
  /** The far end of the deck, world space (for map markers and prompts). */
  readonly end: Vec3;
}

/** Points along the island's coast (ground crossing the sea) every few degrees, with the downhill direction there. */
function coastPoints(terrain: Terrain, steps = 120): { x: number; z: number; nx: number; nz: number }[] {
  const { x: cx, z: cz } = terrain.center;
  const out: { x: number; z: number; nx: number; nz: number }[] = [];
  const reach = terrain.params.size / 2;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    // March in from the sea: the first ground above the sea line is the outer coast.
    let found = false;
    for (let r = reach; r > 10; r -= 0.25) {
      const x = cx + ux * r;
      const z = cz + uz * r;
      if (terrain.heightAt(x, z) < SEA_LEVEL + 0.05) continue;
      // Downhill (seaward) direction from the gradient over a few meters.
      const e = 3;
      const gx = terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z);
      const gz = terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e);
      const len = Math.hypot(gx, gz);
      const nx = len > 1e-6 ? -gx / len : ux;
      const nz = len > 1e-6 ? -gz / len : uz;
      out.push({ x, z, nx, nz });
      found = true;
      break;
    }
    if (!found) continue;
  }
  return out;
}

/** Lays a pier out from `foot` along (dx, dz) with `mids` plain sections. */
function layoutPier(foot: Vec3, dx: number, dz: number, mids: number, side: 1 | -1): MarinaLayout {
  const M = MARINA;
  const deck = SEA_LEVEL + M.deckY;
  const rotY = Math.atan2(dx, dz);
  // Across the pier, to the berth side.
  const sx = dz * side;
  const sz = -dx * side;
  const at = (u: number, v = 0) => ({ x: foot.x + dx * u + sx * v, z: foot.z + dz * u + sz * v });

  const rampU = M.rampHalf;
  const sections: PierSection[] = [{ kind: 'ramp', ...at(rampU), y: deck }];
  let u = rampU + M.rampToMid;
  for (let i = 0; i < mids; i++) {
    sections.push({ kind: i % 2 === 0 ? 'mid' : 'mid_b', ...at(u), y: deck });
    if (i < mids - 1) u += M.pitch;
  }
  u += M.midToEnd;
  sections.push({ kind: 'end', ...at(u), y: deck });
  const endU = u + M.endHalf;

  // Colliders: the level deck from the top of the ramp to the end, then the ramp as steps.
  // They reach well below the sea so boats bump into the pier too.
  const bottom = SEA_LEVEL - 4;
  const boxes: StaticBox[] = [];
  const deckFrom = rampU * 2;
  const mid = at((deckFrom + endU) / 2);
  boxes.push({ x: mid.x, y: (deck + bottom) / 2, z: mid.z, hx: M.halfWidth, hy: (deck - bottom) / 2, hz: (endU - deckFrom) / 2, rotY });
  const stepLen = deckFrom / M.rampSteps;
  for (let k = 0; k < M.rampSteps; k++) {
    const top = deck - M.rampDrop * (1 - (k + 0.5) / M.rampSteps);
    const c = at(stepLen * (k + 0.5));
    boxes.push({ x: c.x, y: (top + bottom) / 2, z: c.z, hx: M.halfWidth, hy: (top - bottom) / 2, hz: stepLen / 2, rotY });
  }

  // The boat lies alongside the end section, bow out to sea.
  const berthU = endU - MARINA_BOAT.length / 2 - 0.3;
  const berth = at(berthU, M.halfWidth + M.berthGap + MARINA_BOAT.beam / 2);
  const end = at(endU);
  return {
    foot,
    dirX: dx,
    dirZ: dz,
    rotY,
    sections,
    boxes,
    berth: { x: berth.x, z: berth.z, yaw: Math.atan2(-dx, -dz) },
    jetSki: null,
    end: { x: end.x, y: deck, z: end.z },
  };
}

/** Shallowest water under a boat at (x, z) facing along (dx, dz), sampled along its length and beam. */
export function shallowestUnder(
  terrain: Pick<Terrain, 'heightAt'>,
  x: number,
  z: number,
  dx: number,
  dz: number,
  hull: HullSize = MARINA_BOAT,
): number {
  let depth = Infinity;
  const { length, beam } = hull;
  for (const u of [-0.5, -0.25, 0, 0.25, 0.5]) {
    for (const v of [-0.5, 0, 0.5]) {
      const px = x + dx * u * length + dz * v * beam;
      const pz = z + dz * u * length - dx * v * beam;
      depth = Math.min(depth, SEA_LEVEL - terrain.heightAt(px, pz));
    }
  }
  return depth;
}

/**
 * The island's marina: on the outer coast within reach of a beach trailhead
 * (not on top of it), away from the cliff and lagoon sites, where the beach
 * shelves into deep water quickly so the pier stays short. Null if the coast
 * has nowhere fitting (every island so far has).
 */
export function planMarina(terrain: Terrain): MarinaLayout | null {
  const heads = terrain.trails.trails
    .filter((t) => (t.kind === 'main' || t.kind === 'trailhead') && t.points.length > 0)
    .map((t) => t.points[0]!);
  const { cliff, lagoon } = terrain.sites;
  let best: { layout: MarinaLayout; score: number } | null = null;

  for (const c of coastPoints(terrain)) {
    if (cliff && Math.hypot(c.x - cliff.x, c.z - cliff.z) < 70) continue;
    if (lagoon && Math.hypot(c.x - lagoon.x, c.z - lagoon.z) < lagoon.radius * 1.6 + 40) continue;
    // A beach, not a cliff: the land behind the shore rises gently.
    const behind = terrain.heightAt(c.x - c.nx * 8, c.z - c.nz * 8);
    if (behind > SEA_LEVEL + 3) continue;
    const head = heads.reduce<{ d: number } | null>((acc, h) => {
      const d = Math.hypot(h.x - c.x, h.z - c.z);
      return acc && acc.d <= d ? acc : { d };
    }, null);
    if (!head || head.d < 8 || head.d > 70) continue;

    // The ramp foot sits where the beach is just above the sea.
    const foot = { x: c.x, y: terrain.heightAt(c.x, c.z), z: c.z };
    for (let mids = MARINA.minMids; mids <= MARINA.maxMids; mids++) {
      let fits: MarinaLayout | null = null;
      for (const side of [1, -1] as const) {
        const layout = layoutPier(foot, c.nx, c.nz, mids, side);
        // The deck stays above the ground all the way out, and the berth is deep enough.
        const clear = layout.sections.every((s) => s.kind === 'ramp' || terrain.heightAt(s.x, s.z) < SEA_LEVEL + 0.4);
        if (!clear) continue;
        if (shallowestUnder(terrain, layout.berth.x, layout.berth.z, c.nx, c.nz) < MARINA.berthDepth) continue;
        fits = layout;
        break;
      }
      if (!fits) continue;
      const score = mids * 6 + Math.abs(head.d - 22);
      if (!best || score < best.score) best = { layout: fits, score };
      break;
    }
  }
  return best ? { ...best.layout, jetSki: jetSkiBerth(terrain, best.layout) } : null;
}

/** The jet ski ties up across the pier end from the boat, or, if that's too shallow, just off the end. */
function jetSkiBerth(terrain: Terrain, layout: MarinaLayout): Berth | null {
  const { dirX: dx, dirZ: dz, end, berth } = layout;
  const yaw = Math.atan2(-dx, -dz);
  // The boat's side of the pier, as a unit vector across it.
  const ox = berth.x - (end.x - dx * (MARINA_BOAT.length / 2 + 0.3));
  const oz = berth.z - (end.z - dz * (MARINA_BOAT.length / 2 + 0.3));
  const len = Math.hypot(ox, oz) || 1;
  const across = MARINA.halfWidth + MARINA.berthGap + JET_SKI_HULL.beam / 2;
  const back = JET_SKI_HULL.length / 2 + 0.6;
  const candidates = [
    { x: end.x - dx * back - (ox / len) * across, z: end.z - dz * back - (oz / len) * across },
    { x: end.x - dx * (back + 2.5) - (ox / len) * across, z: end.z - dz * (back + 2.5) - (oz / len) * across },
    { x: end.x + dx * (JET_SKI_HULL.length / 2 + 1.2), z: end.z + dz * (JET_SKI_HULL.length / 2 + 1.2) },
  ];
  for (const c of candidates) {
    if (shallowestUnder(terrain, c.x, c.z, dx, dz, JET_SKI_HULL) >= JET_SKI_BERTH_DEPTH) return { ...c, yaw };
  }
  return null;
}
