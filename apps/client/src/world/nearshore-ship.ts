import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NEARSHORE, type NearshorePose } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/**
 * The Nearshore (§2, Phase 7): a 300 m rescue ship crossing the sky on its
 * loop over the islands. Built from primitives (at this distance it's a
 * silhouette with lights): a long hull, a slowly turning ring habitat,
 * radiator wings, four engine nacelles, a lit docking bay underneath and
 * blinking navigation lights. Fog would erase it, so it fades into the sky
 * haze by its own distance instead, and past the camera's far plane it's
 * drawn closer and smaller (same direction, same size on screen).
 */

/** Past this distance the ship is drawn as a scaled-down proxy (the camera's far plane is 1500 m). */
const PROXY_DISTANCE = 1100;

type Part = 'hull' | 'plating' | 'dark' | 'accent' | 'engine' | 'windows' | 'bay';

export function createNearshoreShip(scene: THREE.Scene, palette: Palette) {
  const c = palette.nearshore;
  const L = NEARSHORE.length;
  const haze = { color: { value: new THREE.Color() }, amount: { value: 0 } };

  const materials = new Map<Part, THREE.MeshStandardMaterial>();
  const material = (part: Part) => {
    let m = materials.get(part);
    if (m) return m;
    const glow = part === 'engine' || part === 'windows' || part === 'bay';
    m = new THREE.MeshStandardMaterial({
      color: c[part],
      roughness: part === 'dark' ? 0.8 : 0.55,
      metalness: part === 'plating' || part === 'dark' ? 0.5 : 0.25,
      ...(glow ? { emissive: c[part], emissiveIntensity: part === 'engine' ? 3.5 : 1.6 } : {}),
      fog: false,
    });
    // Haze toward the sky by distance (the scene fog would hide it entirely).
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uHazeColor = haze.color;
      shader.uniforms.uHaze = haze.amount;
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform vec3 uHazeColor;\nuniform float uHaze;\nvoid main() {')
        .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, uHaze);');
    };
    materials.set(part, m);
    return m;
  };

  // Parts are built nose toward −z (the yaw convention), +y up, and merged per material.
  const parts = new Map<Part, THREE.BufferGeometry[]>();
  const add = (part: Part, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(sx, sy, sz),
    );
    const list = parts.get(part) ?? [];
    list.push(geometry.applyMatrix4(m));
    parts.set(part, list);
  };

  // Hull: a lathed body along z, a little flattened; stern at +z, nose at −z.
  const profile: THREE.Vector2[] = [];
  const hullR = 24;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40; // 0 = stern, 1 = nose
    let r: number;
    if (t < 0.06) r = THREE.MathUtils.lerp(17, hullR, t / 0.06);
    else if (t < 0.68) r = hullR;
    else r = hullR * Math.sqrt(Math.max(0, 1 - ((t - 0.68) / 0.32) ** 2)) + 1.5 * (1 - t);
    profile.push(new THREE.Vector2(Math.max(0.5, r), (t - 0.5) * L));
  }
  // Lathe runs along +y; −π/2 about x turns +y into −z (the nose).
  add('hull', new THREE.LatheGeometry(profile, 40), 0, 0, 0, -Math.PI / 2, 0, 0, 1, 0.72, 1);
  // Plating bands and a dark keel.
  for (const z of [-60, -10, 40, 95]) add('plating', new THREE.CylinderGeometry(hullR + 0.6, hullR + 0.6, 6, 40, 1, true), 0, 0, z, Math.PI / 2, 0, 0, 1, 1, 0.72);
  add('dark', new THREE.BoxGeometry(14, 8, L * 0.62), 0, -hullR * 0.72 + 1, 12);
  // Rows of lit windows along both flanks.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      add('windows', new THREE.BoxGeometry(0.6, 1.1, L * 0.5), side * (hullR - 1.5 - k * 0.8), 4 - k * 3.2, -10);
    }
  }

  // Bridge superstructure forward on top, with its window band.
  add('plating', new THREE.BoxGeometry(22, 9, 34), 0, hullR * 0.72 + 3.5, -78);
  add('hull', new THREE.BoxGeometry(16, 7, 24), 0, hullR * 0.72 + 11, -82);
  add('windows', new THREE.BoxGeometry(16.4, 1.4, 2), 0, hullR * 0.72 + 12, -94);
  add('dark', new THREE.CylinderGeometry(0.6, 0.6, 22, 8), 0, hullR * 0.72 + 25, -78);
  add('plating', new THREE.CylinderGeometry(5, 1, 2, 20, 1, true), 9, hullR * 0.72 + 16, -70, 0, 0, 0.5);

  // Radiator wings aft, swept and drooping a little; port/starboard lights at their tips.
  for (const side of [-1, 1]) {
    add('plating', new THREE.BoxGeometry(110, 1.2, 34), side * (hullR + 55), -4, 80, 0, side * 0.12, side * -0.08);
    for (let k = 0; k < 6; k++) add('dark', new THREE.BoxGeometry(100, 1.4, 1.2), side * (hullR + 55), -4, 66 + k * 5.6, 0, side * 0.12, side * -0.08);
  }

  // Engines: four nacelles round the stern on pylons, glowing nozzles.
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
    const x = sx * 34;
    const y = sy * 15;
    add('plating', new THREE.CylinderGeometry(9, 10, 56, 24), x, y, 126, Math.PI / 2);
    add('accent', new THREE.CylinderGeometry(10.3, 10.3, 3, 24, 1, true), x, y, 104, Math.PI / 2);
    add('dark', new THREE.CylinderGeometry(7, 9.5, 8, 24, 1, true), x, y, 157, Math.PI / 2);
    add('engine', new THREE.CircleGeometry(6.8, 24), x, y, 156);
    add('plating', new THREE.BoxGeometry(Math.abs(x) - 12, 4, 26), sx * (Math.abs(x) / 2 + 6), y * 0.6, 120, 0, 0, sy * sx * 0.35);
  }
  add('engine', new THREE.CircleGeometry(12, 32), 0, 0, L / 2 + 0.2);

  // The docking bay under the hull (ship frame +z forward → model −z).
  const bay = NEARSHORE.bay;
  add('bay', new THREE.PlaneGeometry(16, 22), bay.x, bay.y + 0.2, -bay.z, Math.PI / 2);
  add('dark', new THREE.BoxGeometry(20, 4, 26), bay.x, bay.y + 2.4, -bay.z);
  for (const sx of [-1, 1]) add('accent', new THREE.BoxGeometry(1.2, 1.2, 26), bay.x + sx * 9.5, bay.y + 0.4, -bay.z);

  const ship = new THREE.Group();
  ship.name = 'nearshore';
  for (const [part, list] of parts) {
    const merged = mergeGeometries(list, false);
    if (!merged) throw new Error(`could not merge Nearshore ${part}`);
    const mesh = new THREE.Mesh(merged, material(part));
    mesh.frustumCulled = false;
    ship.add(mesh);
  }

  // The ring habitat amidships, on four spokes; it turns slowly.
  const ring = new THREE.Group();
  ring.position.set(0, 0, 30);
  const ringParts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(72, 5.5, 14, 96)];
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const spoke = new THREE.CylinderGeometry(1.6, 1.6, 72 - hullR, 10);
    spoke.translate(0, hullR + (72 - hullR) / 2, 0);
    spoke.rotateZ(a);
    ringParts.push(spoke);
  }
  const ringMesh = new THREE.Mesh(mergeGeometries(ringParts, false)!, material('plating'));
  const ringWindows = new THREE.Mesh(new THREE.TorusGeometry(72, 5.7, 4, 96, Math.PI * 2), material('windows'));
  ringWindows.scale.set(1, 1, 0.12);
  ring.add(ringMesh, ringWindows);
  ship.add(ring);

  // Navigation lights: red to port, green-teal to starboard, white strobes on top and tail.
  const lamp = (color: string, radius: number) => {
    const m = new THREE.MeshBasicMaterial({ color, fog: false, toneMapped: false });
    return new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8), m);
  };
  const port = lamp(c.port, 1.6);
  port.position.set(-(hullR + 110), -9, 82);
  const starboard = lamp(c.starboard, 1.6);
  starboard.position.set(hullR + 110, -9, 82);
  const strobes = [lamp(c.strobe, 1.3), lamp(c.strobe, 1.3), lamp(c.strobe, 1.3)];
  strobes[0]!.position.set(0, hullR * 0.72 + 36, -78);
  strobes[1]!.position.set(0, 0, L / 2 + 8);
  strobes[2]!.position.set(0, -hullR * 0.72 - 3, -60);
  ship.add(port, starboard, ...strobes);

  const holder = new THREE.Group();
  holder.add(ship);
  holder.rotation.order = 'YXZ';
  scene.add(holder);

  const world = new THREE.Vector3();
  const toShip = new THREE.Vector3();

  return {
    group: holder,
    /** Where the ship really is this frame (before the distance proxy). */
    position: world,
    /**
     * Places the ship at its pose and fades it into the sky haze.
     * `seconds` drives the ring and the lights; `murk` (0..1) is extra haze from the weather.
     */
    update(pose: NearshorePose, camera: THREE.Camera, hazeColor: THREE.Color, seconds: number, murk = 0) {
      world.set(pose.x, pose.y, pose.z);
      holder.rotation.set(0, pose.yaw, pose.roll);
      toShip.copy(world).sub(camera.position);
      const distance = toShip.length();
      if (distance > PROXY_DISTANCE) {
        holder.position.copy(camera.position).addScaledVector(toShip, PROXY_DISTANCE / distance);
        holder.scale.setScalar(PROXY_DISTANCE / distance);
      } else {
        holder.position.copy(world);
        holder.scale.setScalar(1);
      }
      haze.color.value.copy(hazeColor);
      haze.amount.value = Math.max(THREE.MathUtils.smoothstep(distance, 300, 3200) * 0.7, murk);
      ring.rotation.z = seconds * 0.05;
      const blink = (period: number, offset: number) => ((seconds + offset) % period) < 0.12;
      strobes.forEach((s, i) => (s.visible = blink(1.6, i * 0.25)));
      port.visible = starboard.visible = (seconds % 2.4) < 1.6;
    },
  };
}

export type NearshoreShip = ReturnType<typeof createNearshoreShip>;
