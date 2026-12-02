import * as THREE from 'three';
import type { Terrain } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import type { ViewLighting } from '../player/viewmodel.ts';
import type { StationSite } from '../world/station.ts';

/** Seconds before liftoff the engine lights. */
const IGNITION_LEAD = 3;
/** Liftoff acceleration, m/s². */
const ASCENT_ACCEL = 4.5;
const SMOKE_MAX = 700;
/** Where the camera watches from, in the station's local frame (+z = toward the trail). */
const CAMERA_LOCAL = new THREE.Vector3(7, 1.7, 9.5);

/**
 * The launch, seen from the pad (§5.3 "visible launches"): the camera leaves
 * the player, the engine lights in the last seconds of the countdown, smoke
 * rolls off the pad, and the rocket climbs out. Purely visual: the sim
 * decides when the countdown ends.
 */
export function createLaunchView(scene: THREE.Scene, site: StationSite, terrain: Pick<Terrain, 'heightAt'>, palette: Palette) {
  const s = palette.station;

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
  site.rocket.add(flame);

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
    uSmoke: { value: new THREE.Color(s.smoke) },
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

  const cameraPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const rocketWorld = new THREE.Vector3();
  let active = false;
  let ascent = 0;

  return {
    /** Starts the sequence: the camera moves to the pad. */
    begin() {
      active = true;
      smoke.visible = true;
      cameraPos.copy(CAMERA_LOCAL).applyMatrix4(site.group.matrixWorld);
      cameraPos.y = Math.max(cameraPos.y, terrain.heightAt(cameraPos.x, cameraPos.z) + 1.7);
    },

    get active() {
      return active;
    },

    /** Height the rocket has climbed, in meters. */
    get ascent() {
      return ascent;
    },

    /**
     * `toLiftoff`: seconds until liftoff (negative once climbing). Drives the
     * flame, smoke, rocket and camera.
     */
    update(dt: number, toLiftoff: number, camera: THREE.PerspectiveCamera, lighting: ViewLighting, height: number) {
      if (!active) return;
      const climbing = Math.max(0, -toLiftoff);
      ascent = 0.5 * ASCENT_ACCEL * climbing * climbing;
      site.rocket.position.y = ascent;
      site.rocket.updateMatrixWorld(true);

      // Engine: lights IGNITION_LEAD seconds out, full thrust at liftoff.
      const thrust = THREE.MathUtils.clamp((IGNITION_LEAD - toLiftoff) / IGNITION_LEAD, 0, 1);
      flame.visible = thrust > 0;
      const flicker = 0.9 + Math.random() * 0.2;
      flame.scale.set(0.6 + 0.4 * thrust, (0.3 + 0.7 * thrust + climbing * 0.08) * flicker, 0.6 + 0.4 * thrust);
      glow.intensity = thrust * 900 * flicker;

      nozzleWorld.copy(site.nozzle).applyMatrix4(site.rocket.matrixWorld);
      const venting = toLiftoff < IGNITION_LEAD + 4;
      stepSmoke(dt, thrust > 0 ? 50 + 60 * thrust : venting ? 10 : 0, thrust > 0);

      uniforms.uLit.value.copy(lighting.lightColor).multiplyScalar(0.35).add(lighting.ambient);
      uniforms.uScale.value = (height * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);

      // Camera: on the pad, looking up at the rocket as it climbs, shaking with the thrust.
      rocketWorld.set(0, 7, 0).applyMatrix4(site.rocket.matrixWorld);
      lookAt.copy(rocketWorld);
      const shake = thrust * Math.max(0, 1 - climbing / 8) * 0.06;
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
