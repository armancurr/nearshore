import * as THREE from 'three';

/**
 * Keeps glTF materials cheap to draw. Glass imported with
 * KHR_materials_transmission (a generator's gauge, a lamp's lens) makes
 * three.js render every opaque object a second time, each frame it's on
 * screen, so it can refract the scene behind; for a few square centimeters
 * of glass that doubled the frame (grass, trees, terrain and all). Plain
 * alpha blending looks the same at that size.
 */
export function tameGltfMaterials(root: THREE.Object3D, anisotropy: number): void {
  const textures = new Set<THREE.Texture>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const value of Object.values(m)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
      if (!(m instanceof THREE.MeshPhysicalMaterial) || m.transmission <= 0) continue;
      m.transmission = 0;
      m.transparent = true;
      m.opacity = Math.min(m.opacity, 0.35);
      m.depthWrite = false;
      m.needsUpdate = true;
    }
  });
  for (const texture of textures) texture.anisotropy = anisotropy;
}
