import type { Archipelago } from './archipelago.ts';
import type { StaticBox, StaticCylinder } from './collision.ts';
import { deriveSeed } from './noise.ts';
import { createRng } from './rng.ts';
import { createLayoutBuilder } from './site-kit.ts';
import { SEA_LEVEL, type Terrain, type Vec3 } from './terrain.ts';

/**
 * Places worth exploring (§Phase 8): ranger huts, container outposts,
 * concrete bunkers and rock shelters (caves under a slab of rock, backed into
 * a hillside) set back from the trails, each with its loot spots (tables,
 * shelves, bunks, crates). Seeded and pure, so the server and every
 * client agree on where everything is; what each spot holds is rolled
 * separately (`distributeLoot`).
 */

export type PlaceKind = 'ranger_hut' | 'outpost' | 'bunker' | 'rock_shelter';

/** What a spot holds: loose items on a surface, or a crate that has to be opened (locked ones take a crowbar). */
export type LootSpotKind = 'surface' | 'crate' | 'locked_crate';

/** The item that pries a locked crate open. */
export const CRATE_OPENER = 'crowbar';

export interface LootSpot {
  /** Unique across the match. */
  readonly id: string;
  readonly kind: LootSpotKind;
  /** Loot table to roll from (content id). */
  readonly table: string;
  /** World position of the surface (or the crate's base). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
}

export interface Place {
  readonly id: string;
  readonly kind: PlaceKind;
  readonly island: number;
  /** Floor center, world space (top of the plinth). */
  readonly center: Vec3;
  /** Local +z (the door side) toward the trail. */
  readonly yaw: number;
  /** How far the plinth reaches down to the lowest ground under it. */
  readonly plinthDepth: number;
  readonly boxes: readonly StaticBox[];
  readonly cylinders: readonly StaticCylinder[];
  readonly loot: readonly LootSpot[];
  /** Steps up to the door where the ground in front is low (local: center x, z, top and bottom heights). */
  readonly steps: readonly { readonly x: number; readonly z: number; readonly top: number; readonly bottom: number }[];
  /** Rock scans that make up a rock shelter (empty for built places). */
  readonly rocks: readonly RockPiece[];
  toWorld(p: { x: number; y: number; z: number }): Vec3;
}

/** Footprint half-extents (local x, z), its loot table, and how often it's picked. */
export const PLACE_KINDS: Record<
  PlaceKind,
  { readonly half: readonly [number, number]; readonly table: string; readonly weight: number; readonly door: number }
> = {
  ranger_hut: { half: [2.9, 3.0], table: 'ranger_hut', weight: 3, door: -0.7 },
  outpost: { half: [4.2, 3.6], table: 'outpost', weight: 2, door: -2.6 },
  bunker: { half: [3.3, 3.4], table: 'bunker', weight: 2, door: 0 },
  rock_shelter: { half: [6.4, 4.4], table: 'rock_shelter', weight: 3, door: 0 },
};

/**
 * A rock scan placed in a place's local frame (rocks.glb models are 1 m
 * across their footprint and rest on y = 0; `size` is that model's bounds).
 */
export interface RockPiece {
  readonly model: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  /** Tilt about local x, radians (roof slabs). */
  readonly tilt: number;
  readonly scale: readonly [number, number, number];
}

/** Bounds of the rock scans a shelter uses, as normalized in rocks.glb (x, y, z). */
export const SHELTER_ROCK_SIZE: Record<string, readonly [number, number, number]> = {
  mountainside: [1, 1.03, 0.52],
  rock_face_02: [1, 0.91, 0.78],
  rock_07: [0.52, 0.45, 1],
  rock_moss_set_01_1: [1, 0.6, 0.8],
  rock_moss_set_01_4: [1, 0.83, 0.8],
  rock_moss_set_01_6: [1, 0.46, 0.8],
  boulder_01: [1, 0.54, 0.8],
};

/**
 * Rock shelter: a hollow under a slab, walled by rock faces on three sides,
 * backed into the slope (local −z is uphill). Interior half-width and depth,
 * the headroom under the slab, and where the crate and floor spots are.
 */
export const ROCK_SHELTER = {
  inner: { halfWidth: 2.2, back: -2.5, front: 2.6 },
  headroom: 2.4,
  /** How far rocks sink below the lowest ground under them. */
  sink: 0.7,
  crate: { x: 1.3, z: -1.7, rotY: 0.35 },
  floor: [
    { x: -1.2, z: -1.6 },
    { x: -1.4, z: 1.0 },
  ],
  fire: { x: 0.2, z: 0.9 },
} as const;

/** Stair treads up to a door. */
export const PLACE_STEP = { rise: 0.3, run: 0.36, width: 1.4 } as const;

/** No flight of steps longer than this (the planner keeps places off steep ground). */
const MAX_STEPS = 14;

/** A crate's collider (the crate scans are about this size). */
export const CRATE = { w: 0.85, h: 0.6, d: 0.6 } as const;

/** Ranger hut: a timber cabin (set back by `z`) with a porch in front (+z), table, shelf and bunk. */
export const RANGER_HUT = {
  z: -0.75,
  width: 5.2,
  depth: 4.2,
  height: 2.6,
  wall: 0.15,
  door: { x: -0.7, width: 1.0, height: 2.0 },
  porch: 1.6,
  table: { x: 1.4, z: -1.3, w: 1.2, h: 0.76, d: 0.8 },
  shelf: { x: -1.0, z: -1.82, w: 1.4, h: 1.2, d: 0.4 },
  bunk: { x: -2.0, z: 0.8, w: 0.9, h: 0.45, d: 1.9 },
} as const;

/** Outpost: two shipping containers on a pad, one open with shelving, crates between them. */
export const OUTPOST = {
  container: { length: 6.06, width: 2.44, height: 2.59, wall: 0.1 },
  /** Container centers (x); both run along z. */
  open: -2.6,
  closed: 2.6,
  shelf: { w: 0.5, h: 1.2, d: 3.2 },
  mast: { x: 3.4, z: -3.2 },
} as const;

/** Bunker: a concrete pillbox, door at +z, workbench, shelf and an ammo crate. */
export const BUNKER = {
  width: 6,
  depth: 5,
  height: 2.3,
  wall: 0.45,
  door: 1.1,
  bench: { x: 0.4, z: -1.75, w: 2.2, h: 0.9, d: 0.7 },
  shelf: { x: 2.3, z: 0.3, w: 0.45, h: 1.2, d: 1.6 },
  crate: { x: -1.9, z: -1.5 },
} as const;

type Builder = ReturnType<typeof createLayoutBuilder>;

/** Four walls centered on local z `oz`, with a doorway in the +z wall (the lintel above it too). */
export function room(
  b: { box(w: number, h: number, d: number, x: number, y: number, z: number): void },
  W: number,
  D: number,
  H: number,
  wall: number,
  doorX: number,
  doorW: number,
  doorH: number,
  oz = 0,
) {
  const y = H / 2;
  b.box(W, H, wall, 0, y, oz - D / 2 + wall / 2);
  b.box(wall, H, D, -W / 2 + wall / 2, y, oz);
  b.box(wall, H, D, W / 2 - wall / 2, y, oz);
  const left = doorX - doorW / 2 + W / 2;
  const right = W / 2 - (doorX + doorW / 2);
  b.box(left, H, wall, -W / 2 + left / 2, y, oz + D / 2 - wall / 2);
  b.box(right, H, wall, W / 2 - right / 2, y, oz + D / 2 - wall / 2);
  b.box(doorW, H - doorH, wall, doorX, doorH + (H - doorH) / 2, oz + D / 2 - wall / 2);
}

/** Ground height relative to the place's floor, at local (x, z). */
type LocalGround = (x: number, z: number) => number;

function layoutPlace(kind: PlaceKind, b: Builder, id: string, table: string, ground: LocalGround, rocks: RockPiece[]) {
  const loot: { kind: LootSpotKind; x: number; y: number; z: number; rotY: number; table: string }[] = [];
  const surface = (x: number, y: number, z: number, rotY = 0) => loot.push({ kind: 'surface', x, y, z, rotY, table });
  const crate = (x: number, z: number, rotY: number, locked: boolean, y = 0) => {
    b.box(CRATE.w, CRATE.h, CRATE.d, x, y + CRATE.h / 2, z, rotY);
    loot.push({ kind: locked ? 'locked_crate' : 'crate', x, y: y + CRATE.h, z, rotY, table: locked ? 'military_crate' : 'crate' });
  };

  if (kind === 'ranger_hut') {
    const R = RANGER_HUT;
    const oz = R.z;
    room(b, R.width, R.depth, R.height, R.wall, R.door.x, R.door.width, R.door.height, oz);
    const { table: T, shelf: S, bunk: K } = R;
    b.box(T.w, T.h, T.d, T.x, T.h / 2, oz + T.z);
    b.box(S.w, S.h, S.d, S.x, S.h / 2, oz + S.z);
    b.box(K.w, K.h, K.d, K.x, K.h / 2, oz + K.z);
    surface(T.x - 0.3, T.h, oz + T.z - 0.1, 0.4);
    surface(T.x + 0.3, T.h, oz + T.z + 0.1, 1.9);
    surface(S.x - 0.35, S.h, oz + S.z, 0);
    surface(S.x + 0.35, S.h, oz + S.z, 1.2);
    surface(K.x, K.h, oz + K.z - 0.4, 2.6);
    surface(0.9, 0, oz + 0.9, 0.7);
    crate(R.width / 2 - 0.6, oz + R.depth / 2 + 0.75, 0.2, false);
  } else if (kind === 'outpost') {
    const C = OUTPOST.container;
    const hl = C.length / 2;
    const hw = C.width / 2;
    // Open container: side walls, back wall, roof; its doors stand open at +z.
    const x = OUTPOST.open;
    b.box(C.wall, C.height, C.length, x - hw + C.wall / 2, C.height / 2, 0);
    b.box(C.wall, C.height, C.length, x + hw - C.wall / 2, C.height / 2, 0);
    b.box(C.width, C.height, C.wall, x, C.height / 2, -hl + C.wall / 2);
    b.box(C.width, 0.1, C.length, x, C.height - 0.05, 0);
    const S = OUTPOST.shelf;
    const sx = x + hw - C.wall - S.w / 2;
    b.box(S.w, S.h, S.d, sx, S.h / 2, -0.9);
    surface(sx, S.h, -1.9, 0.3);
    surface(sx, S.h, -0.4, 1.4);
    surface(x - 0.5, 0, -2.2, 2.0);
    // Closed container: solid.
    b.box(C.width, C.height, C.length, OUTPOST.closed, C.height / 2, 0);
    crate(0, 1.8, 0.15, true);
    crate(0.2, -0.4, -0.3, false);
    b.cylinder(OUTPOST.mast.x, OUTPOST.mast.z, 0.12, 7);
  } else if (kind === 'rock_shelter') {
    layoutShelter(b, ground, rocks);
    const S = ROCK_SHELTER;
    crate(S.crate.x, S.crate.z, S.crate.rotY, false, ground(S.crate.x, S.crate.z));
    for (const f of S.floor) surface(f.x, ground(f.x, f.z) + 0.02, f.z, f.x * 2);
  } else {
    const B = BUNKER;
    room(b, B.width, B.depth, B.height, B.wall, 0, B.door, 1.95);
    b.box(B.width, 0.3, B.depth, 0, B.height + 0.15, 0);
    const { bench: T, shelf: S } = B;
    b.box(T.w, T.h, T.d, T.x, T.h / 2, T.z);
    b.box(S.w, S.h, S.d, S.x, S.h / 2, S.z);
    surface(T.x - 0.6, T.h, T.z, 0.2);
    surface(T.x + 0.6, T.h, T.z + 0.05, 1.7);
    surface(S.x, S.h, S.z - 0.3, 0.9);
    surface(-0.6, 0, 0.6, 2.4);
    crate(B.crate.x, B.crate.z, 0.25, true);
  }
  return loot.map((l, i) => ({ ...l, id: `${id}:${i}` }));
}

/** The rocks of a shelter, fitted to the ground, and a box collider for each. */
function layoutShelter(b: Builder, ground: LocalGround, rocks: RockPiece[]) {
  const S = ROCK_SHELTER;
  const { halfWidth: hw, back, front } = S.inner;
  // Floor: the highest ground inside sets the slab's underside.
  let floorHi = -Infinity;
  for (let x = -hw; x <= hw; x += hw / 2) for (let z = back; z <= front; z += (front - back) / 4) floorHi = Math.max(floorHi, ground(x, z));
  const roofBottom = floorHi + S.headroom;
  /** Lowest ground under a footprint (local center, half extents). */
  const baseUnder = (x: number, z: number, ex: number, ez: number) =>
    Math.min(ground(x - ex, z - ez), ground(x + ex, z - ez), ground(x - ex, z + ez), ground(x + ex, z + ez), ground(x, z)) - S.sink;

  const piece = (model: string, x: number, z: number, rotY: number, sx: number, sz: number, top: number) => {
    const size = SHELTER_ROCK_SIZE[model]!;
    // Footprint in the place frame (quarter turns swap x and z).
    const quarter = Math.abs(Math.sin(rotY)) > 0.7;
    const ex = ((quarter ? size[2] * sz : size[0] * sx) / 2) * 0.85;
    const ez = ((quarter ? size[0] * sx : size[2] * sz) / 2) * 0.85;
    const y = baseUnder(x, z, ex, ez);
    // Walls stretch to reach the slab; boulders only so far (no taller than they are wide), or they turn into spikes.
    const wall = model === 'mountainside' || model === 'rock_face_02';
    const reach = Math.max(0.5, (top - y) / size[1]);
    const sy = wall ? reach : Math.min(reach, (size[0] * Math.max(sx, sz)) / size[1]);
    rocks.push({ model, x, y, z, rotY, tilt: 0, scale: [sx, sy, sz] });
    const h = size[1] * sy * 0.92;
    b.box(ex * 2, h, ez * 2, x, y + h / 2, z);
  };

  const wallDepth = 2.2;
  // Back wall into the hill, side walls up past the slab's edge, the slab on top.
  piece('mountainside', 0, back - 0.75, 0, hw * 2 + 3.4, 1.5 / 0.52, roofBottom + 2.6);
  piece('rock_face_02', -(hw + wallDepth / 2), (back + front) / 2 - 0.4, Math.PI / 2, front - back + 1.6, wallDepth / 0.78, roofBottom + 1.3);
  piece('rock_face_02', hw + wallDepth / 2, (back + front) / 2 - 0.2, -Math.PI / 2, front - back + 1.2, wallDepth / 0.78, roofBottom + 1.5);
  // The slab: rock_07 turned a quarter so its long side spans the walls; it isn't a collider (out of reach).
  const slabW = hw * 2 + wallDepth * 2 + 0.4;
  const slabD = front - back + 1.6;
  rocks.push({ model: 'rock_07', x: 0, y: roofBottom - 0.15, z: (back + front) / 2 - 0.3, rotY: Math.PI / 2, tilt: -0.06, scale: [slabD / 0.52, 1.5 / 0.45, slabW] });
  // Bulk: boulders heaped on the flanks and over the back, so it reads as an outcrop, not a doorway.
  const flank = hw + wallDepth + 1.1;
  piece('boulder_01', -flank, back + 0.6, 0.4, 3.4, 3.2, roofBottom + 0.9);
  piece('rock_moss_set_01_4', flank, back + 0.2, 2.6, 3.2, 3.0, roofBottom + 1.1);
  piece('rock_moss_set_01_6', -flank + 0.2, front - 1.2, 1.7, 2.8, 2.6, roofBottom - 0.4);
  piece('boulder_01', flank - 0.1, front - 1.4, 4.0, 2.6, 2.6, roofBottom - 0.2);
  for (const [x, z, model, size, rotY] of [
    [-1.6, back + 0.4, 'rock_moss_set_01_1', 3.0, 0.9],
    [1.9, back + 1.0, 'boulder_01', 2.6, 2.1],
  ] as const) {
    rocks.push({ model, x, y: roofBottom + 0.9, z, rotY, tilt: 0.1, scale: [size, size * 0.8, size] });
  }
  // A ring of stones round an old fire (drawn only; the client adds the ashes).
  const { fire } = S;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const x = fire.x + Math.cos(a) * 0.48;
    const z = fire.z + Math.sin(a) * 0.48;
    rocks.push({ model: `rock_moss_set_02_${(k % 7) + 1}_pebble`, x, y: ground(x, z) - 0.05, z, rotY: a, tilt: 0, scale: [0.26, 0.3, 0.26] });
  }
  // Boulders by the mouth.
  piece('rock_moss_set_01_1', -(hw + 1.6), front + 0.4, 0.6, 2.0, 2.0, ground(-(hw + 1.6), front + 0.4) + 1.0);
  piece('rock_moss_set_01_4', hw + 1.7, front + 0.2, 2.2, 1.7, 1.7, ground(hw + 1.7, front + 0.2) + 1.2);
}

export interface PlaceAvoid {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** How many places an island gets: by its size. */
function placeCount(terrain: Terrain): number {
  return Math.max(2, Math.min(5, Math.round(1 + 3 * (terrain.params.radius / 230) ** 2)));
}

/**
 * Picks spots set back from the trails: level enough for the footprint, dry,
 * off every trail, apart from each other and from anything in `avoid`
 * (escape pads, piers, trailheads).
 */
export function planPlaces(
  archipelago: Pick<Archipelago, 'islands' | 'seed'>,
  avoid: readonly PlaceAvoid[],
  kinds: readonly PlaceKind[] = Object.keys(PLACE_KINDS) as PlaceKind[],
): Place[] {
  const places: Place[] = [];
  if (kinds.length === 0) return places;
  for (const island of archipelago.islands) {
    const { terrain } = island;
    const rng = createRng(deriveSeed(archipelago.seed, 9300 + island.index));
    const trails = terrain.trails.trails.filter((t) => t.points.length > 6);
    const want = placeCount(terrain);
    let made = 0;
    for (let attempt = 0; attempt < 1200 && made < want && trails.length > 0; attempt++) {
      // Weighted kind.
      const total = kinds.reduce((s, k) => s + PLACE_KINDS[k].weight, 0);
      let r = rng.next() * total;
      const kind = kinds.find((k) => (r -= PLACE_KINDS[k].weight) < 0) ?? 'ranger_hut';
      const [hx, hz] = PLACE_KINDS[kind].half;
      const trail = rng.pick(trails);
      const i = rng.int(2, trail.points.length - 3);
      const p = trail.points[i]!;
      const a = trail.points[i - 2]!;
      const c = trail.points[i + 2]!;
      const tx = c.x - a.x;
      const tz = c.z - a.z;
      const len = Math.hypot(tx, tz) || 1;
      const side = rng.next() < 0.5 ? -1 : 1;
      const off = Math.max(hx, hz) + 4 + rng.next() * 5;
      const x = p.x + (-tz / len) * off * side;
      const z = p.z + (tx / len) * off * side;
      const natural = kind === 'rock_shelter';
      // Caves stay special: one per island.
      if (natural && places.some((o) => o.island === island.index && o.kind === kind)) continue;
      // Door toward the trail; a rock shelter opens downhill instead, its back in the slope.
      let yaw = Math.atan2(p.x - x, p.z - z);
      if (natural) {
        const e = 2;
        const gx = terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z);
        const gz = terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e);
        if (Math.hypot(gx, gz) < 1e-3) continue;
        yaw = Math.atan2(-gx, -gz);
      }
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const at = (lx: number, lz: number) => ({ x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos });
      const corners = [
        [-hx, -hz],
        [hx, -hz],
        [-hx, hz],
        [hx, hz],
        [0, 0],
        [0, hz],
        [0, -hz],
        [hx, 0],
        [-hx, 0],
      ].map(([lx, lz]) => at(lx!, lz!));
      const heights = corners.map((q) => terrain.heightAt(q.x, q.z));
      const lo = Math.min(...heights);
      const hi = Math.max(...heights);
      if (lo < SEA_LEVEL + 1.5) continue;
      if (natural) {
        // Into a real slope (the back a good deal higher than the mouth), with a floor you can stand on.
        const { halfWidth: iw, back, front } = ROCK_SHELTER.inner;
        const rise = terrain.heightAt(at(0, -hz).x, at(0, -hz).z) - terrain.heightAt(at(0, hz).x, at(0, hz).z);
        if (rise < 1.6 || rise > 6) continue;
        const floor = [at(-iw, back), at(iw, back), at(-iw, front), at(iw, front), at(0, 0)].map((q) => terrain.heightAt(q.x, q.z));
        if (Math.max(...floor) - Math.min(...floor) > (attempt < 600 ? 1.5 : 2)) continue;
      } else if (hi - lo > (attempt < 600 ? 1.6 : 2.4)) continue;
      if (corners.some((q) => terrain.trailDistanceAt(q.x, q.z) < 1.5)) continue;
      const radius = Math.hypot(hx, hz);
      if (avoid.some((o) => Math.hypot(o.x - x, o.z - z) < o.radius + radius + 6)) continue;
      if (places.some((o) => Math.hypot(o.center.x - x, o.center.z - z) < 45)) continue;

      const id = `${island.index}:${made}`;
      const center = { x, y: natural ? terrain.heightAt(x, z) : hi + 0.12, z };
      const b = createLayoutBuilder(center, yaw);
      const ground: LocalGround = (lx, lz) => {
        const w = at(lx, lz);
        return terrain.heightAt(w.x, w.z) - center.y;
      };
      const plinthDepth = natural ? 0 : center.y - lo + 0.4;
      const steps: { x: number; z: number; top: number; bottom: number }[] = [];
      if (!natural) {
        // The plinth (foundation) under the whole footprint, from below the lowest ground to the floor.
        b.box(hx * 2, plinthDepth, hz * 2, 0, -plinthDepth / 2, 0);
        // Treads go out from the door one rise lower each, following the ground
        // down the slope, until the ground is within a step of the last one.
        const doorX = PLACE_KINDS[kind].door;
        for (let k = 1; k <= MAX_STEPS; k++) {
          const prev = -(k - 1) * PLACE_STEP.rise;
          const zc = hz + (k - 0.5) * PLACE_STEP.run;
          if (ground(doorX, zc) > prev - PLACE_STEP.rise - 0.05) break;
          const top = -k * PLACE_STEP.rise;
          const bottom = Math.min(-plinthDepth, ground(doorX, zc) - 0.4);
          steps.push({ x: doorX, z: zc, top, bottom });
          b.box(PLACE_STEP.width, top - bottom, PLACE_STEP.run, doorX, (top + bottom) / 2, zc);
        }
      }
      const rocks: RockPiece[] = [];
      const loot = layoutPlace(kind, b, id, PLACE_KINDS[kind].table, natural ? ground : () => 0, rocks).map((l) => {
        const w = b.toWorld(l);
        return { id: l.id, kind: l.kind, table: l.table, x: w.x, y: w.y, z: w.z, rotY: yaw + l.rotY };
      });
      const built = b.build();
      places.push({
        id,
        kind,
        island: island.index,
        center,
        yaw,
        plinthDepth,
        boxes: built.boxes,
        cylinders: built.cylinders,
        loot,
        steps,
        rocks,
        toWorld: built.toWorld,
      });
      made++;
    }
  }
  return places;
}

export interface LootTableRule {
  readonly id: string;
  /** Chance a surface spot has anything on it. */
  readonly chance: number;
  /** Items in a crate, [min, max]. */
  readonly rolls: readonly [number, number];
  readonly entries: readonly { readonly item: string; readonly weight: number }[];
}

/**
 * What every loot spot holds this match: first the guaranteed items (what
 * this match's escapes need, so a run is always winnable) spread over
 * distinct spots, then each spot rolls its own table. Crates hold a few
 * items, surfaces one or nothing. Seeded.
 */
export function distributeLoot(
  spots: readonly LootSpot[],
  tables: readonly LootTableRule[],
  guaranteed: readonly string[],
  matchSeed: number,
  /** Items that must stay out of locked crates. */
  tools: ReadonlySet<string> = new Set([CRATE_OPENER]),
): Map<string, string[]> {
  const rng = createRng(deriveSeed(matchSeed, 9400));
  const byId = new Map(tables.map((t) => [t.id, t]));
  const out = new Map<string, string[]>(spots.map((s) => [s.id, []]));
  const order = [...spots];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  // Guaranteed: one per spot, wrapping round if there are more items than spots.
  // Tools (and whatever opens locked crates) never go in a locked crate: you'd
  // need them to get them out.
  const open = order.filter((s) => s.kind !== 'locked_crate');
  let k = 0;
  let o = 0;
  for (const item of guaranteed) {
    if (tools.has(item) && open.length > 0) out.get(open[o++ % open.length]!.id)?.push(item);
    else if (order.length > 0) out.get(order[k++ % order.length]!.id)?.push(item);
  }

  const roll = (table: LootTableRule) => {
    const total = table.entries.reduce((s, e) => s + e.weight, 0);
    let r = rng.next() * total;
    for (const e of table.entries) if ((r -= e.weight) < 0) return e.item;
    return table.entries[table.entries.length - 1]!.item;
  };
  for (const spot of spots) {
    const table = byId.get(spot.table);
    if (!table || table.entries.length === 0) continue;
    const list = out.get(spot.id)!;
    if (spot.kind === 'surface') {
      if (list.length === 0 && rng.next() < table.chance) list.push(roll(table));
    } else {
      const n = rng.int(table.rolls[0], table.rolls[1]);
      while (list.length < n) list.push(roll(table));
    }
  }
  return out;
}

/** What a set of repairs takes: every part (with counts), each tool at least twice (and the crate opener), plus a spare of each part. */
export function guaranteedLoot(needs: readonly { readonly parts: readonly { readonly item: string; readonly count: number }[]; readonly tool?: string | undefined }[]): string[] {
  const parts = new Map<string, number>();
  const tools = new Set<string>();
  for (const n of needs) {
    for (const p of n.parts) parts.set(p.item, (parts.get(p.item) ?? 0) + p.count);
    if (n.tool) tools.add(n.tool);
  }
  // Locked crates need an opener lying about somewhere.
  tools.add(CRATE_OPENER);
  const out: string[] = [];
  for (const [item, count] of [...parts].sort(([a], [b]) => a.localeCompare(b))) for (let i = 0; i < count + 1; i++) out.push(item);
  for (const tool of [...tools].sort()) out.push(tool, tool);
  return out;
}
