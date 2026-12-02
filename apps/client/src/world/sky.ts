import * as THREE from 'three';
import { smoothstep, type SkyState, type WeatherState } from '@nearshore/sim';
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
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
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
    cloudLit: new THREE.Color(k.cloudLit),
    cloudShade: new THREE.Color(k.cloudShade),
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
  out.cloudLit.lerpColors(a.cloudLit, b.cloudLit, t);
  out.cloudShade.lerpColors(a.cloudShade, b.cloudShade, t);
  return out;
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    // Camera translation is irrelevant to the sky, including the ocean's mirrored camera.
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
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
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform float uCloudCover;
  uniform vec2 uCloudDrift;
  uniform float uShaftDensity;
  uniform float uImmersion;
  uniform vec3 uUnderwater;
  varying vec3 vDir;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
  }
  float cloudFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * valueNoise(p);
      p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1;
      a *= 0.5;
    }
    return v;
  }
  float lowerCloud(vec2 uv) {
    float broad = valueNoise(uv * 0.39 + vec2(13.8, 5.4));
    return cloudFbm(uv * (0.88 + broad * 0.22)) + (broad - 0.5) * 0.17;
  }
  vec2 cloudPlane(vec3 dir) {
    return dir.xz / (max(dir.y, 0.0) + 0.08) * 0.9 + uCloudDrift;
  }

  // Sample cloud gaps along the angular ray towards the light. The small
  // angular neighborhood matters most, like forward scattering in mist.
  float cloudShaft(vec3 d, vec3 source, float threshold) {
    float alignment = dot(d, source);
    if (alignment < 0.72 || source.y <= 0.0) return 0.0;
    float visibility = 0.0;
    for (int i = 0; i < 5; i++) {
      float stepAlong = 0.18 + float(i) * 0.14;
      vec3 path = normalize(mix(d, source, stepAlong));
      float cloud = lowerCloud(cloudPlane(path));
      visibility += (1.0 - smoothstep(threshold - 0.1, threshold + 0.12, cloud)) * (1.0 - stepAlong);
    }
    float localGap = 1.0 - smoothstep(threshold - 0.1, threshold + 0.12, lowerCloud(cloudPlane(d)));
    float contrast = max(visibility * 0.38 - localGap * 0.65, 0.0);
    return contrast * pow(alignment, 11.0) * smoothstep(0.0, 0.045, source.y);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uTop, pow(h, 0.4));

    float sd = dot(d, uSunDir);
    float sunAngle = max(sd, 0.0);
    float sunDisc = smoothstep(0.99990, 0.999965, sd) * 4.6;
    float sunGlare = pow(sunAngle, 360.0) * 0.8 + pow(sunAngle, 92.0) * 0.16;
    col += uSunColor * (sunDisc + sunGlare) * uSunVis;

    float md = dot(d, uMoonDir);
    col += uMoonColor * smoothstep(0.9991, 0.9995, md) * uMoonVis;

    vec3 cell = floor(d * 240.0);
    float s = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    col += uStarColor * step(0.9972, s) * uStars * smoothstep(0.02, 0.3, d.y);

    // Clouds: a drifting fbm sheet on a virtual plane above the island.
    if (d.y > 0.0) {
      vec2 uv = cloudPlane(d);
      float n = lowerCloud(uv);
      float threshold = 1.0 - uCloudCover * 0.75;
      float cover = smoothstep(threshold - 0.055, threshold + 0.105, n);
      // Thicker cores are darker underneath; the side facing the sun lights up.
      float thick = smoothstep(threshold, threshold + 0.35, n);
      float toSun = pow(max(dot(d, uSunDir), 0.0), 6.0) * uSunVis;
      float litEdge = max(0.0, n - lowerCloud(uv + uSunDir.xz * 0.19));
      float shadowBase = thick * mix(0.8, 0.48, smoothstep(0.12, 0.88, d.y));
      vec3 cloud = mix(uCloudLit, uCloudShade, shadowBase) + uSunColor * toSun * (0.18 + litEdge * 0.78);
      cover *= smoothstep(0.0, 0.12, d.y);
      vec2 upperUv = d.xz / (d.y + 0.18) * 1.75 + uCloudDrift * 1.42 + vec2(8.1, 17.6);
      float wisps = smoothstep(0.5, 0.78, cloudFbm(upperUv * vec2(0.62, 1.45))) * smoothstep(0.0, 0.17, d.y);
      col = mix(col, uCloudLit, wisps * (0.16 + 0.20 * uCloudCover));
      col = mix(col, cloud, cover * 0.92);
      if (uShaftDensity > 0.02) {
        if (uSunVis > 0.03) col += uSunColor * cloudShaft(d, uSunDir, threshold) * uSunVis * uShaftDensity * 0.95;
        if (uMoonVis > 0.03) col += uMoonColor * cloudShaft(d, uMoonDir, threshold) * uMoonVis * uShaftDensity * 0.24;
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    // Match Three's terrain fog, which blends to the working-space fog color
    // independently of tone mapping.
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uUnderwater, uImmersion);
    #include <colorspace_fragment>
  }
`;

/**
 * Sky dome, sun/moon light, hemisphere light and fog, all driven by a
 * `SkyState` from the sim and colors from the palette.
 */
export function createSky(scene: THREE.Scene, palette: Palette, detail: boolean, viewDistance: number) {
  const keys = {
    dawn: toBlended(palette.lighting.dawn),
    day: toBlended(palette.lighting.day),
    dusk: toBlended(palette.lighting.dusk),
    night: toBlended(palette.lighting.night),
    collapse: toBlended(palette.lighting.collapse),
    storm: toBlended(palette.lighting.storm),
  };
  const fogBank = new THREE.Color(palette.weather.fog);
  const flashColor = new THREE.Color(palette.weather.flash);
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
    uCloudLit: { value: new THREE.Color() },
    uCloudShade: { value: new THREE.Color() },
    uCloudCover: { value: palette.cloudCover },
    uShaftDensity: { value: 0 },
    uCloudDrift: { value: new THREE.Vector2() },
    uImmersion: { value: 0 },
    uUnderwater: { value: underwaterColor },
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
  const shadowRange = detail ? 76 : SHADOW_RANGE;
  light.castShadow = true;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.06;
  light.shadow.radius = 1.4;
  Object.assign(light.shadow.camera, {
    left: -shadowRange,
    right: shadowRange,
    top: shadowRange,
    bottom: -shadowRange,
    near: 1,
    far: 400,
  });
  light.shadow.camera.updateProjectionMatrix();
  // Shadow-only proxies (e.g. near trees) live on layer 1, which the main camera skips.
  light.shadow.camera.layers.enable(1);
  scene.add(light, light.target);

  const lightDir = new THREE.Vector3();
  const shadowRight = new THREE.Vector3();
  const shadowUp = new THREE.Vector3();
  let lastSeconds = 0;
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
     * @param immersion Blend across the animated water surface.
     * @param seconds Wall-clock seconds, for cloud drift.
     */
    update(state: SkyState, immersion: number, focus: THREE.Vector3, seconds: number, weather: WeatherState, flash = 0) {
      const sunY = state.sunDir.y;
      const twilightKey = state.morning ? keys.dawn : keys.dusk;
      lerpKey(scratch, keys.night, twilightKey, smoothstep(-0.25, -0.02, sunY));
      lerpKey(current, scratch, keys.day, smoothstep(0.05, 0.3, sunY));
      // Weather: overcast darkens toward the storm key (less so at night, which is dark already).
      const overcast = Math.min(1, weather.cloud * 0.55 + weather.storm * 0.45) * (0.35 + 0.65 * state.daylight);
      if (overcast > 0) lerpKey(current, current, keys.storm, overcast);
      if (state.collapse > 0) lerpKey(current, current, keys.collapse, state.collapse);
      // A lightning flash washes the sky and the ambient light.
      if (flash > 0) {
        current.skyTop.lerp(flashColor, flash * 0.45);
        current.skyHorizon.lerp(flashColor, flash * 0.55);
        current.hemiSky.lerp(flashColor, flash * 0.6);
        current.hemiIntensity += flash * 2.5;
        current.cloudShade.lerp(flashColor, flash * 0.5);
      }

      uniforms.uTop.value.copy(current.skyTop);
      uniforms.uHorizon.value.copy(current.skyHorizon);
      uniforms.uCloudLit.value.copy(current.cloudLit);
      uniforms.uCloudShade.value.copy(current.cloudShade);
      const dt = Math.min(0.1, seconds - lastSeconds);
      lastSeconds = seconds;
      const drift = dt * (0.004 + weather.storm * 0.012 + weather.rain * 0.002);
      uniforms.uCloudDrift.value.x -= drift * 0.8;
      uniforms.uCloudDrift.value.y -= drift * 0.6;
      uniforms.uSunDir.value.set(state.sunDir.x, state.sunDir.y, state.sunDir.z);
      uniforms.uMoonDir.value.set(state.moonDir.x, state.moonDir.y, state.moonDir.z);
      // Cloud hides the sun, the moon and the stars.
      const clear = 1 - weather.cloud * 0.9;
      uniforms.uCloudCover.value = THREE.MathUtils.lerp(palette.cloudCover, 1.05, weather.cloud);
      uniforms.uShaftDensity.value = Math.min(1, 0.15 + weather.fog * 0.48 + weather.cloud * 0.52) * (1 - weather.storm * 0.8);
      uniforms.uSunVis.value = smoothstep(-0.05, 0.02, sunY) * (1 - state.collapse * 0.8) * clear;
      uniforms.uMoonVis.value = smoothstep(-0.05, 0.05, state.moonDir.y) * clear;
      uniforms.uStars.value = (1 - state.daylight) * smoothstep(-0.05, -0.2, sunY) * (1 - state.collapse * 0.7) * clear;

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

      // Snap the box in light space by actual shadow texels instead of whole world meters.
      shadowRight.set(lightDir.z, 0, -lightDir.x).normalize();
      shadowUp.crossVectors(lightDir, shadowRight).normalize();
      const texel = 2 * shadowRange / light.shadow.mapSize.x;
      const lx = focus.dot(shadowRight);
      const ly = focus.dot(shadowUp);
      light.target.position.copy(focus)
        .addScaledVector(shadowRight, Math.round(lx / texel) * texel - lx)
        .addScaledVector(shadowUp, Math.round(ly / texel) * texel - ly);
      light.position.copy(light.target.position).addScaledVector(lightDir, 200);

      // Keep the sky present during the surface crossing, with the same medium as terrain fog.
      const murk = Math.min(1, weather.fog);
      fog.color.copy(current.skyHorizon).lerp(fogBank, murk * (0.08 + 0.3 * state.daylight));
      fog.near = THREE.MathUtils.lerp(current.fogNear, Math.min(current.fogNear, 26), murk);
      const clearDistance = Math.min(current.fogFar, viewDistance * 0.88);
      const bankDistance = Math.min(clearDistance, THREE.MathUtils.lerp(190, 360, state.daylight));
      fog.far = THREE.MathUtils.lerp(clearDistance, bankDistance, murk * 0.82) * (1 - weather.rain * 0.22);
      uniforms.uHorizon.value.copy(fog.color);
      uniforms.uTop.value.lerp(fog.color, murk * 0.28);
      uniforms.uImmersion.value = immersion;
      fog.color.lerp(underwaterColor, immersion);
      fog.near *= 1 - immersion;
      fog.far = THREE.MathUtils.lerp(fog.far, palette.water.underwaterFar, immersion);
    },
  };
}
