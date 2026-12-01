import * as THREE from 'three';
import { palette } from './theme/palette.ts';

/**
 * Phase 0 placeholder scene: a grey-box island in an ashen sky, so we can
 * confirm the renderer, palette and loop work. Replaced in Phase 1.
 */
export function createScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.sky);
  scene.fog = new THREE.Fog(palette.fog, palette.fogNear, palette.fogFar);

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);

  scene.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity));
  const sun = new THREE.DirectionalLight(palette.sun, palette.sunIntensity);
  sun.position.set(60, 90, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80 });
  scene.add(sun);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(2000, 2000),
    new THREE.MeshStandardMaterial({ color: palette.water, roughness: 0.35, metalness: 0.1 }),
  );
  water.rotation.x = -Math.PI / 2;
  scene.add(water);

  scene.add(createIsland());

  const clock = new THREE.Clock();

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime() * 0.05;
    camera.position.set(Math.cos(t) * 130, 45, Math.sin(t) * 130);
    camera.lookAt(0, 12, 0);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      renderer.dispose();
    },
  };
}

/** Flat-shaded low-poly cone island with a few placeholder "trees". */
function createIsland(): THREE.Group {
  const group = new THREE.Group();

  const ground = new THREE.Mesh(
    new THREE.CylinderGeometry(18, 70, 30, 14, 3),
    new THREE.MeshStandardMaterial({ color: palette.terrain.low, flatShading: true }),
  );
  ground.position.y = 6;
  ground.receiveShadow = true;
  group.add(ground);

  const peak = new THREE.Mesh(
    new THREE.ConeGeometry(16, 28, 7),
    new THREE.MeshStandardMaterial({ color: palette.terrain.peak, flatShading: true }),
  );
  peak.position.set(-4, 34, 2);
  peak.castShadow = true;
  group.add(peak);

  const beach = new THREE.Mesh(
    new THREE.CylinderGeometry(72, 78, 2, 14),
    new THREE.MeshStandardMaterial({ color: palette.terrain.shore, flatShading: true }),
  );
  beach.position.y = -0.4;
  group.add(beach);

  // Instanced placeholder trees; the real ones come from the Stylized Nature MegaKit in Phase 1.
  const treeCount = 60;
  const trees = new THREE.InstancedMesh(
    new THREE.ConeGeometry(2.2, 7, 5),
    new THREE.MeshStandardMaterial({ color: palette.foliageTint, flatShading: true }),
    treeCount,
  );
  trees.castShadow = true;
  const m = new THREE.Matrix4();
  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2 * 3.7;
    const r = 28 + ((i * 37) % 30);
    const y = 21 - (r - 18) * (30 / 52) + 3.5;
    m.makeTranslation(Math.cos(angle) * r, y, Math.sin(angle) * r);
    trees.setMatrixAt(i, m);
  }
  group.add(trees);

  return group;
}
