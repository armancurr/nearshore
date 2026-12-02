import * as THREE from 'three';

/**
 * Before the first frame: compile every shader and upload every texture and
 * geometry, hidden things included (rain, launch effects, the riders that only appear
 * on a vehicle), so nothing stalls the frame the first time it comes into
 * view. `extra` are objects not in the scene yet.
 */
export async function warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, extra: readonly THREE.Object3D[]): Promise<void> {
  const shown: THREE.Object3D[] = [];
  // Lights stay as they are: the number of lights is part of every shader's key.
  scene.traverse((o) => {
    if (o.visible || o instanceof THREE.Light) return;
    o.visible = true;
    shown.push(o);
  });
  const holder = new THREE.Group();
  for (const o of extra) holder.add(o);
  scene.add(holder);
  try {
    await renderer.compileAsync(scene, camera);
    const textures = new Set<THREE.Texture>();
    scene.traverse((o) => {
      const material = (o as THREE.Mesh).material;
      if (!material) return;
      for (const m of Array.isArray(material) ? material : [material]) {
        for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
        // Shader materials keep theirs in uniforms.
        if (m instanceof THREE.ShaderMaterial) for (const u of Object.values(m.uniforms)) if (u.value instanceof THREE.Texture) textures.add(u.value);
      }
    });
    for (const t of textures) renderer.initTexture(t);
    // One full frame with culling off: uploads every geometry and compiles the
    // shadow-map variants, which compiling alone doesn't do. Hidden behind the loading screen.
    const culled: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!o.frustumCulled) return;
      o.frustumCulled = false;
      culled.push(o);
    });
    renderer.render(scene, camera);
    for (const o of culled) o.frustumCulled = true;
  } finally {
    scene.remove(holder);
    for (const o of [...holder.children]) holder.remove(o);
    for (const o of shown) o.visible = false;
  }
}
