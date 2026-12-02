import * as THREE from 'three';
import { SEA_LEVEL, smoothstep, type SkyState } from '@nearshore/sim';
import type { LightingKey, Palette } from '../theme/palette.ts';

/** Half-size of the sun's shadow box around the player, in meters. */
const SHADOW_RANGE = 55;

interface BlendedKey {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  fogNear: number;
  fogFar: number;
  light: THREE.Color;
  lightIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
}

function toBlended(k: LightingKey): BlendedKey {
  return {
    skyTop: new THREE.Color(k.skyTop),
    skyHorizon: new THREE.Color(k.skyHorizon),
    fogNear: k.fogNear,
    fogFar: k.fogFar,
    light: new THREE.Color(k.light),
    lightIntensity: k.lightIntensity,
    hemiSky: new THREE.Color(k.hemiSky),
    hemiGround: new THREE.Color(k.hemiGround),
    hemiIntensity: k.hemiIntensity,
  };
}

function lerpKey(out: BlendedKey, a: BlendedKey, b: BlendedKey, t: number): BlendedKey {
  out.skyTop.lerpColors(a.skyTop, b.skyTop, t);
  out.skyHorizon.lerpColors(a.skyHorizon, b.skyHorizon, t);
  out.fogNear = THREE.MathUtils.lerp(a.fogNear, b.fogNear, t);
  out.fogFar = THREE.MathUtils.lerp(a.fogFar, b.fogFar, t);
  out.light.lerpColors(a.light, b.light, t);
  out.lightIntensity = THREE.MathUtils.lerp(a.lightIntensity, b.lightIntensity, t);
  out.hemiSky.lerpColors(a.hemiSky, b.hemiSky, t);
  out.hemiGround.lerpColors(a.hemiGround, b.hemiGround, t);
  out.hemiIntensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, t);
  return out;
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunVis;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform float uMoonVis;
  uniform vec3 uStarColor;
  uniform float uStars;
  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uTop, pow(h, 0.55));

    float sd = dot(d, uSunDir);
    col += uSunColor * (smoothstep(0.9986, 0.9992, sd) * 3.0 + pow(max(sd, 0.0), 48.0) * 0.3) * uSunVis;

    float md = dot(d, uMoonDir);
    col += uMoonColor * smoothstep(0.9991, 0.9995, md) * uMoonVis;

    vec3 cell = floor(d * 240.0);
    float s = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    col += uStarColor * step(0.9972, s) * uStars * smoothstep(0.02, 0.3, d.y);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Sky dome, sun/moon light, hemisphere light and fog, all driven by a
 * `SkyState` from the sim and colors from the palette.
 */
export function createSky(scene: THREE.Scene, palette: Palette) {
  const keys = {
    dawn: toBlended(palette.lighting.dawn),
    day: toBlended(palette.lighting.day),
    dusk: toBlended(palette.lighting.dusk),
    night: toBlended(palette.lighting.night),
    collapse: toBlended(palette.lighting.collapse),
  };
  const current = toBlended(palette.lighting.day);
  const scratch = toBlended(palette.lighting.day);
  const underwaterColor = new THREE.Color(palette.water.underwater);

  const uniforms = {
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(palette.sunDisc) },
    uSunVis: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonColor: { value: new THREE.Color(palette.moonDisc) },
    uMoonVis: { value: 0 },
    uStarColor: { value: new THREE.Color(palette.stars) },
    uStars: { value: 0 },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  dome.name = 'sky';
  scene.add(dome);

  const fog = new THREE.Fog(current.skyHorizon, current.fogNear, current.fogFar);
  scene.fog = fog;
  scene.background = fog.color;

  const hemi = new THREE.HemisphereLight();
  scene.add(hemi);

  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.04;
  Object.assign(light.shadow.camera, {
    left: -SHADOW_RANGE,
    right: SHADOW_RANGE,
    top: SHADOW_RANGE,
    bottom: -SHADOW_RANGE,
    near: 1,
    far: 400,
  });
  light.shadow.camera.updateProjectionMatrix();
  // Shadow-only proxies (e.g. near trees) live on layer 1, which the main camera skips.
  light.shadow.camera.layers.enable(1);
  scene.add(light, light.target);

  const lightDir = new THREE.Vector3();
  /** Current sky and light, for materials that shade themselves (the sea). */
  const lighting = {
    skyTop: uniforms.uTop.value,
    skyHorizon: uniforms.uHorizon.value,
    lightDir,
    lightColor: new THREE.Color(),
    ambient: new THREE.Color(),
  };

  return {
    light,
    lighting,
    /**
     * @param focus Where the player is: the dome and shadow box follow it.
     * @param camera Used for the underwater check and to center the dome.
     */
    update(state: SkyState, camera: THREE.Camera, focus: THREE.Vector3) {
      const sunY = state.sunDir.y;
      const twilightKey = state.morning ? keys.dawn : keys.dusk;
      lerpKey(scratch, keys.night, twilightKey, smoothstep(-0.25, -0.02, sunY));
      lerpKey(current, scratch, keys.day, smoothstep(0.05, 0.3, sunY));
      if (state.collapse > 0) lerpKey(current, current, keys.collapse, state.collapse);

      uniforms.uTop.value.copy(current.skyTop);
      uniforms.uHorizon.value.copy(current.skyHorizon);
      uniforms.uSunDir.value.set(state.sunDir.x, state.sunDir.y, state.sunDir.z);
      uniforms.uMoonDir.value.set(state.moonDir.x, state.moonDir.y, state.moonDir.z);
      uniforms.uSunVis.value = smoothstep(-0.05, 0.02, sunY) * (1 - state.collapse * 0.8);
      uniforms.uMoonVis.value = smoothstep(-0.05, 0.05, state.moonDir.y);
      uniforms.uStars.value = (1 - state.daylight) * smoothstep(-0.05, -0.2, sunY) * (1 - state.collapse * 0.7);

      hemi.color.copy(current.hemiSky);
      hemi.groundColor.copy(current.hemiGround);
      hemi.intensity = current.hemiIntensity;

      // One directional light: the sun by day, the moon by night. It fades out
      // around the horizon crossing so the switch is invisible.
      const sunUp = sunY > 0;
      const dir = sunUp ? state.sunDir : state.moonDir;
      const fade = sunUp ? smoothstep(0, 0.08, sunY) : smoothstep(0.02, 0.12, state.moonDir.y);
      lightDir.set(dir.x, dir.y, dir.z);
      light.color.copy(current.light);
      light.intensity = current.lightIntensity * fade;
      light.visible = light.intensity > 0.001;
      lighting.lightColor.copy(light.color).multiplyScalar(light.intensity);
      lighting.ambient.copy(hemi.color).multiplyScalar(hemi.intensity);

      // Shadow box follows the player, snapped to whole meters to limit shimmer.
      light.target.position.set(Math.round(focus.x), Math.round(focus.y), Math.round(focus.z));
      light.position.copy(light.target.position).addScaledVector(lightDir, 200);

      dome.position.copy(camera.position);

      const underwater = camera.position.y < SEA_LEVEL;
      if (underwater) {
        fog.color.copy(underwaterColor);
        fog.near = 0;
        fog.far = palette.water.underwaterFar;
      } else {
        fog.color.copy(current.skyHorizon);
        fog.near = current.fogNear;
        fog.far = current.fogFar;
      }
      dome.visible = !underwater;
    },
  };
}
