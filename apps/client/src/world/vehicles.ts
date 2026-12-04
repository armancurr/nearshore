import * as THREE from 'three';
import {
  BIKE,
  BOAT,
  createBoat,
  dismountHorse,
  dismountPoint,
  disembarkPoint,
  HORSE,
  JET_SKI,
  SEA_LEVEL,
  stepBike,
  stepBoat,
  stepHorse,
  type Archipelago,
  type BikeState,
  type BoatState,
  type CollisionWorld,
  type HorseState,
  type Hull,
  type IslandHorse,
  type Marina,
  type Vec3,
  type WorldFeatures,
} from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import { createRider, type RiderPose } from './avatars.ts';
import { HorseRig, type HorseModel } from './horses.ts';
import { cloneModel, type MarinaModels } from './marina.ts';
import { swellHeight } from './water.ts';

/**
 * Everything you can drive or ride (§Phase 5, Phase 10): each island's old
 * motorboat and jet ski at its pier, its dirt bike at the top of the beach,
 * and the horses grazing beside its paths. Steps the one being driven, places every one each frame (riding the
 * swell, or leaning into turns on the ground), and says where the driver
 * sits and where they step off. Vehicles stay wherever they're left.
 */

export type VehicleKind = 'boat' | 'jet_ski' | 'bike' | 'horse';

interface Common {
  /** Index into `vehicles.list`. */
  readonly index: number;
  readonly island: number;
  readonly object: THREE.Object3D;
  /** Smoothed attitude for drawing. */
  readonly attitude: { pitch: number; roll: number; heave: number };
}

export interface WaterVehicle extends Common {
  readonly kind: 'boat' | 'jet_ski';
  readonly hull: Hull;
  state: BoatState;
  prev: BoatState;
}

export interface LandVehicle extends Common {
  readonly kind: 'bike';
  state: BikeState;
  prev: BikeState;
}

export interface HorseVehicle extends Common {
  readonly kind: 'horse';
  readonly rig: HorseRig;
  state: HorseState;
  prev: HorseState;
}

export type Vehicle = WaterVehicle | LandVehicle | HorseVehicle;

interface VehicleKindSpec {
  readonly model: string;
  readonly seat: THREE.Vector3;
  readonly chase: { readonly distance: number; readonly lookHeight: number };
  readonly name: string;
  readonly board: string;
  readonly leave: string;
  /** How close you have to be to get on. */
  readonly reach: number;
  /** The stand-in driver figure; a horse's rider is the player's own body instead. */
  readonly rider?: RiderPose;
}

/** Per kind: the model, where the driver sits (x right, y up, z toward the back), the chase camera, the prompt. */
export const VEHICLE_KINDS = {
  boat: {
    model: 'fishing_boat',
    seat: new THREE.Vector3(0.3, 0.9, -0.4),
    chase: { distance: 10.5, lookHeight: 1.9 },
    name: 'the boat',
    board: 'Board the boat',
    leave: 'Leave the boat',
    reach: 4.2,
    // At the wheel.
    rider: {
      hip: [0.3, 1.0, -0.35],
      shoulder: [0.48, 1.52, -0.4],
      head: [0.3, 1.74, -0.42],
      elbow: [0.55, 1.25, -0.62],
      hand: [0.42, 1.2, -0.85],
      knee: [0.42, 0.58, -0.42],
      foot: [0.42, 0.12, -0.38],
    },
  },
  jet_ski: {
    model: 'jet_ski',
    seat: new THREE.Vector3(0, 0.55, 0.35),
    chase: { distance: 6.5, lookHeight: 1.3 },
    name: 'the jet ski',
    board: 'Ride the jet ski',
    leave: 'Get off the jet ski',
    reach: 3,
    rider: {
      hip: [0, 0.72, 0.35],
      shoulder: [0.19, 1.22, 0.12],
      head: [0, 1.44, 0.06],
      elbow: [0.32, 1.0, -0.1],
      hand: [0.3, 0.88, -0.36],
      knee: [0.26, 0.82, -0.02],
      foot: [0.24, 0.3, 0.3],
    },
  },
  bike: {
    model: 'dirt_bike',
    seat: new THREE.Vector3(0, 0.85, 0.25),
    chase: { distance: 5.2, lookHeight: 1.7 },
    name: 'the dirt bike',
    board: 'Ride the dirt bike',
    leave: 'Get off the bike',
    reach: 2.6,
    rider: {
      hip: [0, 0.95, 0.32],
      shoulder: [0.19, 1.46, 0.06],
      head: [0, 1.68, -0.02],
      elbow: [0.32, 1.24, -0.2],
      hand: [0.34, 1.1, -0.42],
      knee: [0.22, 0.92, -0.16],
      foot: [0.2, 0.42, 0.16],
    },
  },
  horse: {
    model: 'horse',
    // The saddle moves with the back; `seat` asks the horse.
    seat: new THREE.Vector3(0, 1.6, -0.28),
    chase: { distance: 6.2, lookHeight: 2.1 },
    name: 'the horse',
    board: 'Ride the horse',
    leave: 'Get off the horse',
    reach: 2.8,
  },
} as const satisfies Record<VehicleKind, VehicleKindSpec>;

/** A parked bike leans on its stand (rad, toward its left). */
const STAND_LEAN = 0.16;
/** Most a bike leans into a turn, rad. */
const MAX_LEAN = 0.7;

function createBoatFittings(palette: Palette): THREE.Group {
  const group = new THREE.Group();
  group.name = 'boat-fittings';
  const steel = new THREE.MeshStandardMaterial({ color: palette.boatFittings.rail, roughness: 0.38, metalness: 0.72 });
  const rubber = new THREE.MeshStandardMaterial({ color: palette.boatFittings.rubber, roughness: 0.89 });
  const rope = new THREE.MeshStandardMaterial({ color: palette.boatFittings.rope, roughness: 0.92 });
  const post = new THREE.CylinderGeometry(0.024, 0.029, 0.36, 10);
  const fender = new THREE.CapsuleGeometry(0.103, 0.28, 5, 14);
  const line = new THREE.CylinderGeometry(0.012, 0.012, 0.35, 8);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  for (const side of [-1, 1]) {
    const rail = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.53, 0.95, -2.6),
      new THREE.Vector3(side * 0.97, 0.94, -1.85),
      new THREE.Vector3(side * 1.13, 0.91, -0.8),
      new THREE.Vector3(side * 1.13, 0.89, 1.38),
      new THREE.Vector3(side * 1.06, 0.87, 2.26),
    ]);
    add(new THREE.TubeGeometry(rail, 24, 0.032, 9, false), steel, 0, 0, 0);
    for (const t of [0.18, 0.41, 0.67, 0.93]) {
      const point = rail.getPointAt(t);
      add(post, steel, point.x, point.y - 0.18, point.z);
    }
    for (const z of [-0.8, 0.87]) {
      add(line, rope, side * 1.2, 0.67, z);
      add(fender, rubber, side * 1.21, 0.37, z);
    }
  }
  return group;
}

export function createVehicles(
  marinas: readonly Marina[],
  models: MarinaModels,
  archipelago: Archipelago,
  palette: Palette,
  features: Pick<WorldFeatures, 'motorboats' | 'jetSkis'>,
  horses: readonly IslandHorse[] = [],
  horseModel: HorseModel | null = null,
) {
  const group = new THREE.Group();
  group.name = 'vehicles';
  const list: Vehicle[] = [];
  const fittings = features.motorboats ? createBoatFittings(palette) : null;
  const attitude = () => ({ pitch: 0, roll: 0, heave: 0 });
  const object = (kind: VehicleKind) => {
    const o = cloneModel(models, VEHICLE_KINDS[kind].model);
    if (kind === 'boat' && fittings) {
      o.children[0]?.scale.multiply(new THREE.Vector3(BOAT.beam / 2.5, 1, BOAT.length / 6.2));
      o.add(fittings.clone());
    }
    o.name = `${kind}-${list.length}`;
    group.add(o);
    return o;
  };
  // Boats first, then jet skis, then bikes (whichever are switched on, `WORLD_FEATURES`).
  for (const m of features.motorboats ? marinas : []) {
    const state = createBoat(m.layout.berth.x, m.layout.berth.z, m.layout.berth.yaw);
    list.push({ kind: 'boat', hull: BOAT, index: list.length, island: m.island, object: object('boat'), attitude: attitude(), state, prev: state });
  }
  for (const m of features.jetSkis ? marinas : []) {
    const ski = m.layout.jetSki;
    if (!ski) continue;
    const state = createBoat(ski.x, ski.z, ski.yaw);
    list.push({ kind: 'jet_ski', hull: JET_SKI, index: list.length, island: m.island, object: object('jet_ski'), attitude: attitude(), state, prev: state });
  }
  for (const m of marinas) {
    if (!m.bike) continue;
    const a = attitude();
    a.roll = STAND_LEAN;
    list.push({ kind: 'bike', index: list.length, island: m.island, object: object('bike'), attitude: a, state: m.bike, prev: m.bike });
  }
  for (const h of horseModel ? horses : []) {
    const rig = new HorseRig(horseModel!, list.length);
    group.add(rig.root);
    list.push({ kind: 'horse', index: list.length, island: h.island, object: rig.root, rig, attitude: attitude(), state: h.state, prev: h.state });
  }

  // One rider per kind, moved onto whichever vehicle is being driven.
  const riders: Partial<Record<VehicleKind, THREE.Group>> = {};
  for (const k of Object.keys(VEHICLE_KINDS) as VehicleKind[]) {
    const spec: VehicleKindSpec = VEHICLE_KINDS[k];
    if (spec.rider) riders[k] = createRider(palette, spec.rider);
  }
  let riding: Vehicle | null = null;

  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  function waveUnder(x: number, z: number, seconds: number, camera: THREE.Vector3, swell: number): number {
    const depth = SEA_LEVEL - archipelago.heightAt(x, z);
    return swellHeight(x, z, seconds, depth, Math.hypot(x - camera.x, z - camera.z), swell);
  }

  function placeOnWater(v: WaterVehicle, alpha: number, dt: number, seconds: number, camera: THREE.Vector3, swell: number) {
    const x = v.prev.x + (v.state.x - v.prev.x) * alpha;
    const z = v.prev.z + (v.state.z - v.prev.z) * alpha;
    const yaw = v.prev.yaw + (v.state.yaw - v.prev.yaw) * alpha;
    // The swell under the bow, stern and both sides gives heave, pitch and roll.
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const half = v.hull.length * 0.42;
    const side = v.hull.beam * 0.44;
    const bow = waveUnder(x + fx * half, z + fz * half, seconds, camera, swell);
    const stern = waveUnder(x - fx * half, z - fz * half, seconds, camera, swell);
    const right = waveUnder(x - fz * side, z + fx * side, seconds, camera, swell);
    const left = waveUnder(x + fz * side, z - fx * side, seconds, camera, swell);
    const a = v.attitude;
    const speed = v.state.speed;
    const k = 1 - Math.exp(-(v.kind === 'jet_ski' ? 6 : 4) * dt);
    const planing = THREE.MathUtils.clamp(speed / v.hull.maxSpeed, 0, 1);
    // Planing: the bow rises with speed; a turn heels the hull (a jet ski banks into it, a boat heels out).
    const bank = v.kind === 'jet_ski' ? -0.5 : 0.25;
    const targetPitch = Math.atan2(bow - stern, half * 2) + planing * (v.kind === 'jet_ski' ? 0.1 : 0.07);
    const targetRoll = Math.atan2(left - right, side * 2) + v.state.turn * THREE.MathUtils.clamp(speed / v.hull.maxSpeed, -1, 1) * bank;
    a.pitch += (targetPitch - a.pitch) * k;
    a.roll += (targetRoll - a.roll) * k;
    a.heave += ((bow + stern + left + right) / 4 - a.heave) * k;
    v.object.position.set(x, SEA_LEVEL + a.heave + Math.abs(speed) * (v.kind === 'jet_ski' ? 0.008 : 0.012), z);
    euler.set(a.pitch, yaw, a.roll);
    v.object.quaternion.copy(q.setFromEuler(euler));
  }

  function placeOnGround(v: LandVehicle, alpha: number, dt: number, driven: boolean) {
    const s = v.state;
    const x = v.prev.x + (s.x - v.prev.x) * alpha;
    const y = v.prev.y + (s.y - v.prev.y) * alpha;
    const z = v.prev.z + (s.z - v.prev.z) * alpha;
    const yaw = v.prev.yaw + (s.yaw - v.prev.yaw) * alpha;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const half = BIKE.wheelbase / 2;
    const a = v.attitude;
    // Pitch follows the ground under the wheels; in the air the nose drops slowly.
    const front = archipelago.heightAt(x + fx * half, z + fz * half);
    const rear = archipelago.heightAt(x - fx * half, z - fz * half);
    const targetPitch = s.grounded ? Math.atan2(front - rear, BIKE.wheelbase) : a.pitch - 0.25 * dt;
    // Lean into the turn: the angle that balances the cornering force.
    const lean = Math.atan((s.speed * s.speed * Math.tan(s.steer)) / (BIKE.wheelbase * 9.81));
    const targetRoll = !driven && s.speed === 0 ? STAND_LEAN : THREE.MathUtils.clamp(lean, -MAX_LEAN, MAX_LEAN);
    const k = 1 - Math.exp(-10 * dt);
    a.pitch += (targetPitch - a.pitch) * k;
    a.roll += (targetRoll - a.roll) * (1 - Math.exp(-5 * dt));
    v.object.position.set(x, y, z);
    euler.set(a.pitch, yaw, a.roll);
    v.object.quaternion.copy(q.setFromEuler(euler));
  }

  function placeHorse(v: HorseVehicle, alpha: number, dt: number) {
    const s = v.state;
    const x = v.prev.x + (s.x - v.prev.x) * alpha;
    const y = v.prev.y + (s.y - v.prev.y) * alpha;
    const z = v.prev.z + (s.z - v.prev.z) * alpha;
    const yaw = v.prev.yaw + (s.yaw - v.prev.yaw) * alpha;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    // Pitch with the ground between the fore and hind hooves; never rolls.
    const front = archipelago.heightAt(x + fx * HORSE.reach, z + fz * HORSE.reach);
    const rear = archipelago.heightAt(x - fx * HORSE.reach, z - fz * HORSE.reach);
    const a = v.attitude;
    const target = s.grounded ? Math.atan2(front - rear, HORSE.reach * 2) : a.pitch;
    a.pitch += (THREE.MathUtils.clamp(target, -0.5, 0.5) - a.pitch) * (1 - Math.exp(-8 * dt));
    v.object.position.set(x, y, z);
    euler.set(a.pitch, yaw, 0);
    v.object.quaternion.copy(q.setFromEuler(euler));
    v.rig.update(dt, s.speed);
  }

  return {
    group,
    list,
    /** The rider figures (parked off-scene until someone drives), for shader warm-up. */
    riders: Object.values(riders).filter((r): r is THREE.Group => r !== undefined),
    /** One fixed step: the driven vehicle takes the input, the rest coast to a stop where they are. */
    step(world: CollisionWorld, driving: Vehicle | null, input: { throttle: number; steer: number; sprint?: boolean }, dt: number, speedScale = 1) {
      const idle = { throttle: 0, steer: 0 };
      for (const v of list) {
        const mine = v === driving;
        if (v.kind === 'horse') {
          v.prev = v.state;
          if (mine || v.state.speed !== 0 || !v.state.grounded) {
            v.state = stepHorse(world, v.state, mine ? { ...input, sprint: input.sprint ?? false } : { ...idle, sprint: false }, dt);
          }
        } else if (v.kind === 'bike') {
          v.prev = v.state;
          if (mine || v.state.speed !== 0 || !v.state.grounded) v.state = stepBike(world, v.state, mine ? input : idle, dt);
        } else {
          v.prev = v.state;
          if (mine || v.state.speed !== 0 || v.state.turn !== 0) v.state = stepBoat(world, v.state, mine ? input : idle, dt, speedScale, v.hull);
        }
      }
    },
    /** Places every vehicle for this frame, interpolated between steps. */
    update(alpha: number, dt: number, seconds: number, camera: THREE.Vector3, driving: Vehicle | null, swell = 1) {
      if (driving !== riding) {
        const off = riding && riders[riding.kind];
        if (riding && off) riding.object.remove(off);
        const on = driving && riders[driving.kind];
        if (driving && on) driving.object.add(on);
        riding = driving;
      }
      for (const v of list) {
        if (v.kind === 'horse') placeHorse(v, alpha, dt);
        else if (v.kind === 'bike') placeOnGround(v, alpha, dt, v === driving);
        else placeOnWater(v, alpha, dt, seconds, camera, swell);
      }
    },
    /** World position of the driver's seat. */
    seat(v: Vehicle, out: THREE.Vector3): THREE.Vector3 {
      if (v.kind === 'horse') return v.rig.saddle(out);
      return out.copy(VEHICLE_KINDS[v.kind].seat).applyQuaternion(v.object.quaternion).add(v.object.position);
    },
    /** Where the driver ends up stepping off. A bike or a horse is brought to a stop first; boats drift on. */
    leave(world: CollisionWorld, v: Vehicle): Vec3 {
      if (v.kind === 'horse') {
        v.state = { ...v.state, speed: 0 };
        return dismountHorse(world, v.state);
      }
      if (v.kind !== 'bike') return disembarkPoint(world, v.state, v.hull);
      v.state = { ...v.state, speed: 0, steer: 0 };
      return dismountPoint(world, v.state);
    },
    /** Length of the vehicle, for aim points along it. */
    length(v: Vehicle): number {
      return v.kind === 'horse' ? HORSE.length : v.kind === 'bike' ? BIKE.length : v.hull.length;
    },
  };
}

export type Vehicles = ReturnType<typeof createVehicles>;
