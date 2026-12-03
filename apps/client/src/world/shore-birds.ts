import * as THREE from 'three';
import { createRng, deriveSeed, type Vec3 } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/** Ambient crow-like silhouettes. Three instanced draws cover the entire flock. */
export function createShoreBirds(seed: number, coast: Vec3, palette: Palette) {
  const count = 7;
  const rng = createRng(deriveSeed(seed, 1430));
  const flock = Array.from({ length: count }, () => ({
    phase: rng.next() * 0.46,
    radius: 35 + rng.next() * 15,
    height: 16 + rng.next() * 6,
    cadence: 2.6 + rng.next() * 0.75,
  }));
  const material = new THREE.MeshBasicMaterial({ color: palette.shoreBird, side: THREE.DoubleSide });
  const bodyGeometry = new THREE.SphereGeometry(1, 8, 5);
  bodyGeometry.scale(0.095, 0.075, 0.33);
  const wingGeometry = new THREE.BufferGeometry();
  wingGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, -0.14,
    0.38, 0.02, -0.21,
    0.68, -0.025, -0.02,
    0.49, -0.02, 0.14,
    0.28, 0, 0.18,
    0, 0, 0.13,
  ], 3));
  wingGeometry.setIndex([0, 1, 4, 0, 4, 5, 1, 2, 3, 1, 3, 4]);
  const leftGeometry = wingGeometry.clone().scale(-1, 1, 1);
  const rightWing = new THREE.InstancedMesh(wingGeometry, material, count);
  const leftWing = new THREE.InstancedMesh(leftGeometry, material, count);
  const body = new THREE.InstancedMesh(bodyGeometry, material, count);
  const meshes = [body, leftWing, rightWing];
  const group = new THREE.Group();
  group.name = 'shore-birds';
  group.add(...meshes);
  for (const mesh of meshes) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  const pose = new THREE.Object3D();
  const localWing = new THREE.Matrix4();
  const worldWing = new THREE.Matrix4();
  const turns = Math.PI * 2;
  return {
    group,
    update(seconds: number, daylight: number, storm: number, immersion: number) {
      group.visible = daylight > 0.12 && storm < 0.8 && immersion < 0.65;
      if (!group.visible) return;
      flock.forEach((bird, i) => {
        const angle = seconds * 0.15 + bird.phase;
        pose.position.set(
          coast.x + Math.cos(angle) * bird.radius,
          coast.y + bird.height + Math.sin(angle * 2 + bird.phase) * 2.4,
          coast.z + Math.sin(angle) * bird.radius * 0.8,
        );
        pose.rotation.set(0.05 * Math.sin(angle * 2), Math.atan2(Math.sin(angle), -Math.cos(angle) * 0.8), -0.17, 'YXZ');
        pose.updateMatrix();
        body.setMatrixAt(i, pose.matrix);
        const glide = THREE.MathUtils.smoothstep(Math.sin(seconds * 0.9 + bird.phase * turns), -0.25, 0.7);
        const flap = Math.sin(seconds * bird.cadence * turns + bird.phase * turns) * (0.18 + glide * 0.72);
        localWing.makeRotationZ(flap);
        worldWing.multiplyMatrices(pose.matrix, localWing);
        rightWing.setMatrixAt(i, worldWing);
        localWing.makeRotationZ(-flap);
        worldWing.multiplyMatrices(pose.matrix, localWing);
        leftWing.setMatrixAt(i, worldWing);
      });
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      bodyGeometry.dispose();
      wingGeometry.dispose();
      leftGeometry.dispose();
      material.dispose();
      meshes.forEach((mesh) => mesh.dispose());
    },
  };
}
