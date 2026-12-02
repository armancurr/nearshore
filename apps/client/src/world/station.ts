import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SiteSlot, Terrain, Vec3 } from '@nearshore/sim';
import type { StaticBox, StaticCylinder } from '../physics/physics.ts';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from './props.ts';

/**
 * Summit Space Station (§4 #1), grey-box blockout: a launch platform with a
 * one-seat ascent rocket, a lattice service tower and a control hut holding
 * the console players inspect. Built in a local frame (+z faces where the main
 * trail arrives), merged into one mesh per material, with matching colliders.
 * The rocket is its own group so it can lift off. Repair spots (named by the
 * escape's faults in content) each get a status lamp.
 */

interface Part {
  geometry: THREE.BufferGeometry;
  material: keyof Palette['station'];
}

/** Local layout, meters. Platform at the far side of the pad, hut near the trail. */
const LAYOUT = {
  platform: { x: 0, z: -4.5, radius: 6.5, height: 0.3 },
  rocket: { radius: 1.3, bodyHeight: 12, noseHeight: 4.5, lift: 1.8 },
  tower: { x: 4.4, z: -4.5, width: 2.6, height: 19, section: 3.2 },
  hut: { x: -7.5, z: 5, width: 6, depth: 4.5, height: 3, wall: 0.2, door: 1.3, doorHeight: 2.2 },
} as const;

/** A repair spot's lamp: dark, a broken fault here, or everything here fixed / ready. */
export type SpotStatus = 'off' | 'broken' | 'fixed';

export interface StationSite {
  group: THREE.Group;
  /** The rocket (child of `group`, local origin at the pad): raise it to lift off. */
  rocket: THREE.Group;
  /** Bottom of the engine bell in `rocket` space, where the exhaust comes out. */
  nozzle: THREE.Vector3;
  /** Repair and boarding spots, by id, in world space (aim at these). */
  spots: ReadonlyMap<string, Vec3>;
  setSpotStatus(spot: string, status: SpotStatus): void;
  /** Pulses broken lamps. */
  update(time: number): void;
  solids: StaticCylinder[];
  boxes: StaticBox[];
  /** Where players inspect the station: the console's screen, in world space. */
  console: Vec3;
  /** Pad center, in world space. */
  center: Vec3;
  /** Shows whether faults remain on the console screen. */
  setAllFixed(fixed: boolean): void;
}

/** Yaw that turns local +z toward where the main trail reaches the pad. */
function arrivalYaw(terrain: Terrain, site: SiteSlot): number {
  const main = terrain.trails.trails.find((t) => t.kind === 'main') ?? terrain.trails.trails[0];
  let best: { x: number; z: number } | null = null;
  let bestErr = Infinity;
  for (const p of main?.points ?? []) {
    const err = Math.abs(Math.hypot(p.x - site.x, p.z - site.z) - site.radius * 1.4);
    if (err < bestErr) {
      bestErr = err;
      best = p;
    }
  }
  if (!best) return 0;
  return Math.atan2(best.x - site.x, best.z - site.z);
}

export function buildSummitStation(terrain: Terrain, palette: Palette, props: ItemModels): StationSite {
  const site = terrain.sites.summit;
  const yaw = arrivalYaw(terrain, site);
  const group = new THREE.Group();
  group.name = 'summit-space-station';
  group.position.set(site.x, site.y, site.z);
  group.rotation.y = yaw;

  const parts: Part[] = [];
  const rocketParts: Part[] = [];
  /** Where `add` puts geometry: the static site, or the rocket while building it. */
  let into = parts;
  /** Repair spots in local space; `rocket` ones move with the rocket. */
  const spotDefs: { id: string; at: THREE.Vector3; lamp: THREE.Vector3; rocket: boolean }[] = [];
  const solids: StaticCylinder[] = [];
  const boxes: StaticBox[] = [];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  /** Local (x, z) → world. Matches group.rotation.y = yaw. */
  const world = (x: number, z: number) => ({ x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos });

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const add = (
    geometry: THREE.BufferGeometry,
    material: Part['material'],
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    into.push({ geometry: geometry.clone().applyMatrix4(m), material });
  };
  /** A box collider in local space. */
  const collide = (w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) => {
    const c = world(x, z);
    boxes.push({ x: c.x, y: site.y + y, z: c.z, hx: w / 2, hy: h / 2, hz: d / 2, rotY: yaw + ry });
  };
  /** A solid box in local space: drawn and collided. */
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, material: Part['material'], ry = 0) => {
    add(new THREE.BoxGeometry(w, h, d), material, x, y, z, 0, ry);
    collide(w, h, d, x, y, z, ry);
  };
  const cylinder = (x: number, z: number, radius: number, height: number) => {
    const c = world(x, z);
    solids.push({ x: c.x, y: site.y, z: c.z, radius, height });
  };

  // Launch platform: a low concrete disc with a flame trench slot.
  const P = LAYOUT.platform;
  add(new THREE.CylinderGeometry(P.radius, P.radius + 0.15, P.height, 48), 'concrete', P.x, P.height / 2, P.z);
  cylinder(P.x, P.z, P.radius, P.height);
  const deck = P.height;

  // Rocket: hold-down posts, engine bell, body, accent bands, fins, nose.
  const R = LAYOUT.rocket;
  const base = deck + R.lift;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(new THREE.BoxGeometry(0.35, R.lift + 0.3, 0.35), 'steel', P.x + Math.cos(a) * 1.25, deck + (R.lift + 0.3) / 2, P.z + Math.sin(a) * 1.25);
  }
  into = rocketParts;
  add(new THREE.CylinderGeometry(0.45, 1.05, 1.5, 24, 1, true), 'engine', P.x, base - 0.7, P.z);
  add(new THREE.CylinderGeometry(R.radius, R.radius, R.bodyHeight, 32), 'hull', P.x, base + R.bodyHeight / 2, P.z);
  for (const h of [0.6, R.bodyHeight * 0.55, R.bodyHeight - 0.4]) {
    add(new THREE.CylinderGeometry(R.radius + 0.03, R.radius + 0.03, 0.5, 32), 'hullAccent', P.x, base + h, P.z);
  }
  // Fins over the hold-down posts, leaving the +z, -x and -z sides clear for the access panels.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(
      new THREE.BoxGeometry(0.12, 2.6, 1.5),
      'hullAccent',
      P.x + Math.cos(a) * (R.radius + 0.6),
      base + 1.3,
      P.z + Math.sin(a) * (R.radius + 0.6),
      0,
      Math.PI / 2 - a, // the fin's long side (+z) points radially out
      0,
    );
  }
  add(new THREE.ConeGeometry(R.radius, R.noseHeight, 32), 'hull', P.x, base + R.bodyHeight + R.noseHeight / 2, P.z);
  // Crew hatch, facing the tower.
  add(new THREE.BoxGeometry(0.1, 1.1, 0.8), 'steel', P.x + R.radius + 0.02, base + R.bodyHeight - 2.6, P.z);
  // Access points low on the body: fuel port (+z, toward the trail), pressure valve (-x), engine bay (-z).
  add(new THREE.BoxGeometry(0.4, 0.4, 0.12), 'hullAccent', P.x, base + 1.0, P.z + R.radius);
  spotDefs.push({ id: 'fuel_port', at: v(P.x, base + 1.0, P.z + R.radius + 0.08), lamp: v(P.x + 0.32, base + 1.3, P.z + R.radius + 0.03), rocket: true });
  add(new THREE.CylinderGeometry(0.12, 0.12, 0.25, 12), 'steel', P.x - R.radius - 0.05, base + 0.7, P.z, 0, 0, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16), 'hullAccent', P.x - R.radius - 0.18, base + 0.7, P.z, 0, 0, Math.PI / 2);
  spotDefs.push({ id: 'pressure_valve', at: v(P.x - R.radius - 0.2, base + 0.7, P.z), lamp: v(P.x - R.radius - 0.03, base + 1.05, P.z + 0.3), rocket: true });
  add(new THREE.BoxGeometry(0.9, 0.7, 0.1), 'steel', P.x, base + 0.55, P.z - R.radius);
  spotDefs.push({ id: 'engine_bay', at: v(P.x, base + 0.55, P.z - R.radius - 0.06), lamp: v(P.x + 0.55, base + 0.85, P.z - R.radius - 0.03), rocket: true });
  into = parts;
  cylinder(P.x, P.z, R.radius + 0.4, base + R.bodyHeight + R.noseHeight);

  // Service tower: four legs, X-braced sections, a platform each section, the umbilical arm.
  const T = LAYOUT.tower;
  const half = T.width / 2;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    add(new THREE.BoxGeometry(0.22, T.height, 0.22), 'steel', T.x + sx * half, deck + T.height / 2, T.z + sz * half);
  }
  const sections = Math.floor(T.height / T.section);
  const diag = Math.hypot(T.width, T.section);
  const angle = Math.atan2(T.section, T.width);
  for (let s = 0; s < sections; s++) {
    const y = deck + s * T.section + T.section / 2;
    for (const face of [0, 1, 2, 3]) {
      const ry = (face * Math.PI) / 2;
      const fx = T.x + Math.sin(ry) * half;
      const fz = T.z + Math.cos(ry) * half;
      for (const dir of [1, -1]) {
        // Lies in the face plane: Ry(ry) turns +x onto the face's tangent.
        add(new THREE.BoxGeometry(diag, 0.08, 0.08), 'steel', fx, y, fz, 0, ry, dir * angle);
      }
    }
    if (s > 0) add(new THREE.BoxGeometry(T.width + 0.3, 0.1, T.width + 0.3), 'steel', T.x, deck + s * T.section, T.z);
  }
  const armY = base + R.bodyHeight - 2.6;
  const armLength = T.x - half - (P.x + R.radius);
  add(new THREE.BoxGeometry(armLength, 0.5, 0.9), 'steel', P.x + R.radius + armLength / 2, armY, P.z);
  collide(T.width + 0.3, T.height, T.width + 0.3, T.x, deck + T.height / 2, T.z);
  // Lift gate at the tower foot, facing the trail: the way up to the crew hatch.
  const gateZ = T.z + half + 0.12;
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.12, 2.4, 0.12), 'hullAccent', T.x + sx * 0.7, deck + 1.2, gateZ);
  add(new THREE.BoxGeometry(1.52, 0.12, 0.12), 'hullAccent', T.x, deck + 2.4, gateZ);
  for (let i = 0; i < 7; i++) add(new THREE.BoxGeometry(0.04, 2.2, 0.04), 'steel', T.x - 0.6 + i * 0.2, deck + 1.15, gateZ);
  add(new THREE.BoxGeometry(1.3, 0.05, 0.05), 'steel', T.x, deck + 1.15, gateZ);
  spotDefs.push({ id: 'lift_gate', at: v(T.x, deck + 1.1, gateZ + 0.05), lamp: v(T.x + 0.7, deck + 2.6, gateZ + 0.05), rocket: false });
  // Cable tray on the tower's outer face.
  box(0.25, 0.9, 1.4, T.x + half + 0.25, deck + 1.15, T.z, 'console');
  spotDefs.push({ id: 'cable_tray', at: v(T.x + half + 0.4, deck + 1.15, T.z), lamp: v(T.x + half + 0.4, deck + 1.75, T.z + 0.55), rocket: false });
  // Umbilical winch at the back of the tower.
  box(1.1, 0.7, 0.55, T.x, deck + 0.35, T.z - half - 0.35, 'steel');
  add(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 16), 'hullAccent', T.x, deck + 0.95, T.z - half - 0.35, 0, 0, Math.PI / 2);
  spotDefs.push({ id: 'umbilical_winch', at: v(T.x, deck + 0.95, T.z - half - 0.65), lamp: v(T.x + 0.65, deck + 1.2, T.z - half - 0.62), rocket: false });

  // Control hut: four walls with a doorway facing the trail, a roof, the console inside.
  const H = LAYOUT.hut;
  const wy = H.height / 2;
  box(H.width, H.height, H.wall, H.x, wy, H.z - H.depth / 2, 'hutWall');
  box(H.wall, H.height, H.depth, H.x - H.width / 2, wy, H.z, 'hutWall');
  box(H.wall, H.height, H.depth, H.x + H.width / 2, wy, H.z, 'hutWall');
  const side = (H.width - H.door) / 2;
  box(side, H.height, H.wall, H.x - H.width / 2 + side / 2, wy, H.z + H.depth / 2, 'hutWall');
  box(side, H.height, H.wall, H.x + H.width / 2 - side / 2, wy, H.z + H.depth / 2, 'hutWall');
  add(new THREE.BoxGeometry(H.door, H.height - H.doorHeight, H.wall), 'hutWall', H.x, H.doorHeight + (H.height - H.doorHeight) / 2, H.z + H.depth / 2);
  add(new THREE.BoxGeometry(H.width + 0.5, 0.18, H.depth + 0.5), 'hutRoof', H.x, H.height + 0.09, H.z);
  // Floor slab so the hut doesn't sit on bare dirt.
  add(new THREE.BoxGeometry(H.width, 0.08, H.depth), 'concrete', H.x, 0.04, H.z);

  const consoleZ = H.z - H.depth / 2 + 0.55;
  box(2.2, 0.9, 0.7, H.x, 0.45, consoleZ, 'console');
  // Sloped desk top and the screen above it.
  add(new THREE.BoxGeometry(2.2, 0.08, 0.6), 'console', H.x, 0.95, consoleZ + 0.05, -0.35);
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 0.55),
    new THREE.MeshStandardMaterial({ color: palette.station.screen, emissive: palette.station.screen, emissiveIntensity: 1.4 }),
  );
  screen.position.set(H.x, 1.45, consoleZ - 0.22);
  group.add(screen);
  add(new THREE.BoxGeometry(1.5, 0.65, 0.12), 'console', H.x, 1.45, consoleZ - 0.3);
  // Ceiling lamp: the hut is otherwise lit only by the doorway.
  const lamp = new THREE.PointLight(palette.station.lamp, 9, 7, 2);
  lamp.position.set(H.x, H.height - 0.35, H.z);
  group.add(lamp);
  add(new THREE.CylinderGeometry(0.18, 0.25, 0.12, 16), 'steel', H.x, H.height - 0.06, H.z);

  // Power rack against the left wall.
  const rackX = H.x - H.width / 2 + 0.45;
  box(0.6, 1.9, 1.2, rackX, 0.95, H.z - 0.3, 'steel');
  spotDefs.push({ id: 'power_rack', at: v(rackX + 0.31, 1.2, H.z - 0.3), lamp: v(rackX + 0.31, 1.75, H.z - 0.75), rocket: false });
  spotDefs.push({ id: 'console', at: v(H.x, 1.0, consoleZ), lamp: v(H.x + 0.95, 1.85, consoleZ - 0.3), rocket: false });

  // Merge into one mesh per material.
  const materials = new Map<Part['material'], THREE.MeshStandardMaterial>();
  const s = palette.station;
  const materialFor = (key: Part['material']) => {
    let mat = materials.get(key);
    if (!mat) {
      const metal = key === 'steel' || key === 'engine';
      mat = new THREE.MeshStandardMaterial({
        color: s[key] as string,
        roughness: key === 'concrete' || key === 'hutWall' ? 0.92 : metal ? 0.45 : 0.55,
        metalness: metal ? 0.6 : 0.05,
        side: key === 'engine' ? THREE.DoubleSide : THREE.FrontSide,
      });
      materials.set(key, mat);
    }
    return mat;
  };
  const mergeInto = (target: THREE.Group, list: readonly Part[]) => {
    const byMaterial = new Map<Part['material'], THREE.BufferGeometry[]>();
    for (const part of list) {
      const geometries = byMaterial.get(part.material) ?? [];
      geometries.push(part.geometry);
      byMaterial.set(part.material, geometries);
    }
    for (const [key, geometries] of byMaterial) {
      const merged = mergeGeometries(geometries, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materialFor(key));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `${target.name}:${key}`;
      target.add(mesh);
    }
  };
  mergeInto(group, parts);
  const rocket = new THREE.Group();
  rocket.name = 'station-rocket';
  mergeInto(rocket, rocketParts);
  group.add(rocket);

  // Status lamps: one per repair spot.
  const lampGeometry = new THREE.SphereGeometry(0.07, 12, 8);
  const lampColors = { broken: new THREE.Color(s.faultLamp), fixed: new THREE.Color(s.screenFixed) };
  const lamps = new Map<string, { material: THREE.MeshStandardMaterial; status: SpotStatus }>();
  for (const spot of spotDefs) {
    const material = new THREE.MeshStandardMaterial({ color: s.steel, roughness: 0.4 });
    const lamp = new THREE.Mesh(lampGeometry, material);
    lamp.position.copy(spot.lamp);
    (spot.rocket ? rocket : group).add(lamp);
    lamps.set(spot.id, { material, status: 'off' });
  }

  // Dressing: barrels by the tower, a generator by the hut, crates by the platform.
  const decor = (model: string, x: number, z: number, ry: number) => {
    const ramp = palette.station.decor[model];
    if (!ramp) throw new Error(`no palette ramp for decor "${model}"`);
    const object = props.createDecor(model, ramp);
    object.position.set(x, 0, z);
    object.rotation.y = ry;
    group.add(object);
  };
  decor('Barrel_01', T.x + 2.2, T.z + 0.6, 0.3);
  decor('Barrel_01', T.x + 2.4, T.z + 1.3, 1.2);
  decor('Barrel_01', T.x + 2.9, T.z + 0.2, 2.1);
  cylinder(T.x + 2.5, T.z + 0.7, 0.9, 0.9);
  decor('portable_generator', H.x + H.width / 2 + 0.9, H.z - 0.8, Math.PI / 2);
  cylinder(H.x + H.width / 2 + 0.9, H.z - 0.8, 0.5, 0.6);
  decor('wooden_crate_02', P.x - P.radius - 1.4, P.z + 1.5, 0.2);
  decor('old_military_crate', P.x - P.radius - 1.6, P.z - 1.2, 1.4);
  cylinder(P.x - P.radius - 1.5, P.z + 0.2, 1.1, 0.5);

  group.updateMatrixWorld(true);
  const spots = new Map<string, Vec3>();
  for (const spot of spotDefs) {
    const w = spot.at.clone().applyMatrix4(group.matrixWorld);
    spots.set(spot.id, { x: w.x, y: w.y, z: w.z });
  }
  const consoleWorld = new THREE.Vector3(H.x, 1.0, consoleZ).applyMatrix4(group.matrixWorld);
  const screenMaterial = screen.material;
  const broken = new THREE.Color(palette.station.screen);
  const fixed = new THREE.Color(palette.station.screenFixed);

  return {
    group,
    solids,
    boxes,
    rocket,
    nozzle: new THREE.Vector3(P.x, base - 1.45, P.z),
    spots,
    console: { x: consoleWorld.x, y: consoleWorld.y, z: consoleWorld.z },
    center: { x: site.x, y: site.y, z: site.z },
    setSpotStatus(spot, status) {
      const lamp = lamps.get(spot);
      if (!lamp || lamp.status === status) return;
      lamp.status = status;
      lamp.material.color.set(status === 'off' ? s.steel : status === 'broken' ? lampColors.broken : lampColors.fixed);
      lamp.material.emissive.copy(status === 'off' ? new THREE.Color(0) : status === 'broken' ? lampColors.broken : lampColors.fixed);
      lamp.material.emissiveIntensity = status === 'off' ? 0 : 2;
    },
    update(time) {
      const pulse = 0.6 + 2.2 * (0.5 + 0.5 * Math.sin(time * 5));
      for (const lamp of lamps.values()) if (lamp.status === 'broken') lamp.material.emissiveIntensity = pulse;
    },
    setAllFixed(allFixed) {
      const c = allFixed ? fixed : broken;
      screenMaterial.color.copy(c);
      screenMaterial.emissive.copy(c);
    },
  };
}
