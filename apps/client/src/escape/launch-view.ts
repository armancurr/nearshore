import * as THREE from 'three';
import { NEARSHORE, type NearshorePose, type Terrain } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ViewLighting } from '../player/viewmodel.ts';
import type { EscapeSite } from '../world/site-kit.ts';

const SMOKE_MAX = 700;
/** Docking: seconds the vehicle takes to rise into the bay, and how far below it starts. */
const DOCK_RISE = 5;
const DOCK_FROM = 90;
/** Where the docking shot is filmed from, in the Nearshore's model frame (nose −z). */
const DOCK_CAMERA = new THREE.Vector3(58, NEARSHORE.bay.y - 38, -NEARSHORE.bay.z + 46);

/**
 * The launch, seen from the site (§5.3 "visible launches"): the camera leaves
 * the player, the engine lights in the last seconds of the countdown, smoke
 * or steam rolls off the pad, and the vehicle climbs out (the site moves it,
 * see `EscapeSite.animate`). Each site sets the look in `site.launch`.
 * Purely visual: the sim decides when the countdown ends.
 */
export function createLaunchView(scene: THREE.Scene, site: EscapeSite, terrain: Pick<Terrain, 'heightAt'>, palette: Palette) {
  const s = palette.station;
  const style = site.launch;

  // Flame: two open cones hanging from the nozzle, additive.
  const flame = new THREE.Group();
  flame.position.copy(site.nozzle);
  const cone = (radius: number, length: number, color: string, opacity: number) => {
    const geometry = new THREE.ConeGeometry(radius, length, 24, 1, true);
    geometry.rotateX(Math.PI); // apex down
    geometry.translate(0, -length / 2, 0);
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    return new THREE.Mesh(geometry, material);
  };
  const outer = cone(1.0, 7, s.flame, 0.75);
  const core = cone(0.55, 3.8, s.flameCore, 0.95);
  flame.add(outer, core);
  const glow = new THREE.PointLight(s.flame, 0, 70, 1.6);
  glow.position.y = -1.5;
  flame.add(glow);
  flame.visible = false;
  site.vehicle.add(flame);

  // Smoke: soft round points, simulated on the CPU.
  const positions = new Float32Array(SMOKE_MAX * 3);
  const sizes = new Float32Array(SMOKE_MAX);
  const alphas = new Float32Array(SMOKE_MAX);
  const heats = new Float32Array(SMOKE_MAX);
  const vel = new Float32Array(SMOKE_MAX * 3);
  const age = new Float32Array(SMOKE_MAX).fill(Infinity);
  const life = new Float32Array(SMOKE_MAX).fill(1);
  const size0 = new Float32Array(SMOKE_MAX);
  let nextSlot = 0;
  let spawnDebt = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aHeat', new THREE.BufferAttribute(heats, 1).setUsage(THREE.DynamicDrawUsage));
  const uniforms = {
    uScale: { value: 500 },
    uSmoke: { value: new THREE.Color(style.smoke === 'steam' ? s.steam : s.smoke) },
    uFlame: { value: new THREE.Color(s.flame) },
    uLit: { value: new THREE.Color(1, 1, 1) },
  };
  const smokeMaterial = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aHeat;
      uniform float uScale;
      varying float vAlpha;
      varying float vHeat;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uScale / max(-mv.z, 0.5);
        vAlpha = aAlpha;
        vHeat = aHeat;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSmoke;
      uniform vec3 uFlame;
      uniform vec3 uLit;
      varying float vAlpha;
      varying float vHeat;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = dot(p, p);
        if (d > 1.0) discard;
        float soft = (1.0 - d) * (1.0 - d);
        // Fake self-shadow: darker toward the bottom of each puff.
        float shade = 0.75 + 0.25 * (1.0 - gl_PointCoord.y);
        vec3 color = mix(uSmoke * uLit * shade, uFlame * 1.6, vHeat);
        gl_FragColor = vec4(color, soft * vAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const smoke = new THREE.Points(geometry, smokeMaterial);
  smoke.frustumCulled = false;
  smoke.visible = false;
  scene.add(smoke);

  const nozzleWorld = new THREE.Vector3();
  const padY = site.center.y + 0.3;
  const spawn = (heavy: boolean) => {
    const i = nextSlot;
    nextSlot = (nextSlot + 1) % SMOKE_MAX;
    const a = Math.random() * Math.PI * 2;
    const nearPad = nozzleWorld.y - padY < 6;
    let x = nozzleWorld.x;
    let y = nozzleWorld.y;
    let z = nozzleWorld.z;
    let vx: number;
    let vy: number;
    let vz: number;
    if (nearPad) {
      // Exhaust hits the pad and rolls outward.
      const out = (heavy ? 9 : 2.5) * (0.6 + Math.random() * 0.8);
      x += Math.cos(a) * 1.2;
      z += Math.sin(a) * 1.2;
      y = padY + 0.9 + Math.random() * 0.9;
      vx = Math.cos(a) * out;
      vz = Math.sin(a) * out;
      vy = Math.random() * 1.5;
    } else {
      // A column trailing the rocket.
      x += (Math.random() - 0.5) * 1.2;
      z += (Math.random() - 0.5) * 1.2;
      vx = Math.cos(a) * 1.5;
      vz = Math.sin(a) * 1.5;
      vy = -10 - Math.random() * 6;
    }
    positions.set([x, y, z], i * 3);
    vel.set([vx, vy, vz], i * 3);
    age[i] = 0;
    life[i] = heavy ? 4 + Math.random() * 3 : 2.5 + Math.random() * 1.5;
    size0[i] = heavy ? 1.6 + Math.random() * 1.4 : 0.6 + Math.random() * 0.5;
  };

  const stepSmoke = (dt: number, rate: number, heavy: boolean) => {
    spawnDebt += rate * dt;
    while (spawnDebt >= 1) {
      spawn(heavy);
      spawnDebt -= 1;
    }
    const drag = Math.exp(-1.4 * dt);
    for (let i = 0; i < SMOKE_MAX; i++) {
      age[i]! += dt;
      const t = age[i]! / life[i]!;
      if (t >= 1) {
        alphas[i] = 0;
        continue;
      }
      const j = i * 3;
      vel[j]! *= drag;
      vel[j + 2]! *= drag;
      vel[j + 1] = vel[j + 1]! * drag + 0.9 * dt; // buoyant
      positions[j]! += vel[j]! * dt;
      positions[j + 1]! += vel[j + 1]! * dt;
      positions[j + 2]! += vel[j + 2]! * dt;
      const ground = terrain.heightAt(positions[j]!, positions[j + 2]!) + 0.3;
      if (positions[j + 1]! < ground) {
        positions[j + 1] = ground;
        vel[j + 1] = Math.abs(vel[j + 1]!) * 0.15;
      }
      sizes[i] = size0[i]! * (1 + age[i]! * 0.9);
      alphas[i] = Math.min(1, age[i]! / 0.15) * (1 - t) ** 1.5 * 0.42;
      heats[i] = Math.max(0, 1 - age[i]! / 0.35) * (heavy ? 1 : 0);
    }
    for (const name of ['position', 'aSize', 'aAlpha', 'aHeat']) geometry.getAttribute(name).needsUpdate = true;
  };

  const shipFrame = new THREE.Matrix4();
  const shipPos = new THREE.Vector3();
  const shipRot = new THREE.Quaternion();
  const shipEuler = new THREE.Euler();
  const unit = new THREE.Vector3(1, 1, 1);
  const bayWorld = new THREE.Vector3();
  const target = new THREE.Vector3();
  const local = new THREE.Vector3();
  const cameraPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  let active = false;

  return {
    /**
     * The last act: the vehicle rises into the Nearshore's docking bay,
     * filmed from beside the ship. `t` is seconds since the cut.
     */
    dock(t: number, pose: NearshorePose, camera: THREE.PerspectiveCamera) {
      shipFrame.compose(
        shipPos.set(pose.x, pose.y, pose.z),
        shipRot.setFromEuler(shipEuler.set(0, pose.yaw, pose.roll, 'YXZ')),
        unit,
      );
      bayWorld.set(NEARSHORE.bay.x, NEARSHORE.bay.y, -NEARSHORE.bay.z).applyMatrix4(shipFrame);
      const u = THREE.MathUtils.clamp(t / DOCK_RISE, 0, 1);
      const ease = 1 - (1 - u) ** 3;
      // The vehicle's focus point (its middle) travels up into the bay.
      target.copy(bayWorld);
      target.y -= DOCK_FROM * (1 - ease) + 4;
      site.group.updateMatrixWorld(true);
      site.vehicle.position.copy(site.group.worldToLocal(local.copy(target))).sub(style.focus);
      site.vehicle.rotation.set(0, 0, 0);
      site.vehicle.updateMatrixWorld(true);
      flame.scale.setScalar(style.flame * (0.5 - 0.4 * u));
      flame.visible = style.flame > 0 && u < 1;
      glow.intensity = 0;
      stepSmoke(1 / 60, 0, false);
      camera.position.copy(DOCK_CAMERA).applyMatrix4(shipFrame);
      lookAt.copy(bayWorld).lerp(target, 0.5);
      camera.up.set(0, 1, 0);
      camera.lookAt(lookAt);
    },

    /** Starts the sequence: the camera moves to the pad. */
    begin() {
      active = true;
      smoke.visible = true;
      cameraPos.copy(style.camera).applyMatrix4(site.group.matrixWorld);
      cameraPos.y = Math.max(cameraPos.y, terrain.heightAt(cameraPos.x, cameraPos.z) + 1.7);
    },

    get active() {
      return active;
    },

    /**
     * `toLiftoff`: seconds until liftoff (negative once climbing). Drives the
     * flame, smoke, rocket and camera.
     */
    update(dt: number, toLiftoff: number, camera: THREE.PerspectiveCamera, lighting: ViewLighting, height: number) {
      if (!active) return;
      const climbing = Math.max(0, -toLiftoff);
      site.vehicle.updateMatrixWorld(true);

      // Engine: lights `ignitionLead` seconds out, full thrust at liftoff.
      const lead = style.ignitionLead;
      const thrust = lead > 0 ? THREE.MathUtils.clamp((lead - toLiftoff) / lead, 0, 1) : 0;
      flame.visible = style.flame > 0 && thrust > 0;
      const flicker = 0.9 + Math.random() * 0.2;
      const size = style.flame;
      flame.scale.set(size * (0.6 + 0.4 * thrust), size * (0.3 + 0.7 * thrust + climbing * 0.08) * flicker, size * (0.6 + 0.4 * thrust));
      glow.intensity = style.flame > 0 ? thrust * 900 * size * flicker : 0;

      nozzleWorld.copy(site.nozzle).applyMatrix4(site.vehicle.matrixWorld);
      const venting = toLiftoff < lead + 4;
      const rate = style.smoke === 'none' ? 0 : (thrust > 0 ? 50 + 60 * thrust : venting && lead > 0 ? 10 : 0) * (style.smoke === 'steam' ? 0.8 : 1);
      stepSmoke(dt, rate, thrust > 0 && style.smoke === 'exhaust');

      uniforms.uLit.value.copy(lighting.lightColor).multiplyScalar(0.35).add(lighting.ambient);
      uniforms.uScale.value = (height * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);

      // Camera: at the site, following the vehicle as it climbs, shaking with the thrust.
      lookAt.copy(style.focus).applyMatrix4(site.vehicle.matrixWorld);
      lookAt.y = Math.max(lookAt.y, site.center.y + style.minLookY);
      const shake = thrust * Math.max(0, 1 - climbing / 8) * style.shake;
      camera.position.set(
        cameraPos.x + (Math.random() - 0.5) * shake,
        cameraPos.y + (Math.random() - 0.5) * shake,
        cameraPos.z + (Math.random() - 0.5) * shake,
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(lookAt);
    },
  };
}

export type LaunchView = ReturnType<typeof createLaunchView>;
