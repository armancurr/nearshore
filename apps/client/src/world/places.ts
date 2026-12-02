import * as THREE from 'three';
import { BUNKER, CRATE, OUTPOST, PLACE_KINDS, PLACE_STEP, RANGER_HUT, ROCK_SHELTER, type Place } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from './props.ts';
import { applyRecolor } from './recolor.ts';
import { createSiteKit, type SiteKit } from './site-kit.ts';
import type { NatureModels } from './vegetation.ts';

/**
 * Places worth exploring (§Phase 8), drawn around their sim layouts: the
 * ranger hut (a timber cabin with a porch and a gable roof), the outpost
 * (two shipping containers, one open, an awning and a mast) and the bunker
 * (a concrete pillbox behind sandbags) and the rock shelter (scanned rock
 * faces under a slab, round the ashes of a fire). Crates are scans from
 * props.glb, fitted to their colliders.
 */

/** A gable roof over a W × D box at height `y`, ridge along z. */
function gable(kit: SiteKit, W: number, D: number, y: number, rise: number, oz: number, overhang = 0.35) {
  const half = W / 2 + overhang;
  const slope = Math.hypot(half, rise);
  const angle = Math.atan2(rise, half);
  for (const side of [-1, 1]) {
    kit.add(new THREE.BoxGeometry(slope, 0.12, D + overhang * 2), 'hutRoof', side * half / 2, y + rise / 2, oz, 0, 0, -side * angle);
  }
  // Gable ends.
  const shape = new THREE.Shape([new THREE.Vector2(-W / 2, 0), new THREE.Vector2(W / 2, 0), new THREE.Vector2(0, rise - 0.08)]);
  for (const end of [-1, 1]) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false });
    g.translate(0, 0, -0.05);
    kit.add(g, 'wood', 0, y, oz + end * (D / 2 - 0.05));
  }
}

function rangerHut(kit: SiteKit) {
  const R = RANGER_HUT;
  const oz = R.z;
  const { box, cylinder, strut } = kit;
  // Walls in horizontal boards (a darker sill and corner posts), the door frame, windows.
  const W = R.width;
  const D = R.depth;
  const H = R.height;
  const t = R.wall;
  for (let y = 0; y < H - 1e-3; y += 0.25) {
    const h = Math.min(0.24, H - y);
    box(W, h, t, 0, y + h / 2, oz - D / 2 + t / 2, 'wood');
    box(t, h, D, -W / 2 + t / 2, y + h / 2, oz, 'wood');
    box(t, h, D, W / 2 - t / 2, y + h / 2, oz, 'wood');
    const left = R.door.x - R.door.width / 2 + W / 2;
    const right = W / 2 - (R.door.x + R.door.width / 2);
    if (y + h <= R.door.height + 1e-3) {
      box(left, h, t, -W / 2 + left / 2, y + h / 2, oz + D / 2 - t / 2, 'wood');
      box(right, h, t, W / 2 - right / 2, y + h / 2, oz + D / 2 - t / 2, 'wood');
    } else {
      box(W, h, t, 0, y + h / 2, oz + D / 2 - t / 2, 'wood');
    }
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) box(0.2, H, 0.2, sx * (W / 2 - 0.05), H / 2, oz + sz * (D / 2 - 0.05), 'hutRoof');
  for (const sx of [-1, 1]) box(0.08, R.door.height, t + 0.08, R.door.x + sx * (R.door.width / 2 + 0.04), R.door.height / 2, oz + D / 2 - t / 2, 'hutRoof');
  box(R.door.width + 0.16, 0.1, t + 0.08, R.door.x, R.door.height + 0.05, oz + D / 2 - t / 2, 'hutRoof');
  // Windows: dark panes with a frame, one each side and one front right.
  for (const sx of [-1, 1]) box(t + 0.04, 0.8, 1.0, sx * (W / 2 - t / 2), 1.45, oz - 0.3, 'pit');
  box(1.0, 0.8, t + 0.04, 1.4, 1.45, oz + D / 2 - t / 2, 'pit');
  // Floor boards, the porch and its posts and rail.
  box(W - 0.1, 0.06, D - 0.1, 0, 0.03, oz, 'wood');
  const porchZ0 = oz + D / 2;
  const porchZ1 = PLACE_KINDS.ranger_hut.half[1];
  box(W + 0.4, 0.1, porchZ1 - porchZ0, 0, 0.05, (porchZ0 + porchZ1) / 2, 'wood');
  for (const sx of [-1, 1]) box(0.14, H - 0.1, 0.14, sx * (W / 2), (H - 0.1) / 2, porchZ1 - 0.1, 'wood');
  box(W + 0.5, 0.14, 0.14, 0, H - 0.1, porchZ1 - 0.1, 'wood');
  strut({ x: W / 2, y: 0.9, z: porchZ1 - 0.1 }, { x: R.door.x + R.door.width / 2 + 0.6, y: 0.9, z: porchZ1 - 0.1 }, 0.04, 'wood');
  gable(kit, W, D + (porchZ1 - porchZ0), H, 1.3, (oz - D / 2 + porchZ1) / 2);
  // Stone chimney at the back.
  box(0.7, H + 1.9, 0.7, -W / 2 + 0.7, (H + 1.9) / 2, oz - D / 2 - 0.2, 'concrete');
  // Furniture.
  const { table: T, shelf: S, bunk: K } = R;
  box(T.w, 0.06, T.d, T.x, T.h - 0.03, oz + T.z, 'wood');
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) box(0.06, T.h - 0.06, 0.06, T.x + dx * (T.w / 2 - 0.08), (T.h - 0.06) / 2, oz + T.z + dz * (T.d / 2 - 0.08), 'wood');
  box(S.w, S.h, 0.04, S.x, S.h / 2, oz + S.z - S.d / 2 + 0.02, 'wood');
  for (const y of [0.05, 0.6, S.h - 0.03]) box(S.w, 0.04, S.d, S.x, y, oz + S.z, 'wood');
  for (const sx of [-1, 1]) box(0.04, S.h, S.d, S.x + sx * (S.w / 2 - 0.02), S.h / 2, oz + S.z, 'wood');
  box(K.w, 0.2, K.d, K.x, K.h - 0.1, oz + K.z, 'canvas');
  box(K.w, K.h - 0.2, K.d, K.x, (K.h - 0.2) / 2, oz + K.z, 'wood');
  cylinder(0.09, 0.25, T.x - 0.4, T.h, oz + T.z + 0.2, 'steel', 10);
}

function outpost(kit: SiteKit) {
  const C = OUTPOST.container;
  const { box, strut, add } = kit;
  const hl = C.length / 2;
  const hw = C.width / 2;
  const container = (x: number, paint: 'hullAccent' | 'hullPaint', open: boolean) => {
    // Corrugated walls: panels with ribs, corner posts, roof; the open one has its back wall and swung doors.
    for (const side of [-1, 1]) {
      box(C.wall, C.height - 0.2, C.length - 0.2, x + side * (hw - C.wall / 2), C.height / 2, 0, paint);
      for (let z = -hl + 0.25; z < hl - 0.2; z += 0.3) box(0.05, C.height - 0.3, 0.12, x + side * (hw + 0.01), C.height / 2, z, paint);
    }
    box(C.width, 0.12, C.length, x, C.height - 0.06, 0, paint);
    box(C.width, C.height - 0.2, C.wall, x, C.height / 2, -hl + C.wall / 2, paint);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      box(0.16, C.height, 0.16, x + sx * (hw - 0.08), C.height / 2, sz * (hl - 0.08), 'steel');
    }
    box(C.width, 0.18, 0.16, x, 0.09, hl - 0.08, 'steel');
    box(C.width, 0.18, 0.16, x, C.height - 0.09, hl - 0.08, 'steel');
    if (!open) {
      box(C.width - 0.2, C.height - 0.3, 0.06, x, C.height / 2, hl - 0.05, paint);
      for (const sx of [-0.5, -0.15, 0.15, 0.5]) strut({ x: x + sx, y: 0.2, z: hl + 0.02 }, { x: x + sx, y: C.height - 0.2, z: hl + 0.02 }, 0.025, 'steel', 6);
      return;
    }
    // Doors swung wide open.
    for (const side of [-1, 1]) {
      const hinge = { x: x + side * (hw - 0.05), z: hl };
      const leaf = new THREE.BoxGeometry(hw - 0.05, C.height - 0.3, 0.06);
      leaf.translate(-side * (hw - 0.05) / 2, 0, 0);
      add(leaf, paint, hinge.x, C.height / 2, hinge.z + 0.03, 0, side * 1.75);
    }
    box(C.width - 0.2, 0.04, C.length - 0.2, x, 0.02, 0, 'wood');
    const S = OUTPOST.shelf;
    const sx = x + hw - C.wall - S.w / 2;
    for (const y of [0.1, 0.65, S.h - 0.03]) box(S.w, 0.04, S.d, sx, y, -0.9, 'steel');
    for (const dz of [-1, 1]) for (const dx of [-1, 1]) box(0.04, S.h, 0.04, sx + dx * (S.w / 2 - 0.02), S.h / 2, -0.9 + dz * (S.d / 2 - 0.02), 'steel');
  };
  container(OUTPOST.open, 'hullAccent', true);
  container(OUTPOST.closed, 'hullPaint', false);
  // Pad, an awning between the containers, the radio mast with a dish and a solar panel.
  const [px, pz] = PLACE_KINDS.outpost.half;
  box(px * 2, 0.08, pz * 2, 0, 0.04, 0, 'concrete');
  const gap = OUTPOST.closed - OUTPOST.open - C.width;
  add(new THREE.BoxGeometry(gap + 0.4, 0.04, C.length - 1), 'canvas', 0, C.height - 0.25, -0.3, 0.06);
  for (const sz of [-1, 1]) strut({ x: 0, y: 0, z: -0.3 + sz * (C.length / 2 - 0.6) }, { x: 0, y: C.height - 0.2, z: -0.3 + sz * (C.length / 2 - 0.6) }, 0.05, 'steel', 6);
  const M = OUTPOST.mast;
  strut({ x: M.x, y: 0, z: M.z }, { x: M.x, y: 7, z: M.z }, 0.08, 'steel', 8);
  strut({ x: M.x - 0.9, y: 6.2, z: M.z }, { x: M.x + 0.9, y: 6.2, z: M.z }, 0.03, 'steel', 4);
  add(new THREE.CylinderGeometry(0.55, 0.12, 0.25, 18, 1, true), 'hull', M.x + 0.3, 5.2, M.z + 0.3, Math.PI / 2, 0.6);
  add(new THREE.BoxGeometry(1.6, 0.05, 1.0), 'pit', OUTPOST.closed, C.height + 0.45, 0.5, -0.45);
  box(0.06, 0.4, 0.06, OUTPOST.closed, C.height + 0.2, 0.2, 'steel');
}

function bunker(kit: SiteKit) {
  const B = BUNKER;
  const { box, cylinder } = kit;
  const W = B.width;
  const D = B.depth;
  const H = B.height;
  const t = B.wall;
  box(W, H, t, 0, H / 2, -D / 2 + t / 2, 'concrete');
  for (const sx of [-1, 1]) box(t, H, D, sx * (W / 2 - t / 2), H / 2, 0, 'concrete');
  const side = (W - B.door) / 2;
  for (const sx of [-1, 1]) box(side, H, t, sx * (W / 2 - side / 2), H / 2, D / 2 - t / 2, 'concrete');
  box(B.door, H - 1.95, t, 0, 1.95 + (H - 1.95) / 2, D / 2 - t / 2, 'concrete');
  box(W + 0.5, 0.35, D + 0.5, 0, H + 0.175, 0, 'concrete');
  // Firing slits (dark) on three sides.
  box(1.6, 0.18, t + 0.04, 0, 1.45, -D / 2 + t / 2, 'pit');
  for (const sx of [-1, 1]) box(t + 0.04, 0.18, 1.4, sx * (W / 2 - t / 2), 1.45, -0.4, 'pit');
  // Steel door frame, the door ajar.
  for (const sx of [-1, 1]) box(0.08, 1.95, t + 0.06, sx * (B.door / 2 + 0.04), 0.975, D / 2 - t / 2, 'steel');
  kit.add(new THREE.BoxGeometry(B.door - 0.05, 1.9, 0.06), 'rust', -B.door / 2 + 0.05, 0.95, D / 2 + 0.35, 0, -1.1);
  // Sandbags along the front, either side of the door.
  for (const sx of [-1, 1]) {
    for (let row = 0; row < 3; row++) {
      for (let k = 0; k < 4; k++) {
        const x = sx * (B.door / 2 + 0.55 + k * 0.62 + (row % 2) * 0.3);
        if (Math.abs(x) > W / 2 + 0.2) continue;
        kit.add(new THREE.CapsuleGeometry(0.17, 0.32, 3, 8), 'wicker', x, 0.15 + row * 0.24, D / 2 + 0.45, 0, 0, Math.PI / 2);
      }
    }
  }
  // Workbench and shelf.
  const { bench: T, shelf: S } = B;
  box(T.w, 0.08, T.d, T.x, T.h - 0.04, T.z, 'wood');
  box(T.w - 0.1, T.h - 0.08, T.d - 0.1, T.x, (T.h - 0.08) / 2, T.z, 'steel');
  box(T.w, 0.5, 0.04, T.x, T.h + 0.3, T.z - T.d / 2 + 0.02, 'hutWall');
  for (const y of [0.1, 0.6, S.h - 0.03]) box(S.w, 0.04, S.d, S.x, y, S.z, 'steel');
  for (const dz of [-1, 1]) box(S.w, S.h, 0.04, S.x, S.h / 2, S.z + dz * (S.d / 2 - 0.02), 'steel');
  // A lamp on the ceiling, a vent pipe out of the roof.
  cylinder(0.12, 0.1, 0, H - 0.1, -0.3, 'steel', 10);
  cylinder(0.12, 0.9, -W / 2 + 0.8, H + 0.35, -D / 2 + 0.8, 'rust', 10);
}

/** Every place, drawn. */
/** A rock shelter: its rock scans where the sim put them, and a dead campfire. */
function rockShelter(
  place: Place,
  rocks: NatureModels,
  material: (source: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  palette: Palette,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `place:${place.id}:rocks`;
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const put = (model: string, x: number, y: number, z: number, rotY: number, tilt: number, sx: number, sy: number, sz: number) => {
    const parts = rocks.get(model);
    if (!parts) throw new Error(`rock shelter: "${model}" is not in rocks.glb`);
    const w = place.toWorld({ x, y, z });
    for (const part of parts) {
      const mesh = new THREE.Mesh(part.geometry, material(part.material));
      mesh.position.set(w.x, w.y, w.z);
      mesh.quaternion.setFromEuler(euler.set(tilt, place.yaw + rotY, 0));
      mesh.scale.set(sx, sy, sz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  };
  for (const r of place.rocks) put(r.model, r.x, r.y, r.z, r.rotY, r.tilt, ...r.scale);

  // The fire: charred logs inside the ring of stones (the stones are pieces too).
  const { fire } = ROCK_SHELTER;
  const ring = place.rocks.filter((r) => r.model.endsWith('_pebble'));
  const ground = ring.reduce((sum, r) => sum + r.y, 0) / Math.max(1, ring.length) + 0.05;
  const base = place.toWorld({ x: fire.x, y: ground, z: fire.z });
  const charred = new THREE.MeshStandardMaterial({ color: palette.station.pit, roughness: 0.95 });
  const logGeometry = new THREE.CylinderGeometry(0.06, 0.07, 0.7, 7);
  for (let k = 0; k < 3; k++) {
    const log = new THREE.Mesh(logGeometry, charred);
    log.position.set(base.x, base.y + 0.08 + k * 0.03, base.z);
    log.rotation.set(0.12 * (k - 1), place.yaw + (k / 3) * Math.PI + 0.4, Math.PI / 2, 'YXZ');
    log.castShadow = true;
    group.add(log);
  }
  return group;
}

/** The interior fill light: how bright, how far it reaches, and how fast it fades in and out. */
const FILL = { intensity: 6, distance: 9, fade: 4 } as const;

/**
 * Huts, outposts and bunkers (Phase 8). Returns their group, and `update`,
 * which keeps one soft fill light inside whichever building the player is in
 * (sunlight and sky light don't get past the walls).
 */
export function createPlaces(places: readonly Place[], palette: Palette, props: ItemModels, rocks: NatureModels) {
  const root = new THREE.Group();
  root.name = 'places';
  const crateSize = new Map<string, THREE.Vector3>();
  // Rock scans keep their texture, gradient-mapped onto the palette like the boulders.
  const rockMaterials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const rockMaterial = (source: THREE.MeshStandardMaterial) => {
    let m = rockMaterials.get(source);
    if (!m) {
      m = source.clone();
      m.vertexColors = false;
      m.color.set(1, 1, 1);
      applyRecolor(m, palette.vegetation.rock);
      rockMaterials.set(source, m);
    }
    return m;
  };
  for (const place of places) {
    const kit = createSiteKit({ ...place, spots: [] }, palette, props, `place:${place.id}`);
    const [hx, hz] = PLACE_KINDS[place.kind].half;
    // The plinth, down into the slope.
    if (place.plinthDepth > 0) kit.box(hx * 2, place.plinthDepth, hz * 2, 0, -place.plinthDepth / 2, 0, 'concrete');
    for (const step of place.steps) {
      const h = step.top - step.bottom;
      kit.box(PLACE_STEP.width, h, PLACE_STEP.run, step.x, step.top - h / 2, step.z, 'concrete');
    }
    if (place.kind === 'ranger_hut') rangerHut(kit);
    else if (place.kind === 'outpost') outpost(kit);
    else if (place.kind === 'bunker') bunker(kit);
    else root.add(rockShelter(place, rocks, rockMaterial, palette));
    const group = kit.finishStatic();
    // Crates: the scan for its kind, scaled to the collider.
    for (const spot of place.loot) {
      if (spot.kind === 'surface') continue;
      const model = spot.kind === 'locked_crate' ? 'old_military_crate' : 'wooden_crate_02';
      const crate = props.createDecor(model, palette.station.decor[model]!);
      let size = crateSize.get(model);
      if (!size) {
        size = new THREE.Box3().setFromObject(crate).getSize(new THREE.Vector3());
        crateSize.set(model, size);
      }
      crate.scale.set(CRATE.w / Math.max(size.x, 1e-3), CRATE.h / Math.max(size.y, 1e-3), CRATE.d / Math.max(size.z, 1e-3));
      crate.position.set(spot.x, spot.y - CRATE.h, spot.z);
      crate.rotation.y = spot.rotY;
      root.add(crate);
    }
    root.add(group);
  }

  // One light for all interiors: it follows the player indoors.
  const fill = new THREE.PointLight(palette.station.lamp, 0, FILL.distance, 1.6);
  fill.castShadow = false;
  root.add(fill);
  let level = 0;
  const local = { x: 0, z: 0 };
  const inside = (p: Place, x: number, z: number) => {
    const dx = x - p.center.x;
    const dz = z - p.center.z;
    // Into the place's frame (+z toward the door).
    local.x = dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw);
    local.z = dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw);
    const [hx, hz] = PLACE_KINDS[p.kind].half;
    return Math.abs(local.x) < hx && Math.abs(local.z) < hz;
  };
  let current: Place | undefined;
  return {
    group: root,
    update(position: THREE.Vector3, dt: number) {
      const here = places.find((p) => Math.abs(position.y - p.center.y - 1) < 2.5 && inside(p, position.x, position.z));
      if (here) current = here;
      level = THREE.MathUtils.clamp(level + (here ? dt : -dt) * FILL.fade, 0, 1);
      fill.intensity = FILL.intensity * level;
      if (current) fill.position.set(current.center.x, current.center.y + 2.1, current.center.z);
    },
  };
}
