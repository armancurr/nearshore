import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { gaitFor, type Gait } from '@nearshore/sim';
import { assetUrl } from '../render/asset-url.ts';
import { tameGltfMaterials } from './gltf-materials.ts';

/**
 * The riding horse's body (tools/assets/build-horses.ts): a photo-textured
 * draft horse, 1.65 m at the withers, re-rigged with its gaits (idle, walk,
 * trot, canter, gallop), each an in-place loop. The pace picks the gait
 * (`gaitFor`, the sim's thresholds), the speed sets how fast it plays, and
 * the saddle rides the bob of the back.
 */

export interface HorseModel {
  readonly scene: THREE.Object3D;
  readonly clips: readonly THREE.AnimationClip[];
}

export async function loadHorseModel(anisotropy: number): Promise<HorseModel> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(assetUrl('horses/horse.glb'));
  tameGltfMaterials(gltf.scene, anisotropy);
  return { scene: gltf.scene, clips: gltf.animations };
}

/** Ground speed each clip was authored at, m/s (a hoof's slide while it's down). */
const CLIP_SPEED: Record<Exclude<Gait, 'idle'>, number> = { walk: 1.35, trot: 3.08, canter: 4.86, gallop: 8.21 };
/** Playback rate limits (a horse runs its legs faster, not further, past the authored pace). */
const MIN_RATE = 0.5;
const MAX_RATE = 2.2;
/** How fast one gait fades into the next, per second. */
const BLEND_RATE = 7;
/** Where the rider's hips sit, in the model (x right, y up, z forward): just behind the withers, on the back. */
const SADDLE = new THREE.Vector3(0, 1.62, 0.28);

export class HorseRig {
  /** Hooves at the origin, facing −z at zero rotation (like the camera). */
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly spine: THREE.Object3D | null;
  /** The saddle in the spine bone's frame, so it follows the back. */
  private readonly saddleLocal = new THREE.Vector3();
  gait: Gait = 'idle';

  constructor(model: HorseModel, index: number) {
    const body = cloneSkinned(model.scene);
    body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // The bind-pose bounds don't follow the legs; there are only a few horses.
        o.frustumCulled = false;
      }
    });
    // The model faces +z; turn it to face −z.
    body.rotation.y = Math.PI;
    this.root.add(body);
    this.root.name = `horse-${index}`;
    this.root.updateMatrixWorld(true);
    this.spine = body.getObjectByName('spine') ?? null;
    if (this.spine) this.saddleLocal.copy(SADDLE).applyMatrix4(body.matrix).applyMatrix4(this.spine.matrixWorld.clone().invert());

    this.mixer = new THREE.AnimationMixer(body);
    for (const clip of model.clips) {
      const action = this.mixer.clipAction(clip);
      action.play();
      action.setEffectiveWeight(clip.name === 'idle' ? 1 : 0);
      // Each horse grazes out of step with the others.
      action.time = (index * 1.37) % clip.duration;
      this.actions.set(clip.name, action);
    }
  }

  /** Advances the gaits for a signed ground speed (m/s). */
  update(dt: number, speed: number): void {
    const pace = Math.abs(speed);
    this.gait = gaitFor(pace);
    const k = 1 - Math.exp(-BLEND_RATE * dt);
    for (const [name, action] of this.actions) {
      const target = name === this.gait ? 1 : 0;
      action.setEffectiveWeight(THREE.MathUtils.lerp(action.getEffectiveWeight(), target, k));
      if (name !== 'idle') {
        const natural = CLIP_SPEED[name as keyof typeof CLIP_SPEED] ?? 1;
        // Backing up plays the walk backwards.
        action.timeScale = THREE.MathUtils.clamp(pace / natural, MIN_RATE, MAX_RATE) * (speed < 0 ? -1 : 1);
      }
    }
    this.mixer.update(dt);
  }

  /** World position of the saddle (where the rider's hips go), after `update` and the root is placed. */
  saddle(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    if (!this.spine) return out.copy(SADDLE).applyMatrix4(this.root.matrixWorld);
    return out.copy(this.saddleLocal).applyMatrix4(this.spine.matrixWorld);
  }
}
