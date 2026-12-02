import * as THREE from 'three';
import type { ShorePiece } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import { applyRecolor } from './recolor.ts';
import type { NatureModels } from './vegetation.ts';

/**
 * Photoscans from rocks.glb placed one by one (rock shelters, the shore):
 * their textures gradient-mapped onto a palette ramp, like the boulders the
 * vegetation scatters.
 */

export type ScanLook = 'rock' | 'driftwood';

/** One material per source material and look, shared by everything drawn with it. */
export function createScanMaterials(palette: Palette) {
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  return (source: THREE.MeshStandardMaterial, look: ScanLook = 'rock') => {
    const key = `${source.uuid}|${look}`;
    let m = cache.get(key);
    if (!m) {
      m = source.clone();
      m.vertexColors = false;
      m.color.set(1, 1, 1);
      if (look === 'rock' && m.normalMap) m.normalScale.multiplyScalar(1.12);
      applyRecolor(m, look === 'rock' ? palette.vegetation.rock : palette.vegetation.deadwood, 0.4);
      cache.set(key, m);
    }
    return m;
  };
}

export type ScanMaterials = ReturnType<typeof createScanMaterials>;

/** Lagoon boulders and driftwood: one instanced mesh per model part. */
export function createShore(pieces: readonly ShorePiece[], models: NatureModels, materials: ScanMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'shore';
  const byModel = new Map<string, ShorePiece[]>();
  for (const p of pieces) {
    const list = byModel.get(p.model) ?? [];
    list.push(p);
    byModel.set(p.model, list);
  }
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  for (const [model, list] of byModel) {
    const parts = models.get(model);
    if (!parts) throw new Error(`shore: "${model}" is not in rocks.glb`);
    for (const part of parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, materials(part.material, list[0]!.look), list.length);
      list.forEach((p, i) => {
        matrix.compose(pos.set(p.x, p.y, p.z), q.setFromEuler(euler.set(p.tilt, p.rotY, 0)), scale.set(...p.scale));
        mesh.setMatrixAt(i, matrix);
      });
      mesh.computeBoundingSphere();
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `shore:${model}`;
      group.add(mesh);
    }
  }
  return group;
}
