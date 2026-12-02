import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  BOAT,
  createBoat,
  SEA_LEVEL,
  stepBoat,
  type Archipelago,
  type BoatInput,
  type BoatState,
  type CollisionWorld,
  type Marina,
} from '@nearshore/sim';
import { swellHeight } from './water.ts';

/** Pier sections and the old motorboat (tools/assets/build-marina.ts). */
export const MARINA_URL = `${import.meta.env.BASE_URL}assets/marina/marina.glb`;

export type MarinaModels = Map<string, THREE.Object3D>;

export async function loadMarinaModels(url: string = MARINA_URL): Promise<MarinaModels> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const models: MarinaModels = new Map();
  for (const root of [...gltf.scene.children]) {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      const mat = o.material as THREE.MeshStandardMaterial;
      // The wheelhouse glass: see-through, but it shouldn't hide the deck behind it from the shadow map.
      if (mat.transparent) {
        o.castShadow = false;
        mat.depthWrite = false;
      }
    });
    // meshopt quantization keeps a dequantizing transform on the root node:
    // hold it in a group so placing the model doesn't overwrite it.
    const holder = new THREE.Group();
    holder.name = root.name;
    holder.add(root);
    models.set(root.name, holder);
  }
  return models;
}

function cloneModel(models: MarinaModels, name: string): THREE.Object3D {
  const model = models.get(name);
  if (!model) throw new Error(`marina.glb has no "${name}"`);
  return model.clone();
}

/** The piers: static, built once. */
export function createPiers(marinas: readonly Marina[], models: MarinaModels): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piers';
  for (const { layout } of marinas) {
    for (const s of layout.sections) {
      const piece = cloneModel(models, `pier_${s.kind}`);
      piece.position.set(s.x, s.y, s.z);
      piece.rotation.y = layout.rotY;
      group.add(piece);
    }
  }
  group.updateMatrixWorld(true);
  group.traverse((o) => (o.matrixAutoUpdate = false));
  return group;
}

/** Helm: where the driver stands, in the boat's frame (x right, z toward the stern). */
const HELM = new THREE.Vector3(0.3, 0.9, -0.4);

export interface Boat {
  readonly index: number;
  state: BoatState;
  prev: BoatState;
  readonly object: THREE.Object3D;
}

/**
 * Every island's motorboat: where it floats, how it rides the swell, and
 * stepping the one being driven. Boats left anywhere stay there.
 */
export function createBoats(marinas: readonly Marina[], models: MarinaModels, archipelago: Archipelago) {
  const group = new THREE.Group();
  group.name = 'boats';
  const boats: Boat[] = marinas.map(({ layout }, index) => {
    const object = cloneModel(models, 'fishing_boat');
    object.name = `boat-${index}`;
    group.add(object);
    const state = createBoat(layout.berth.x, layout.berth.z, layout.berth.yaw);
    return { index, state, prev: state, object };
  });

  /** Smoothed pitch and roll per boat, for a hull that leans into turns and lifts its bow under power. */
  const attitude = boats.map(() => ({ pitch: 0, roll: 0, heave: 0 }));
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  return {
    group,
    boats,
    /** One fixed step for the boat being driven (others drift to a stop where they are). */
    step(world: CollisionWorld, driving: number | null, input: BoatInput, dt: number, speedScale = 1) {
      for (const b of boats) {
        b.prev = b.state;
        if (b.index === driving || b.state.speed !== 0 || b.state.turn !== 0) {
          b.state = stepBoat(world, b.state, b.index === driving ? input : { throttle: 0, steer: 0 }, dt, speedScale);
        }
      }
    },
    /** Places every boat for this frame: interpolated between steps, riding the swell. */
    update(alpha: number, dt: number, seconds: number, camera: THREE.Vector3, swell = 1) {
      boats.forEach((b, i) => {
        const x = b.prev.x + (b.state.x - b.prev.x) * alpha;
        const z = b.prev.z + (b.state.z - b.prev.z) * alpha;
        const yaw = b.prev.yaw + (b.state.yaw - b.prev.yaw) * alpha;
        const depth = SEA_LEVEL - archipelago.heightAt(x, z);
        const dist = Math.hypot(x - camera.x, z - camera.z);
        // The swell under the bow, stern and both sides gives heave, pitch and roll.
        const fx = -Math.sin(yaw);
        const fz = -Math.cos(yaw);
        const half = 2.6;
        const side = 1.1;
        const bow = swellHeight(x + fx * half, z + fz * half, seconds, depth, dist, swell);
        const stern = swellHeight(x - fx * half, z - fz * half, seconds, depth, dist, swell);
        const right = swellHeight(x - fz * side, z + fx * side, seconds, depth, dist, swell);
        const left = swellHeight(x + fz * side, z - fx * side, seconds, depth, dist, swell);
        const a = attitude[i]!;
        const speed = b.state.speed;
        const k = 1 - Math.exp(-4 * dt);
        // Planing: the bow rises with speed; a turn heels the hull outward.
        const targetPitch = Math.atan2(bow - stern, half * 2) + THREE.MathUtils.clamp(speed / BOAT.maxSpeed, 0, 1) * 0.07;
        const targetRoll = Math.atan2(left - right, side * 2) + b.state.turn * THREE.MathUtils.clamp(speed / BOAT.maxSpeed, -1, 1) * 0.25;
        a.pitch += (targetPitch - a.pitch) * k;
        a.roll += (targetRoll - a.roll) * k;
        a.heave += ((bow + stern + left + right) / 4 - a.heave) * k;
        b.object.position.set(x, SEA_LEVEL + a.heave + Math.abs(speed) * 0.012, z);
        euler.set(a.pitch, yaw, a.roll);
        b.object.quaternion.copy(q.setFromEuler(euler));
      });
    },
    /** World position of the helm of boat `index` (the driver's feet). */
    helm(index: number, out: THREE.Vector3): THREE.Vector3 {
      const b = boats[index]!;
      return out.copy(HELM).applyQuaternion(b.object.quaternion).add(b.object.position);
    },
  };
}

export type Boats = ReturnType<typeof createBoats>;
