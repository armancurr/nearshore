import * as THREE from 'three';
import { SEA_LEVEL, type Archipelago, type Terrain } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import { BEACH_GRASS_START } from './coastal-surface.ts';

const MAX_PRINTS = 32;
const STEP_DISTANCE = 0.58;

/** Match the split of the high-resolution terrain mesh under the player. */
function triangleHeight(terrain: Terrain, x: number, z: number): number {
  const n = terrain.params.resolution;
  const sx = (x - terrain.originX) / terrain.cellSize;
  const sz = (z - terrain.originZ) / terrain.cellSize;
  const ix = Math.floor(sx);
  const iz = Math.floor(sz);
  if (ix < 0 || iz < 0 || ix >= n - 1 || iz >= n - 1) return terrain.heightAt(x, z);
  const index = iz * n + ix;
  const h = terrain.heights;
  const fx = sx - ix;
  const fz = sz - iz;
  const a = h[index]!;
  const b = h[index + 1]!;
  const d = h[index + n]!;
  const e = h[index + n + 1]!;
  return fx + fz <= 1
    ? a + (b - a) * fx + (d - a) * fz
    : e + (d - e) * (1 - fx) + (b - e) * (1 - fz);
}

export function createFootprints(archipelago: Archipelago, palette: Palette) {
  const positions = new THREE.BufferAttribute(new Float32Array(MAX_PRINTS * 12), 3).setUsage(THREE.DynamicDrawUsage);
  const stamps = new THREE.BufferAttribute(new Float32Array(MAX_PRINTS * 4).fill(-100), 1).setUsage(THREE.DynamicDrawUsage);
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < MAX_PRINTS; i++) {
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    const o = i * 4;
    indices.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aStamp', stamps);
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);

  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 },
    uInk: { value: new THREE.Color(palette.terrain.sand.dark).multiplyScalar(0.38) },
  }]);
  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      attribute float aStamp;
      varying vec2 vUv;
      varying float vStamp;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vStamp = aStamp;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uInk;
      varying vec2 vUv;
      varying float vStamp;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = vUv - 0.5;
        float toe = length((p - vec2(0.01, 0.17)) * vec2(2.3, 3.35));
        float heel = length((p - vec2(-0.06, -0.22)) * vec2(3.0, 4.9));
        float sole = 1.0 - smoothstep(0.78, 1.0, min(toe, heel));
        float tread = mix(0.62, 1.0, smoothstep(0.18, 0.58, fract(vUv.y * 13.0 + abs(p.x) * 1.2)));
        float fade = 1.0 - smoothstep(9.0, 23.0, uTime - vStamp);
        float opacity = sole * tread * fade * 0.58;
        if (opacity < 0.01) discard;
        gl_FragColor = vec4(uInk, opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sand-footprints';
  mesh.frustumCulled = false;
  let next = 0;
  let count = 0;
  let side = 1;
  const last = new THREE.Vector2(Infinity, Infinity);

  return {
    mesh,
    update(feet: THREE.Vector3, yaw: number, movingOnFoot: boolean, seconds: number) {
      uniforms.uTime!.value = seconds;
      if (!movingOnFoot) {
        last.set(feet.x, feet.z);
        return;
      }
      const distance = Math.hypot(feet.x - last.x, feet.z - last.y);
      if (distance < STEP_DISTANCE) return;
      last.set(feet.x, feet.z);
      if (distance > 2.3) return;
      const terrain = archipelago.islandAt(feet.x, feet.z)?.terrain;
      if (!terrain) return;
      const ground = terrain.heightAt(feet.x, feet.z);
      if (ground < SEA_LEVEL + 0.07 || ground > SEA_LEVEL + BEACH_GRASS_START - 0.45 ||
        Math.abs(feet.y - ground) > 0.12 || terrain.slopeAt(feet.x, feet.z) > 20) return;

      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const base = next * 4;
      for (let j = 0; j < 4; j++) {
        const lateral = side * 0.105 + (j % 2 ? 0.084 : -0.084);
        const longitudinal = j < 2 ? 0.165 : -0.165;
        const x = feet.x + cos * lateral + sin * longitudinal;
        const z = feet.z - sin * lateral + cos * longitudinal;
        positions.setXYZ(base + j, x, triangleHeight(terrain, x, z) + 0.024, z);
        stamps.setX(base + j, seconds);
      }
      positions.addUpdateRange(base * 3, 12);
      stamps.addUpdateRange(base, 4);
      positions.needsUpdate = true;
      stamps.needsUpdate = true;
      count = Math.min(MAX_PRINTS, count + 1);
      geometry.setDrawRange(0, count * 6);
      next = (next + 1) % MAX_PRINTS;
      side *= -1;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
