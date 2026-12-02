import * as THREE from 'three';
import { SEA_LEVEL } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/**
 * Sea surface: a large flat plane that follows the camera so it always
 * reaches the fogged horizon. Seen from below it is the underside of the sea.
 */
export function createWater(palette: Palette) {
  const material = new THREE.MeshStandardMaterial({
    color: palette.water.surface,
    roughness: 0.18,
    metalness: 0.05,
    transparent: true,
    opacity: palette.water.opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = SEA_LEVEL;
  mesh.renderOrder = 1;
  mesh.receiveShadow = true;
  mesh.name = 'water';

  return {
    mesh,
    /** Keeps the plane centered under the camera (snapped, so lighting doesn't swim). */
    follow(camera: THREE.Camera) {
      mesh.position.x = Math.round(camera.position.x / 50) * 50;
      mesh.position.z = Math.round(camera.position.z / 50) * 50;
    },
  };
}
