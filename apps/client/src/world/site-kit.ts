import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hutFittings, type HutSpec, type StationLayout, type Vec3 } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ItemModels } from './props.ts';

/**
 * Shared pieces for drawing escape sites (§4): parts merged into one mesh per
 * material, the control hut with its console, status lamps over the repair
 * spots, scanned dressing, and the vehicle that leaves at launch. Each site
 * builder draws around its layout from `@nearshore/sim` (positions, colliders,
 * spots) in the site's local frame.
 */

/** A repair spot's lamp: dark, a broken fault here, or everything here fixed / ready. */
export type SpotStatus = 'off' | 'broken' | 'fixed';

export type SiteMaterial =
  | 'concrete'
  | 'steel'
  | 'hull'
  | 'hullAccent'
  | 'engine'
  | 'hutWall'
  | 'hutRoof'
  | 'console'
  | 'wood'
  | 'rust'
  | 'hullPaint'
  | 'canvas'
  | 'canvasStripe'
  | 'wicker'
  | 'pit'
  | 'cable';

/** How the launch looks from the pad (§5.3 "visible launches"). */
export interface LaunchStyle {
  /** Where the camera watches from, in the site's local frame. */
  camera: THREE.Vector3;
  /** The point on the vehicle (vehicle space) the camera follows. */
  focus: THREE.Vector3;
  /** The camera never looks below this local height (a vehicle still under the pad). */
  minLookY: number;
  /** Seconds before liftoff the engine lights; 0 = no engine flame. */
  ignitionLead: number;
  /** Flame size, 1 = the summit rocket. */
  flame: number;
  /** What billows off the pad: rocket exhaust, white steam, or nothing. */
  smoke: 'exhaust' | 'steam' | 'none';
  /** Camera shake at full thrust. */
  shake: number;
  /** In `hold` launches: seconds before liftoff the camera leaves the player for the pickup. */
  cinematicLead: number;
}

/** What every escape site gives the escape logic and its launch (§4). */
export interface EscapeSite {
  group: THREE.Group;
  /** What leaves at launch (child of `group`): it rises at liftoff. */
  vehicle: THREE.Group;
  /** Where the exhaust comes out, in `vehicle` space. */
  nozzle: THREE.Vector3;
  /** Repair and boarding spots, by id, in world space (aim at these). */
  spots: ReadonlyMap<string, Vec3>;
  setSpotStatus(spot: string, status: SpotStatus): void;
  /** Pulses broken lamps. */
  update(time: number): void;
  /** Where players inspect the site: the console's screen, in world space. */
  console: Vec3;
  /** Site center, in world space. */
  center: Vec3;
  /** Shows whether faults remain (console screen, and anything else that reacts). */
  setAllFixed(fixed: boolean): void;
  launch: LaunchStyle;
  /**
   * Moves the vehicle and the site's machinery: `toLiftoff` is seconds to
   * liftoff (negative once it has left), null when no launch is running.
   */
  animate(toLiftoff: number | null, dt: number, time: number): void;
}

interface Part {
  geometry: THREE.BufferGeometry;
  material: SiteMaterial;
}

/** Height reached `t` seconds after liftoff at a constant acceleration. */
export const ascentAt = (accel: number, toLiftoff: number) => {
  const t = Math.max(0, -toLiftoff);
  return 0.5 * accel * t * t;
};

const ROUGH: Partial<Record<SiteMaterial, [roughness: number, metalness: number]>> = {
  concrete: [0.93, 0.02],
  hutWall: [0.9, 0.04],
  steel: [0.45, 0.6],
  engine: [0.4, 0.65],
  wood: [0.88, 0],
  rust: [0.82, 0.35],
  hullPaint: [0.7, 0.25],
  canvas: [0.8, 0],
  canvasStripe: [0.8, 0],
  wicker: [0.95, 0],
  pit: [1, 0],
  cable: [0.5, 0.7],
};
const DOUBLE_SIDED = new Set<SiteMaterial>(['engine', 'canvas', 'canvasStripe']);

export function createSiteKit(layout: StationLayout, palette: Palette, props: ItemModels, name: string) {
  const s = palette.station;
  const group = new THREE.Group();
  group.name = name;
  group.position.set(layout.center.x, layout.center.y, layout.center.z);
  group.rotation.y = layout.yaw;
  const vehicle = new THREE.Group();
  vehicle.name = `${name}:vehicle`;
  group.add(vehicle);

  const parts: Part[] = [];
  const vehicleParts: Part[] = [];
  let into = parts;
  let screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial> | null = null;
  let consoleLocal = new THREE.Vector3();

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  const materials = new Map<SiteMaterial, THREE.MeshStandardMaterial>();
  const materialFor = (key: SiteMaterial) => {
    let mat = materials.get(key);
    if (!mat) {
      const [roughness, metalness] = ROUGH[key] ?? [0.55, 0.05];
      mat = new THREE.MeshStandardMaterial({
        color: s[key],
        roughness,
        metalness,
        side: DOUBLE_SIDED.has(key) ? THREE.DoubleSide : THREE.FrontSide,
      });
      materials.set(key, mat);
    }
    return mat;
  };

  const mergeInto = (target: THREE.Group, list: readonly Part[]) => {
    const byMaterial = new Map<SiteMaterial, THREE.BufferGeometry[]>();
    for (const part of list) {
      const same = byMaterial.get(part.material) ?? [];
      same.push(part.geometry);
      byMaterial.set(part.material, same);
    }
    for (const [key, list] of byMaterial) {
      // Indexed and non-indexed geometry (extrusions) only merge once all are non-indexed.
      const mixed = list.some((g) => !g.index);
      const geometries = mixed ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list;
      const merged = mergeGeometries(geometries, false);
      if (!merged) throw new Error(`could not merge ${key} parts of ${name}`);
      const mesh = new THREE.Mesh(merged, materialFor(key));
      mesh.castShadow = key !== 'cable';
      mesh.receiveShadow = true;
      mesh.name = `${target.name}:${key}`;
      target.add(mesh);
    }
  };

  const kit = {
    group,
    vehicle,
    materialFor,
    /** Geometry placed at local (x, y, z), rotated (rx, ry, rz). */
    add(geometry: THREE.BufferGeometry, material: SiteMaterial, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
      m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one);
      into.push({ geometry: geometry.applyMatrix4(m), material });
    },
    /** Box [w, h, d] centered at (x, y, z), turned `ry` about y. */
    box(w: number, h: number, d: number, x: number, y: number, z: number, material: SiteMaterial, ry = 0) {
      kit.add(new THREE.BoxGeometry(w, h, d), material, x, y, z, 0, ry);
    },
    /** Upright cylinder standing on local height `y`. */
    cylinder(radius: number, height: number, x: number, y: number, z: number, material: SiteMaterial, segments = 20, top = radius) {
      kit.add(new THREE.CylinderGeometry(top, radius, height, segments), material, x, y + height / 2, z);
    },
    /** A round bar from `a` to `b` (local), e.g. a brace or a cable. */
    strut(a: THREE.Vector3Like, b: THREE.Vector3Like, radius: number, material: SiteMaterial, segments = 6) {
      const from = new THREE.Vector3(a.x, a.y, a.z);
      const dir = new THREE.Vector3(b.x, b.y, b.z).sub(from);
      const length = dir.length();
      const geometry = new THREE.CylinderGeometry(radius, radius, length, segments, 1, true);
      q.setFromUnitVectors(up, dir.normalize());
      m.compose(from.addScaledVector(dir, length / 2), q, one);
      into.push({ geometry: geometry.applyMatrix4(m), material });
    },
    /** Builds what `fn` adds into the vehicle instead of the static site. */
    onVehicle(fn: () => void) {
      into = vehicleParts;
      try {
        fn();
      } finally {
        into = parts;
      }
    },
    /** A lattice tower: four legs, X bracing on every face, a ring each section. */
    lattice(x: number, z: number, width: number, height: number, section: number, material: SiteMaterial, legRadius = 0.07, base = 0) {
      const half = width / 2;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        kit.strut({ x: x + sx * half, y: base, z: z + sz * half }, { x: x + sx * half, y: base + height, z: z + sz * half }, legRadius, material, 8);
      }
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
      for (let y0 = base; y0 < base + height - 1e-3; y0 += section) {
        const y1 = Math.min(y0 + section, base + height);
        for (let i = 0; i < 4; i++) {
          const [ax, az] = corners[i]!;
          const [bx, bz] = corners[(i + 1) % 4]!;
          const A = (y: number) => ({ x: x + ax * half, y, z: z + az * half });
          const B = (y: number) => ({ x: x + bx * half, y, z: z + bz * half });
          kit.strut(A(y0), B(y1), legRadius * 0.45, material, 4);
          kit.strut(B(y0), A(y1), legRadius * 0.45, material, 4);
          kit.strut(A(y1), B(y1), legRadius * 0.5, material, 4);
        }
      }
    },
    /**
     * The control hut at local height `y`: walls with a doorway (+z), roof,
     * floor, the console with its screen, a ceiling lamp, and the power rack.
     */
    hut(H: HutSpec, y = 0, walls: SiteMaterial = 'hutWall') {
      const wy = y + H.height / 2;
      kit.box(H.width, H.height, H.wall, H.x, wy, H.z - H.depth / 2, walls);
      kit.box(H.wall, H.height, H.depth, H.x - H.width / 2, wy, H.z, walls);
      kit.box(H.wall, H.height, H.depth, H.x + H.width / 2, wy, H.z, walls);
      const side = (H.width - H.door) / 2;
      kit.box(side, H.height, H.wall, H.x - H.width / 2 + side / 2, wy, H.z + H.depth / 2, walls);
      kit.box(side, H.height, H.wall, H.x + H.width / 2 - side / 2, wy, H.z + H.depth / 2, walls);
      kit.box(H.door, H.height - H.doorHeight, H.wall, H.x, y + H.doorHeight + (H.height - H.doorHeight) / 2, H.z + H.depth / 2, walls);
      // Door frame and a small window in each side wall.
      for (const sx of [-1, 1]) kit.box(0.08, H.doorHeight, H.wall + 0.06, H.x + sx * (H.door / 2 + 0.04), y + H.doorHeight / 2, H.z + H.depth / 2, 'steel');
      kit.box(H.door + 0.16, 0.08, H.wall + 0.06, H.x, y + H.doorHeight + 0.04, H.z + H.depth / 2, 'steel');
      for (const sx of [-1, 1]) kit.box(H.wall + 0.04, 0.7, 1.1, H.x + sx * (H.width / 2), y + 1.7, H.z + H.depth / 4, 'pit');
      kit.box(H.width + 0.5, 0.18, H.depth + 0.5, H.x, y + H.height + 0.09, H.z, 'hutRoof');
      kit.box(H.width, 0.08, H.depth, H.x, y + 0.04, H.z, 'concrete');

      const { consoleZ, rackX, rackZ } = hutFittings(H);
      kit.box(2.2, 0.9, 0.7, H.x, y + 0.45, consoleZ, 'console');
      kit.add(new THREE.BoxGeometry(2.2, 0.08, 0.6), 'console', H.x, y + 0.95, consoleZ + 0.05, -0.35);
      kit.box(1.5, 0.65, 0.12, H.x, y + 1.45, consoleZ - 0.3, 'console');
      screen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.4, 0.55),
        new THREE.MeshStandardMaterial({ color: s.screen, emissive: s.screen, emissiveIntensity: 1.4 }),
      );
      screen.position.set(H.x, y + 1.45, consoleZ - 0.22);
      group.add(screen);
      consoleLocal = new THREE.Vector3(H.x, y + 1.0, consoleZ);
      const lamp = new THREE.PointLight(s.lamp, 9, 7, 2);
      lamp.position.set(H.x, y + H.height - 0.35, H.z);
      group.add(lamp);
      kit.cylinder(0.25, 0.12, H.x, y + H.height - 0.12, H.z, 'steel', 16, 0.18);
      kit.rack(rackX, rackZ, y);
    },
    /** An equipment rack (0.6 × 1.9 × 1.2) with a few faceplates. */
    rack(x: number, z: number, y = 0, facing = 1) {
      kit.box(0.6, 1.9, 1.2, x, y + 0.95, z, 'steel');
      for (const h of [0.5, 0.95, 1.4]) kit.box(0.04, 0.3, 1.0, x + facing * 0.31, y + h, z, 'console');
    },
    /** A scanned prop from props.glb, recolored with its palette ramp. */
    decor(model: string, x: number, z: number, ry: number, y = 0, scale = 1) {
      const ramp = s.decor[model];
      if (!ramp) throw new Error(`no palette ramp for decor "${model}"`);
      const object = props.createDecor(model, ramp);
      object.position.set(x, y, z);
      object.rotation.y = ry;
      object.scale.setScalar(scale);
      group.add(object);
      return object;
    },

    /** Merges the parts into the group, for a structure that isn't an escape (no spots, no vehicle). */
    finishStatic(): THREE.Group {
      mergeInto(group, parts);
      group.remove(vehicle);
      group.updateMatrixWorld(true);
      return group;
    },

    /** Merges the parts, adds the spot lamps and returns the site. */
    finish(extra: {
      nozzle: THREE.Vector3;
      launch: LaunchStyle;
      animate: EscapeSite['animate'];
      update?: (time: number) => void;
      setAllFixed?: (fixed: boolean) => void;
    }): EscapeSite {
      mergeInto(group, parts);
      mergeInto(vehicle, vehicleParts);

      const lampGeometry = new THREE.SphereGeometry(0.07, 12, 8);
      const lampColors = { broken: new THREE.Color(s.faultLamp), fixed: new THREE.Color(s.screenFixed) };
      const dark = new THREE.Color(0);
      const lamps = new Map<string, { material: THREE.MeshStandardMaterial; status: SpotStatus }>();
      for (const spot of layout.spots) {
        const material = new THREE.MeshStandardMaterial({ color: s.steel, roughness: 0.4 });
        const lamp = new THREE.Mesh(lampGeometry, material);
        lamp.position.set(spot.lamp.x, spot.lamp.y, spot.lamp.z);
        (spot.onRocket ? vehicle : group).add(lamp);
        lamps.set(spot.id, { material, status: 'off' });
      }

      group.updateMatrixWorld(true);
      const spots = new Map<string, Vec3>();
      for (const spot of layout.spots) spots.set(spot.id, layout.toWorld(spot.at));
      const consoleWorld = consoleLocal.clone().applyMatrix4(group.matrixWorld);
      const broken = new THREE.Color(s.screen);
      const fixed = new THREE.Color(s.screenFixed);

      return {
        group,
        vehicle,
        nozzle: extra.nozzle,
        spots,
        console: { x: consoleWorld.x, y: consoleWorld.y, z: consoleWorld.z },
        center: { ...layout.center },
        launch: extra.launch,
        animate: extra.animate,
        setSpotStatus(spot, status) {
          const lamp = lamps.get(spot);
          if (!lamp || lamp.status === status) return;
          lamp.status = status;
          const color = status === 'off' ? null : lampColors[status];
          lamp.material.color.set(color ?? s.steel);
          lamp.material.emissive.copy(color ?? dark);
          lamp.material.emissiveIntensity = color ? 2 : 0;
        },
        update(time) {
          const pulse = 0.6 + 2.2 * (0.5 + 0.5 * Math.sin(time * 5));
          for (const lamp of lamps.values()) if (lamp.status === 'broken') lamp.material.emissiveIntensity = pulse;
          extra.update?.(time);
        },
        setAllFixed(allFixed) {
          if (screen) {
            const c = allFixed ? fixed : broken;
            screen.material.color.copy(c);
            screen.material.emissive.copy(c);
          }
          extra.setAllFixed?.(allFixed);
        },
      };
    },
  };
  return kit;
}

export type SiteKit = ReturnType<typeof createSiteKit>;
