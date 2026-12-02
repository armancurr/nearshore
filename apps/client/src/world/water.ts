import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { COASTAL_SURFACE_GLSL, shoreRunup } from './coastal-surface.ts';
import { createRng, SEA_LEVEL } from '@nearshore/sim';
import { GROUND_ATLAS_GLSL, groundAtlasUniforms, type GroundAtlas } from './ground-atlas.ts';
import type { Palette } from '../theme/palette.ts';

/**
 * Sea surface (§3.1). One camera-following mesh with a custom shader:
 *
 * - Swell: a sum of Gerstner waves (GPU Gems 1, ch. 1) displaces the vertices.
 *   The mesh is a polar grid that is dense under the camera and coarse at the
 *   horizon; swell fades out with distance before the grid gets too coarse.
 * - Ripples: two scrolling samples of a generated, tileable normal map.
 * - Color: Schlick Fresnel between the water body and the sky (reflected
 *   direction through the same gradient as the sky dome), a GGX sun/moon
 *   glint, and light scattered through wave crests.
 * - Depth: the shared ground atlas (every island's heightmap), so the
 *   shader knows how much water each pixel looks through, without a depth
 *   pre-pass. Shallow water is clear and turquoise over the seabed, deep water
 *   opaque; foam laps along the shore in bands that run up the beach.
 *
 * Ultra also draws a planar reflection of the islands and sky. The surface
 * shader distorts that image with wave normals and blends it with deep water.
 */

/** Gerstner waves: direction (unit), steepness (0..1), wavelength (m). */
const WAVES: readonly { dir: [number, number]; steepness: number; length: number }[] = [
  { dir: [0.8, 0.6], steepness: 0.05, length: 64 },
  { dir: [0.95, -0.31], steepness: 0.06, length: 37 },
  { dir: [0.52, 0.85], steepness: 0.05, length: 23 },
  { dir: [0.99, 0.14], steepness: 0.05, length: 16 },
  { dir: [0.71, -0.71], steepness: 0.04, length: 12 },
];

/** Ripple normal map: size in texels and how many meters one tile covers. */
const RIPPLE_SIZE = 256;

/** Ring spacing grows geometrically from INNER_STEP at the camera out to RADIUS. */
const RADIUS = 2400;
const INNER_STEP = 0.5;
const STEP_GROWTH = 1.045;
const SEGMENTS = 160;

/**
 * Height of the swell at (x, z), matching the water's vertex shader (vertical
 * part of the Gerstner sum), for things that float: boats.
 */
export function swellHeight(x: number, z: number, seconds: number, depth: number, cameraDistance: number, swell = 1): number {
  const amp =
    THREE.MathUtils.smoothstep(depth, 0.2, 6) * (1 - THREE.MathUtils.smoothstep(cameraDistance, 140, 320));
  let y = 0;
  for (const w of WAVES) {
    const k = (Math.PI * 2) / w.length;
    const c = Math.sqrt(9.8 / k);
    const f = k * (w.dir[0] * x + w.dir[1] * z - c * seconds);
    y += ((w.steepness * swell * amp) / k) * Math.sin(f);
  }
  const shore = (1 - THREE.MathUtils.smoothstep(Math.abs(depth), 0.25, 1.7)) *
    (1 - THREE.MathUtils.smoothstep(cameraDistance, 65, 180));
  return y + shoreRunup(x, z, seconds, swell) * shore;
}

export interface WaterLighting {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  /** Toward the sun (or the moon at night). */
  lightDir: THREE.Vector3;
  /** Directional light color × intensity. */
  lightColor: THREE.Color;
  /** Sky (hemisphere) light color × intensity. */
  ambient: THREE.Color;
}

export function createWater(ground: GroundAtlas, palette: Palette, detail: boolean) {
  const w = palette.water;
  const atlas = groundAtlasUniforms(ground);
  const ripples = createRippleTexture(RIPPLE_SIZE, 7);

  const uniforms = {
    uTime: { value: 0 },
    uSwell: { value: 1 },
    ...atlas.uniforms,
    uRipples: { value: ripples },
    uWaves: { value: WAVES.map((v) => new THREE.Vector4(v.dir[0], v.dir[1], v.steepness, v.length)) },
    uSkyTop: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uLightColor: { value: new THREE.Color() },
    uAmbient: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color(w.deep) },
    uShallow: { value: new THREE.Color(w.shallow) },
    uScatter: { value: new THREE.Color(w.scatter) },
    uReflectionTint: { value: new THREE.Color(w.reflectionTint) },
    uReflectionTintStrength: { value: w.reflectionTintStrength },
    uFogAmount: { value: w.fogAmount },
    uFoam: { value: new THREE.Color(w.foam) },
    uUnderwater: { value: new THREE.Color(w.underwater) },
    uClarity: { value: w.clarity },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    defines: {
      WAVE_COUNT: WAVES.length,
      SEA_LEVEL: SEA_LEVEL.toFixed(3),
      ...(detail ? { WATER_DETAIL: 1 } : {}),
      ...atlas.defines,
    },
  });
  // merge() clones uniform values; keep ours by reference so updates land.
  Object.assign(material.uniforms, uniforms);
  material.name = 'water';

  const geometry = createPolarGrid(detail ? 224 : SEGMENTS);
  const reflector = detail
    ? new Reflector(geometry.rotateX(Math.PI / 2), { clipBias: 0.002, multisample: 0 })
    : null;
  const mesh = reflector ?? new THREE.Mesh(geometry, material);
  if (reflector) {
    const placeholder = reflector.material as THREE.ShaderMaterial;
    material.uniforms.uReflection = { value: reflector.getRenderTarget().texture };
    material.uniforms.uReflectionMatrix = placeholder.uniforms.textureMatrix!;
    placeholder.dispose();
    reflector.material = material;
    reflector.rotation.x = -Math.PI / 2;
  }
  mesh.position.y = SEA_LEVEL;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.name = 'water';

  return {
    mesh,
    resize(width: number, height: number, pixelRatio: number, maxTextureSize: number) {
      if (!reflector) return;
      const ratio = Math.min(pixelRatio * 0.75, maxTextureSize / Math.max(width, height));
      reflector.getRenderTarget().setSize(Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio)));
    },
    dispose() {
      if (reflector) reflector.dispose();
      else material.dispose();
      geometry.dispose();
      ripples.dispose();
    },
    /** Follows the camera and takes the current sky lighting; `swell` scales the waves (weather). */
    update(camera: THREE.Camera, lighting: WaterLighting, seconds: number, swell = 1) {
      mesh.position.x = camera.position.x;
      mesh.position.z = camera.position.z;
      uniforms.uTime.value = seconds;
      uniforms.uSwell.value = swell;
      uniforms.uWaves.value.forEach((v, i) => (v.z = WAVES[i]!.steepness * swell));
      uniforms.uSkyTop.value.copy(lighting.skyTop);
      uniforms.uSkyHorizon.value.copy(lighting.skyHorizon);
      uniforms.uLightDir.value.copy(lighting.lightDir);
      uniforms.uLightColor.value.copy(lighting.lightColor);
      uniforms.uAmbient.value.copy(lighting.ambient);
    },
  };
}

/** Polar grid around the origin: fine rings near the center, coarse at the edge. */
function createPolarGrid(segments: number): THREE.BufferGeometry {
  const radii = [0];
  for (let step = INNER_STEP; radii[radii.length - 1]! < RADIUS; step *= STEP_GROWTH) {
    radii.push(radii[radii.length - 1]! + step);
  }
  const positions: number[] = [0, 0, 0];
  for (let r = 1; r < radii.length; r++) {
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * radii[r]!, 0, Math.sin(a) * radii[r]!);
    }
  }
  const index: number[] = [];
  const ring = (r: number, s: number) => 1 + (r - 1) * segments + (s % segments);
  for (let s = 0; s < segments; s++) index.push(0, ring(1, s + 1), ring(1, s));
  for (let r = 1; r < radii.length - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = ring(r, s);
      const b = ring(r, s + 1);
      const c = ring(r + 1, s);
      const d = ring(r + 1, s + 1);
      index.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Tileable ripple texture: RG = normal XY, B = height, A = foam pattern.
 * Both are sums of cosines with integer wave vectors, so they wrap seamlessly.
 */
function createRippleTexture(size: number, seed: number): THREE.DataTexture {
  const rng = createRng(seed);
  interface Wave {
    kx: number;
    ky: number;
    amp: number;
    phase: number;
  }
  const waves = (count: number, kMin: number, kMax: number, falloff: number): Wave[] =>
    Array.from({ length: count }, () => {
      const k = kMin + (kMax - kMin) * rng.next() ** 1.6;
      const a = rng.next() * Math.PI * 2;
      const kx = Math.round(Math.cos(a) * k);
      const ky = Math.round(Math.sin(a) * k);
      return { kx, ky, amp: 1 / Math.max(1, Math.hypot(kx, ky)) ** falloff, phase: rng.next() * Math.PI * 2 };
    }).filter((v) => v.kx !== 0 || v.ky !== 0);

  const ripple = waves(56, 2, 30, 1.25);
  const foam = waves(40, 3, 22, 0.6);
  const heights = new Float32Array(size * size);
  const dx = new Float32Array(size * size);
  const dy = new Float32Array(size * size);
  const foamH = new Float32Array(size * size);
  const tau = (Math.PI * 2) / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let h = 0;
      let gx = 0;
      let gy = 0;
      for (const v of ripple) {
        const f = tau * (v.kx * x + v.ky * y) + v.phase;
        const c = Math.cos(f);
        const s = Math.sin(f);
        h += v.amp * c;
        gx -= v.amp * s * v.kx;
        gy -= v.amp * s * v.ky;
      }
      heights[i] = h;
      dx[i] = gx;
      dy[i] = gy;
      let fh = 0;
      for (const v of foam) fh += v.amp * Math.cos(tau * (v.kx * x + v.ky * y) + v.phase);
      foamH[i] = fh;
    }
  }
  const range = (a: Float32Array) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of a) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return [lo, hi - lo] as const;
  };
  const [hLo, hSpan] = range(heights);
  const [fLo, fSpan] = range(foamH);
  // Normal strength: gradient in "texels of wave number", scaled to a pleasing slope.
  let gMax = 0;
  for (let i = 0; i < dx.length; i++) gMax = Math.max(gMax, Math.hypot(dx[i]!, dy[i]!));
  const strength = 1.6 / gMax;

  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const nx = -dx[i]! * strength;
    const ny = -dy[i]! * strength;
    const len = Math.hypot(nx, ny, 1);
    data[i * 4] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
    data[i * 4 + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
    data[i * 4 + 2] = Math.round(((heights[i]! - hLo) / hSpan) * 255);
    data[i * 4 + 3] = Math.round(((foamH[i]! - fLo) / fSpan) * 255);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

const COMMON = /* glsl */ `
  uniform float uTime;
  uniform float uSwell;
  ${GROUND_ATLAS_GLSL}
  ${COASTAL_SURFACE_GLSL}
  uniform vec4 uWaves[WAVE_COUNT];

  /** Water depth below sea level at a world xz. */
  float waterDepth(vec2 xz) {
    return SEA_LEVEL - groundSample(xz).r;
  }

  /** Swell height factor: calm in the shallows, faded out far from the camera. */
  float swellFactor(float depth, float dist) {
    return smoothstep(0.2, 6.0, depth) * (1.0 - smoothstep(140.0, 320.0, dist));
  }
`;

const VERTEX = /* glsl */ `
  ${COMMON}
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vCompression;
  #ifdef WATER_DETAIL
    varying vec4 vReflectionUV;
    uniform mat4 uReflectionMatrix;
  #endif
  #include <fog_pars_vertex>

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec2 p = world.xz;
    float depth = waterDepth(p);
    float amp = swellFactor(depth, distance(p, cameraPosition.xz));

    vec3 offset = vec3(0.0);
    vec3 tangent = vec3(1.0, 0.0, 0.0);
    vec3 binormal = vec3(0.0, 0.0, 1.0);
    for (int i = 0; i < WAVE_COUNT; i++) {
      vec2 d = uWaves[i].xy;
      float steep = uWaves[i].z * amp;
      float k = 6.28318 / uWaves[i].w;
      float c = sqrt(9.8 / k);
      float f = k * (dot(d, p) - c * uTime);
      float a = steep / k;
      float s = sin(f);
      float co = cos(f);
      offset += vec3(d.x * a * co, a * s, d.y * a * co);
      tangent += vec3(-d.x * d.x * steep * s, d.x * steep * co, -d.x * d.y * steep * s);
      binormal += vec3(-d.x * d.y * steep * s, d.y * steep * co, -d.y * d.y * steep * s);
    }
    world.xyz += offset;
    float shore = (1.0 - smoothstep(0.25, 1.7, abs(depth))) * (1.0 - smoothstep(65.0, 180.0, distance(p, cameraPosition.xz)));
    world.y += shoreRunup(p, uTime, uSwell) * shore;
    vNormal = normalize(cross(binormal, tangent));
    // Height of the swell relative to its amplitude: crests scatter light.
    vCrest = offset.y;
    vCompression = 1.0 - (tangent.x * binormal.z - tangent.z * binormal.x);
    vWorld = world.xyz;
    #ifdef WATER_DETAIL
      vReflectionUV = uReflectionMatrix * vec4(position.xy + offset.xz, 0.0, 1.0);
    #endif

    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  ${COMMON}
  #ifdef WATER_DETAIL
    uniform sampler2D uReflection;
    varying vec4 vReflectionUV;
  #endif
  uniform sampler2D uRipples;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uLightDir;
  uniform vec3 uLightColor;
  uniform vec3 uAmbient;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uScatter;
  uniform vec3 uReflectionTint;
  uniform float uReflectionTintStrength;
  uniform float uFogAmount;
  uniform vec3 uFoam;
  uniform vec3 uUnderwater;
  uniform float uClarity;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;
  varying float vCompression;
  #include <fog_pars_fragment>

  vec3 skyColor(vec3 dir) {
    return mix(uSkyHorizon, uSkyTop, pow(max(dir.y, 0.0), 0.4));
  }

  vec2 rippleXY(vec2 uv) {
    return texture2D(uRipples, uv).xy * 2.0 - 1.0;
  }

  void main() {
    vec3 toCamera = cameraPosition - vWorld;
    float dist = length(toCamera);
    vec3 V = toCamera / max(dist, 1e-3);

    // Ripples: two scales drifting in different directions (whiteout blend).
    vec2 r1 = rippleXY(vWorld.xz / 13.0 + uTime * vec2(0.011, 0.007));
    vec2 r2 = rippleXY(mat2(0.8, -0.6, 0.6, 0.8) * vWorld.xz / 31.0 + uTime * vec2(-0.005, 0.009));
    vec2 r3 = rippleXY(vWorld.xz / 4.3 + uTime * vec2(-0.02, -0.013));
    float near = 1.0 - smoothstep(10.0, 60.0, dist);
    vec2 ripple = (r1 + r2 * 0.8 + r3 * 0.4 * near) * mix(0.32, 0.1, smoothstep(20.0, 400.0, dist));
    #ifdef WATER_DETAIL
      ripple += rippleXY(vWorld.xz / 1.4 + uTime * vec2(0.026, -0.018)) * 0.045 * near;
    #endif
    vec3 N = normalize(vNormal + vec3(ripple.x, 0.0, ripple.y));
    float normalVariance = min(dot(fwidth(N), fwidth(N)), 0.08);

    float ground = SEA_LEVEL - waterDepth(vWorld.xz);
    #ifdef WATER_DETAIL
      // At the shoreline, match the triangles the player actually sees.
      if (dist < 45.0 && abs(ground - SEA_LEVEL) < 2.0) {
        ground = mix(ground, groundMeshHeight(vWorld.xz), 1.0 - smoothstep(24.0, 45.0, dist));
      }
    #endif
    float signedColumn = vWorld.y - ground;
    float column = max(signedColumn, 0.0);
    // Keep the intersection antialiased without letting foam cover dry sand.
    float waterlineWidth = clamp(fwidth(signedColumn) * 1.15, 0.018, 0.085);
    float waterCoverage = smoothstep(0.0, waterlineWidth, signedColumn);

    if (!gl_FrontFacing) {
      // Seen from underwater: the surface glows where light comes through
      // (Snell's window) and mirrors the dark water elsewhere.
      N = -N;
      float window = smoothstep(0.55, 0.8, dot(-V, vec3(0.0, 1.0, 0.0)));
      vec3 lit = uUnderwater * (0.6 + 0.4 * dot(uAmbient, vec3(0.333)));
      gl_FragColor = vec4(mix(lit, skyColor(vec3(0.0, 1.0, 0.0)) * 0.8, window), 0.92 * waterCoverage);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
      return;
    }

    vec3 L = normalize(uLightDir);
    float NdotV = max(dot(N, V), 0.001);
    const float WATER_F0 = 0.02037; // ((1.333 - 1.0) / (1.333 + 1.0))²
    float fresnel = WATER_F0 + (1.0 - WATER_F0) * pow(1.0 - NdotV, 5.0);

    // Reflection: sky gradient in the mirrored direction (never below the horizon).
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    vec3 reflection = skyColor(R);
    // Keep the sky's brightness but pull its hue toward the sea's own color.
    float skyLuma = dot(reflection, vec3(0.2126, 0.7152, 0.0722));
    float tintLuma = max(dot(uReflectionTint, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
    reflection = mix(reflection, uReflectionTint * (skyLuma / tintLuma), uReflectionTintStrength);
    #ifdef WATER_DETAIL
      // The reflector and main view use the same projection. Keep the sky
      // fallback at screen edges where perturbed UVs have no valid scene sample.
      vec2 mirrorUv = vReflectionUV.xy / max(vReflectionUV.w, 1e-3);
      mirrorUv += ripple * mix(0.065, 0.015, smoothstep(4.0, 50.0, dist));
      vec2 border = min(mirrorUv, 1.0 - mirrorUv);
      float valid = smoothstep(0.0, 0.08, min(border.x, border.y));
      reflection = mix(reflection, texture2D(uReflection, clamp(mirrorUv, 0.0, 1.0)).rgb, valid);
    #endif

    // GGX glint with Smith masking and a footprint-based roughness floor.
    vec3 H = (L + V) / max(length(L + V), 1e-3);
    float NdotL = max(dot(N, L), 0.0);
    float NdotH = max(dot(N, H), 0.0);
    float VdotH = max(dot(V, H), 0.0);
    float roughness = clamp(0.16 + (uSwell - 1.0) * 0.10, 0.12, 0.34);
    float a2 = pow(roughness, 4.0) + normalVariance * 0.08;
    float dn = NdotH * NdotH * (a2 - 1.0) + 1.0;
    float ggx = a2 / max(3.14159 * dn * dn, 1e-5);
    float gv = NdotL * sqrt(NdotV * NdotV * (1.0 - a2) + a2);
    float gl = NdotV * sqrt(NdotL * NdotL * (1.0 - a2) + a2);
    float microFresnel = WATER_F0 + (1.0 - WATER_F0) * pow(1.0 - VdotH, 5.0);
    vec3 glint = uLightColor * min(ggx * (0.5 / max(gv + gl, 1e-4)) * microFresnel * NdotL, 2.5);

    // Water body: light that went in and came back out, darker with depth.
    // Lit by the light's brightness, not its hue, so the sea keeps its own color.
    vec3 irradiance = vec3(dot(uAmbient + uLightColor * max(L.y, 0.0), vec3(0.2126, 0.7152, 0.0722))) / 3.14159;
    float deepness = 1.0 - exp(-column * 0.22);
    vec3 body = mix(uShallow, uDeep, deepness) * irradiance;
    // Light through the backs of crests, strongest when looking toward the sun.
    float sss = pow(max(dot(V, -L + N * 0.4), 0.0), 4.0) * smoothstep(-0.1, 0.5, vCrest);
    body += uScatter * uLightColor * sss * 0.08;
    #ifdef WATER_DETAIL
      // Crossed ripple ridges approximate moving light focused onto the seabed.
      vec2 floorXZ = vWorld.xz - L.xz * column / max(L.y, 0.25);
      vec2 focusUv = floorXZ * 0.9 + r3 * 0.1;
      float focusA = texture2D(uRipples, focusUv + uTime * vec2(0.04, 0.02)).b;
      float focusB = texture2D(uRipples, focusUv.yx * 1.2 + uTime * vec2(-0.03, 0.05)).b;
      float caustic = 1.0 - smoothstep(0.02, 0.11, abs(focusA - focusB));
      float shallows = smoothstep(0.04, 0.35, column) * (1.0 - smoothstep(0.6, 4.0, column));
      body += uShallow * uLightColor * caustic * shallows * near * max(L.y, 0.0) * 0.18;
    #endif

    // Beer–Lambert absorption along the refracted ray. The canvas blend has
    // scalar alpha, so approximate RGB transmission with its luminance.
    vec3 throughWater = refract(-V, N, 1.0 / 1.333);
    float path = column / max(-throughWater.y, 0.32);
    vec3 transmission = exp(-path * uClarity * vec3(1.9, 1.0, 0.65));
    float opacity = 1.0 - dot(transmission, vec3(0.2126, 0.7152, 0.0722));
    float reflected = fresnel * smoothstep(0.0, 0.15, column);
    float scattered = (1.0 - reflected) * opacity;
    float alpha = reflected + scattered;
    vec3 radiance = reflection * reflected + body * scattered + glint * smoothstep(0.0, 0.12, column);

    // Shore foam: a soft edge at the waterline plus bands that run up the beach.
    float foamTex = texture2D(uRipples, vWorld.xz / 6.0 + vec2(uTime * 0.01, 0.0)).a;
    float foamTex2 = texture2D(uRipples, vWorld.xz / 2.3 - vec2(0.0, uTime * 0.017)).a;
    float pattern = foamTex * 0.6 + foamTex2 * 0.4;
    #ifdef WATER_DETAIL
      float bubbles = texture2D(uRipples, vWorld.xz / 0.72 + r3 * 0.03 - uTime * 0.03).a;
      pattern += (bubbles - 0.5) * 0.18 * near;
    #endif
    float edge = 1.0 - smoothstep(0.0, 0.35, column);
    float wave = sin(column * 5.0 - uTime * 1.3 + pattern * 4.0);
    float bands = smoothstep(0.55, 1.0, wave) * smoothstep(0.06, 0.16, column) * (1.0 - smoothstep(0.2, 1.6, column));
    float foam = smoothstep(0.42, 0.62, pattern + edge * 0.45 + bands * 0.35) * max(edge, bands);
    #ifdef WATER_DETAIL
      // Seafoam gathers into broken, thin ripples before melting into wet sand.
      float wash = smoothstep(0.0, 0.045, column) * (1.0 - smoothstep(0.12, 0.5, column));
      float lace = smoothstep(0.49, 0.69, pattern + bands * 0.18);
      // Compressed crests whiten as they approach the beach or in rough seas.
      float breaking = smoothstep(0.12, 0.26, vCompression) * smoothstep(0.02, 0.18, vCrest);
      float breakingZone = max(1.0 - smoothstep(1.0, 5.0, column), smoothstep(1.0, 1.8, uSwell));
      foam = lace * max(max(wash, bands * 0.47), breaking * breakingZone) * 0.8;
    #endif
    foam *= 1.0 - smoothstep(60.0, 180.0, dist);
    radiance = mix(radiance, uFoam * irradiance * 1.6, foam);
    alpha = mix(alpha, 1.0, foam);
    vec3 color = radiance / max(alpha, 0.001);
    alpha *= waterCoverage;

    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Lighter fog than the land, so the sea's color reaches the horizon.
    #ifdef USE_FOG
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth) * uFogAmount);
    #endif
  }
`;
