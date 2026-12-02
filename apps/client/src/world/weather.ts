import * as THREE from 'three';
import { createRng, type LightningStrike, type WeatherState } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/**
 * Weather you can see (Phase 9): rain streaks around the camera and
 * lightning (a jagged bolt down to the ground and a flash that lights the
 * sky). The sim's forecast says how hard it rains and where lightning
 * strikes; this draws it.
 */

/** The rain box around the camera: half-width and height, meters. */
const RAIN_BOX = { half: 26, height: 22 } as const;
const RAIN_STREAKS = 7000;
/** Fall speed (m/s) and streak length (m). */
const RAIN_FALL = 17;
const RAIN_STREAK = 0.75;
/** A bolt is drawn for this long, flickering; the flash fades a bit longer. */
const BOLT_SECONDS = 0.32;
const FLASH_SECONDS = 0.6;
/** Strikes further than this only flash the sky. */
const BOLT_RANGE = 1400;

const rainVertex = /* glsl */ `
  attribute vec3 seed;
  attribute float tip;
  uniform float uTime;
  uniform vec3 uCamera;
  uniform vec2 uWind;
  uniform float uHalf;
  uniform float uHeight;
  uniform float uFall;
  uniform float uStreak;
  varying float vTip;
  varying float vFade;
  #include <fog_pars_vertex>
  void main() {
    // Each streak wraps round a box that follows the camera, so it never runs out.
    float size = uHalf * 2.0;
    float y = mod(seed.y - uTime * uFall, uHeight);
    vec3 drift = vec3(uWind.x, 0.0, uWind.y) * (uHeight - y) / uFall;
    vec3 p = vec3(seed.x, 0.0, seed.z) + drift;
    p.x = mod(p.x - uCamera.x, size) - uHalf + uCamera.x;
    p.z = mod(p.z - uCamera.z, size) - uHalf + uCamera.z;
    p.y = uCamera.y - uHeight * 0.45 + y;
    // The tail trails up and upwind of the head.
    vec3 dir = normalize(vec3(-uWind.x, uFall, -uWind.y));
    p += dir * uStreak * tip;
    vTip = tip;
    vFade = 1.0 - smoothstep(uHalf * 0.55, uHalf, length(p.xz - uCamera.xz));
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const rainFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vTip;
  varying float vFade;
  #include <fog_pars_fragment>
  void main() {
    gl_FragColor = vec4(uColor, uOpacity * vFade * (1.0 - vTip * 0.7));
    #include <fog_fragment>
  }
`;

export function createWeatherView(scene: THREE.Scene, palette: Palette, heightAt: (x: number, z: number) => number) {
  const c = palette.weather;

  // Rain: two vertices per streak (head, tail), all on the GPU.
  const seeds = new Float32Array(RAIN_STREAKS * 2 * 3);
  const tips = new Float32Array(RAIN_STREAKS * 2);
  const rng = createRng(7071);
  for (let i = 0; i < RAIN_STREAKS; i++) {
    const x = rng.next() * RAIN_BOX.half * 2;
    const y = rng.next() * RAIN_BOX.height;
    const z = rng.next() * RAIN_BOX.half * 2;
    for (let e = 0; e < 2; e++) {
      seeds.set([x, y, z], (i * 2 + e) * 3);
      tips[i * 2 + e] = e;
    }
  }
  const rainGeometry = new THREE.BufferGeometry();
  rainGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_STREAKS * 2 * 3), 3));
  rainGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 3));
  rainGeometry.setAttribute('tip', new THREE.BufferAttribute(tips, 1));
  const rainUniforms = {
    uTime: { value: 0 },
    uCamera: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector2(1.2, 0.6) },
    uHalf: { value: RAIN_BOX.half },
    uHeight: { value: RAIN_BOX.height },
    uFall: { value: RAIN_FALL },
    uStreak: { value: RAIN_STREAK },
    uColor: { value: new THREE.Color(c.rain) },
    uOpacity: { value: 0.32 },
  };
  const rainMaterial = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: rainVertex,
    fragmentShader: rainFragment,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  Object.assign(rainMaterial.uniforms, rainUniforms);
  const rain = new THREE.LineSegments(rainGeometry, rainMaterial);
  rain.frustumCulled = false;
  rain.name = 'rain';
  rain.visible = false;
  scene.add(rain);

  // Lightning: a few live bolts, each a jagged line with a branch or two.
  const boltMaterial = new THREE.LineBasicMaterial({ color: c.bolt, fog: false, toneMapped: false });
  const bolts: { line: THREE.LineSegments; age: number }[] = [];
  const makeBolt = (strike: LightningStrike) => {
    const r = createRng(Math.floor(strike.ms));
    const ground = heightAt(strike.x, strike.z);
    const points: THREE.Vector3[] = [];
    const segment = (from: THREE.Vector3, to: THREE.Vector3, steps: number, jag: number) => {
      let prev = from.clone();
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const next = from.clone().lerp(to, t);
        if (k < steps) next.add(new THREE.Vector3((r.next() - 0.5) * jag, 0, (r.next() - 0.5) * jag));
        points.push(prev, next);
        prev = next;
      }
    };
    const top = new THREE.Vector3(strike.x + (r.next() - 0.5) * 60, ground + 420, strike.z + (r.next() - 0.5) * 60);
    const bottom = new THREE.Vector3(strike.x, ground, strike.z);
    segment(top, bottom, 22, 26);
    // Branches off the upper half.
    for (let b = 0; b < 2; b++) {
      const from = top.clone().lerp(bottom, 0.2 + r.next() * 0.4);
      const to = from.clone().add(new THREE.Vector3((r.next() - 0.5) * 140, -90 - r.next() * 80, (r.next() - 0.5) * 140));
      segment(from, to, 8, 18);
    }
    const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), boltMaterial);
    line.frustumCulled = false;
    scene.add(line);
    bolts.push({ line, age: 0 });
  };

  let flash = 0;
  let indoors = 0;

  return {
    /** 0..1: how bright the current lightning flash is (the sky reads this). */
    get flash() {
      return flash;
    },
    /**
     * @param shelter 0..1, how far the player is under a roof (rain stops there).
     * @param strikes Lightning that struck since the last frame.
     */
    update(weather: WeatherState, camera: THREE.Camera, dt: number, seconds: number, strikes: readonly LightningStrike[], shelter: number) {
      indoors = shelter;
      // Rain: more streaks the harder it rains, slanting more in the storm.
      const amount = weather.rain * (1 - indoors);
      rain.visible = amount > 0.01;
      if (rain.visible) {
        rainGeometry.setDrawRange(0, Math.floor(RAIN_STREAKS * amount) * 2);
        rainUniforms.uTime.value = seconds;
        rainUniforms.uCamera.value.copy(camera.position);
        rainUniforms.uWind.value.set(1 + weather.storm * 5, 0.5 + weather.storm * 2.5);
        rainUniforms.uOpacity.value = 0.22 + weather.rain * 0.16;
      }

      // Lightning.
      for (const s of strikes) {
        const d = Math.hypot(s.x - camera.position.x, s.z - camera.position.z);
        // Nearer strikes flash brighter; distant ones just glow in the clouds.
        flash = Math.max(flash, 1 - THREE.MathUtils.smoothstep(d, 200, 3000) * 0.75);
        if (d < BOLT_RANGE) makeBolt(s);
      }
      flash = Math.max(0, flash - dt / FLASH_SECONDS);
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i]!;
        b.age += dt;
        // Flicker: on, off, on again, fade.
        b.line.visible = !(b.age > 0.07 && b.age < 0.12);
        if (b.age > BOLT_SECONDS) {
          scene.remove(b.line);
          b.line.geometry.dispose();
          bolts.splice(i, 1);
        }
      }
    },
  };
}

export type WeatherView = ReturnType<typeof createWeatherView>;
