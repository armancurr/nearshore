import * as THREE from 'three';
import type { ItemDef } from '@nearshore/content';
import type { ItemModels } from '../world/props.ts';

/** Where the held item sits in front of the eye (camera space: x right, y up, -z ahead). */
const HAND = new THREE.Vector3(0.3, -0.3, -0.8);
/** Seconds to raise a newly selected item into view. */
const EQUIP_TIME = 0.28;
/** How far below the hand a new item starts. */
const EQUIP_DROP = 0.45;

export interface ViewLighting {
  /** World-space direction toward the sun or moon. */
  lightDir: THREE.Vector3;
  /** Light color × intensity. */
  lightColor: THREE.Color;
  /** Ambient color × intensity. */
  ambient: THREE.Color;
}

/**
 * First-person held item. Drawn in its own pass after the world with a cleared
 * depth buffer, so it never clips into trees or terrain; lit with the world's
 * current sun/moon and ambient so it sits in the scene.
 */
export function createViewmodel(models: ItemModels) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  const ambient = new THREE.AmbientLight();
  const light = new THREE.DirectionalLight();
  scene.add(ambient, light, light.target);

  const holder = new THREE.Group();
  scene.add(holder);
  let current: string | null = null;
  let equip = 1;
  let bobPhase = 0;
  let bobAmount = 0;
  const invCamera = new THREE.Quaternion();

  return {
    /** Shows `def` in hand (null = empty hands). */
    hold(def: ItemDef | null) {
      const id = def?.id ?? null;
      if (id === current) return;
      current = id;
      holder.clear();
      if (!def) return;
      const object = models.create(def.id);
      // Pivot about the model's center, then pose it.
      const center = models.bounds(def.id).getCenter(new THREE.Vector3());
      object.position.sub(center);
      const pose = new THREE.Group();
      const [rx, ry, rz] = def.held.rotation.map(THREE.MathUtils.degToRad) as [number, number, number];
      pose.rotation.set(rx, ry, rz);
      pose.add(object);
      object.traverse((o) => {
        o.castShadow = false;
        o.receiveShadow = false;
      });
      holder.add(pose);
      holder.userData.offset = new THREE.Vector3(...def.held.offset);
      equip = 0;
    },

    resize(aspect: number) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    },

    /**
     * @param view The player's camera (for light directions).
     * @param speed Horizontal speed, for the walking bob.
     */
    update(dt: number, view: THREE.Camera, lighting: ViewLighting, speed: number, grounded: boolean) {
      if (!current) return;
      equip = Math.min(1, equip + dt / EQUIP_TIME);
      const raise = 1 - (1 - equip) ** 3;

      const moving = grounded ? Math.min(speed / 5, 1.4) : 0;
      bobAmount = THREE.MathUtils.damp(bobAmount, moving, 8, dt);
      bobPhase += dt * (4 + speed * 1.2);

      const offset = holder.userData.offset as THREE.Vector3;
      holder.position.copy(HAND).add(offset);
      holder.position.x += Math.sin(bobPhase) * 0.012 * bobAmount;
      holder.position.y += -Math.abs(Math.cos(bobPhase)) * 0.014 * bobAmount - (1 - raise) * EQUIP_DROP;
      holder.rotation.set((1 - raise) * -0.6, 0, Math.sin(bobPhase) * 0.02 * bobAmount);

      ambient.color.copy(lighting.ambient);
      ambient.intensity = 1;
      light.color.copy(lighting.lightColor);
      light.intensity = 1;
      // The light direction in camera space: the item is lit like the world around it.
      invCamera.copy(view.quaternion).invert();
      light.position.copy(lighting.lightDir).applyQuaternion(invCamera).multiplyScalar(5);
    },

    render(renderer: THREE.WebGLRenderer) {
      if (!current) return;
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(scene, camera);
      renderer.autoClear = autoClear;
    },
  };
}

export type Viewmodel = ReturnType<typeof createViewmodel>;
