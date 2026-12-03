import * as THREE from 'three';
import { assetUrl } from '../render/asset-url.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Marina } from '@nearshore/sim';
import { tameGltfMaterials } from './gltf-materials.ts';

/** Pier sections and the vehicles: the old motorboat, the jet ski, the dirt bike (tools/assets/build-marina.ts). */
export const MARINA_URL = assetUrl('marina/marina.glb');

export type MarinaModels = Map<string, THREE.Object3D>;

export async function loadMarinaModels(anisotropy: number, url: string = MARINA_URL): Promise<MarinaModels> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  tameGltfMaterials(gltf.scene, anisotropy);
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

export function cloneModel(models: MarinaModels, name: string): THREE.Object3D {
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
