import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { assetUrl } from '../render/asset-url.ts';
import { tameGltfMaterials } from './gltf-materials.ts';

/**
 * Player bodies: realistic Microsoft Rocketbox characters (MIT,
 * tools/assets/build-avatars.ts), one per seat in turn, animated from the
 * Rocketbox clips. The clips play in place; the game moves the body, and the
 * gait (walk, jog, sprint) blends with the speed, with all three kept in step
 * so the feet don't skip when the blend shifts.
 */

/** Characters, in seat order (seat 0 is player 1). */
export const CHARACTER_NAMES = ['Business_Male_05', 'Business_Male_02'] as const;

/** Ground speed each gait clip was captured at, m/s (its root travel per loop). */
const GAITS = [
  { clip: 'walk', speed: 1.5 },
  { clip: 'jog', speed: 2.9 },
  { clip: 'sprint', speed: 5.8 },
] as const;
/** Most a gait clip is sped up past its capture speed (the game runs faster than people do). */
const MAX_PLAYBACK = 1.75;
/** How fast the gait weights follow the speed, per second. */
const BLEND_RATE = 8;

export interface CharacterModel {
  readonly name: string;
  readonly scene: THREE.Object3D;
  readonly clips: readonly THREE.AnimationClip[];
}

export async function loadCharacterModels(anisotropy: number): Promise<CharacterModel[]> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return Promise.all(
    CHARACTER_NAMES.map(async (name) => {
      const gltf = await loader.loadAsync(assetUrl(`avatars/${name}.glb`));
      tameGltfMaterials(gltf.scene, anisotropy);
      return { name, scene: gltf.scene, clips: gltf.animations };
    }),
  );
}

export type CharacterPose = 'stand' | 'ride';

export interface CharacterMotion {
  /** Ground speed, m/s. */
  speed: number;
  grounded: boolean;
  swimming: boolean;
  pose: CharacterPose;
}

/** Riding: how far the chair-seat thighs drop toward the horse's sides, then swing out round its barrel, rad. */
const RIDE_DROP = 0.55;
const RIDE_SPREAD = 0.5;

export class Character {
  /** Feet at the origin; faces −z at zero rotation, like the camera. */
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly weights = new Map<string, number>();
  private phase = 0;
  private readonly thighs: { bone: THREE.Bone; side: 1 | -1 }[] = [];
  private readonly pelvis: THREE.Object3D | null;

  constructor(model: CharacterModel) {
    const body = cloneSkinned(model.scene);
    body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // The bind-pose bounds don't follow the animation; there are only a few of these.
        o.frustumCulled = false;
      }
    });
    // Turn the body to face −z: forward is up × (the body's right), right from hip to hip.
    body.updateMatrixWorld(true);
    const left = body.getObjectByName('Bip01_L_Thigh') ?? body.getObjectByName('Bip01 L Thigh');
    const right = body.getObjectByName('Bip01_R_Thigh') ?? body.getObjectByName('Bip01 R Thigh');
    if (left && right) {
      const r = right.getWorldPosition(new THREE.Vector3()).sub(left.getWorldPosition(new THREE.Vector3()));
      const forward = new THREE.Vector3(0, 1, 0).cross(r.setY(0).normalize());
      // A turn of θ about y adds θ to a heading measured from +z toward +x; −z is heading π.
      body.rotation.y = Math.PI - Math.atan2(forward.x, forward.z);
      this.thighs.push({ bone: left as THREE.Bone, side: -1 }, { bone: right as THREE.Bone, side: 1 });
    }
    this.pelvis = body.getObjectByName('Bip01_Pelvis') ?? body.getObjectByName('Bip01 Pelvis') ?? null;
    const facing = new THREE.Group();
    facing.add(body);
    this.root.add(facing);
    this.root.name = model.name;

    this.mixer = new THREE.AnimationMixer(body);
    for (const clip of model.clips) {
      const action = this.mixer.clipAction(clip);
      action.play();
      action.setEffectiveWeight(0);
      // Time is driven by hand (gait phase), not by the mixer.
      action.timeScale = 0;
      this.actions.set(clip.name, action);
      this.weights.set(clip.name, 0);
    }
    this.weights.set('idle', 1);
  }

  update(dt: number, m: CharacterMotion): void {
    // Target weights: idle, the riding seat, or the two gaits either side of the speed.
    const target = new Map<string, number>();
    let cycle = 1;
    let rate = 1;
    if (m.pose === 'ride') {
      target.set('sit', 1);
    } else if (!m.grounded && !m.swimming) {
      // In the air: hold the stride where it is.
      target.set('jog', 1);
      rate = 0;
    } else if (m.speed < 0.2 || m.swimming) {
      target.set('idle', 1);
    } else {
      const s = m.speed;
      let lo: (typeof GAITS)[number] = GAITS[0];
      let hi: (typeof GAITS)[number] = GAITS[0];
      for (let i = 0; i < GAITS.length; i++) {
        if (s >= GAITS[i]!.speed) lo = hi = GAITS[i]!;
        else {
          hi = GAITS[i]!;
          break;
        }
      }
      const t = hi === lo ? 1 : (s - lo.speed) / (hi.speed - lo.speed);
      if (s < GAITS[0].speed) target.set('idle', 1 - s / GAITS[0].speed);
      target.set(lo.clip, (target.get(lo.clip) ?? 0) + (hi === lo ? 1 : 1 - t) * (s < GAITS[0].speed ? s / GAITS[0].speed : 1));
      if (hi !== lo) target.set(hi.clip, t);
      const natural = THREE.MathUtils.lerp(lo.speed, hi.speed, hi === lo ? 0 : t);
      rate = THREE.MathUtils.clamp(s / natural, 0.6, MAX_PLAYBACK);
      cycle = THREE.MathUtils.lerp(this.duration(lo.clip), this.duration(hi.clip), hi === lo ? 0 : t);
    }

    const k = 1 - Math.exp(-BLEND_RATE * dt);
    let total = 0;
    for (const [name, w] of this.weights) {
      const next = THREE.MathUtils.lerp(w, target.get(name) ?? 0, k);
      this.weights.set(name, next);
      total += next;
    }
    // The gaits share one phase, so their footfalls line up.
    this.phase = (this.phase + (dt * rate) / Math.max(cycle, 1e-3)) % 1;
    const now = performance.now() / 1000;
    for (const [name, action] of this.actions) {
      const w = (this.weights.get(name) ?? 0) / Math.max(total, 1e-6);
      action.setEffectiveWeight(w);
      const d = action.getClip().duration;
      action.time = GAITS.some((g) => g.clip === name) ? this.phase * d : name === 'idle' ? now % d : 0;
    }
    this.mixer.update(0);

    if (m.pose === 'ride') this.spreadThighs();
  }

  /** Where the pelvis is now, from the root (world axes), e.g. to sit the hips on a saddle. */
  pelvisOffset(out: THREE.Vector3): THREE.Vector3 {
    if (!this.pelvis) return out.set(0, 0.95, 0);
    this.root.updateMatrixWorld(true);
    return this.pelvis.getWorldPosition(out).sub(this.root.position);
  }

  private duration(clip: string): number {
    return this.actions.get(clip)?.getClip().duration ?? 1;
  }

  private readonly axis = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly drop = new THREE.Quaternion();
  private readonly parentQ = new THREE.Quaternion();

  /** From a chair seat to astride: drop each thigh about the body's sideways axis, then swing it out about its forward axis. */
  private spreadThighs(): void {
    this.root.updateMatrixWorld(true);
    this.axis.set(0, 0, -1).transformDirection(this.root.matrixWorld);
    this.side.set(1, 0, 0).transformDirection(this.root.matrixWorld);
    for (const { bone, side } of this.thighs) {
      const parent = bone.parent;
      if (!parent) continue;
      parent.getWorldQuaternion(this.parentQ);
      // Rotate in world space, expressed in the parent's frame.
      this.turn.setFromAxisAngle(this.axis, -side * RIDE_SPREAD).multiply(this.drop.setFromAxisAngle(this.side, -RIDE_DROP));
      const q = this.parentQ.clone().invert().multiply(this.turn).multiply(this.parentQ);
      bone.quaternion.premultiply(q);
    }
  }
}
