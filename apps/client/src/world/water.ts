import * as THREE from 'three';
import { createRng, OPEN_SEA_DEPTH, SEA_LEVEL, type Archipelago, type Terrain } from '@nearshore/sim';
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
 * - Depth: every island's heightmap is packed into one water-depth atlas, so the
 *   shader knows how much water each pixel looks through, without a depth
 *   pre-pass. Shallow water is clear and turquoise over the seabed, deep water
 *   opaque; foam laps along the shore in bands that run up the beach.
 *
 * Planar reflections (three's Water/Water2/Reflector) were left out: they
 * render the whole scene a second time, and the vegetation alone is millions
 * of triangles.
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

export function createWater(archipelago: Archipelago, palette: Palette) {
  const w = palette.water;
  const depth = createDepthAtlas(archipelago.islands.map((i) => i.terrain));
  const ripples = createRippleTexture(RIPPLE_SIZE, 7);

  const uniforms = {
    uTime: { value: 0 },
    uDepth: { value: depth.texture },
    uIslandRect: { value: depth.rects },
    uIslandAtlas: { value: depth.atlas },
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
      ISLAND_COUNT: depth.rects.length,
      OPEN_SEA_DEPTH: OPEN_SEA_DEPTH.toFixed(3),
    },
  });
  // merge() clones uniform values; keep ours by reference so updates land.
  Object.assign(material.uniforms, uniforms);
  material.name = 'water';

  const mesh = new THREE.Mesh(createPolarGrid(), material);
  mesh.position.y = SEA_LEVEL;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.name = 'water';

  return {
    mesh,
    /** Follows the camera and takes the current sky lighting. */
    update(camera: THREE.Camera, lighting: WaterLighting, seconds: number) {
      mesh.position.x = camera.position.x;
      mesh.position.z = camera.position.z;
      uniforms.uTime.value = seconds;
      uniforms.uSkyTop.value.copy(lighting.skyTop);
      uniforms.uSkyHorizon.value.copy(lighting.skyHorizon);
      uniforms.uLightDir.value.copy(lighting.lightDir);
      uniforms.uLightColor.value.copy(lighting.lightColor);
      uniforms.uAmbient.value.copy(lighting.ambient);
    },
  };
}

/** Polar grid around the origin: fine rings near the center, coarse at the edge. */
function createPolarGrid(): THREE.BufferGeometry {
  const radii = [0];
  for (let step = INNER_STEP; radii[radii.length - 1]! < RADIUS; step *= STEP_GROWTH) {
    radii.push(radii[radii.length - 1]! + step);
  }
  const positions: number[] = [0, 0, 0];
  for (let r = 1; r < radii.length; r++) {
    for (let s = 0; s < SEGMENTS; s++) {
      const a = (s / SEGMENTS) * Math.PI * 2;
      positions.push(Math.cos(a) * radii[r]!, 0, Math.sin(a) * radii[r]!);
    }
  }
  const index: number[] = [];
  const ring = (r: number, s: number) => 1 + (r - 1) * SEGMENTS + (s % SEGMENTS);
  for (let s = 0; s < SEGMENTS; s++) index.push(0, ring(1, s + 1), ring(1, s));
  for (let r = 1; r < radii.length - 1; r++) {
    for (let s = 0; s < SEGMENTS; s++) {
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
 * Water depth (sea level minus ground) for every island, packed side by side
 * into one half-float atlas. Per island: its world rect (originX, originZ,
 * 1 / size) and where its texels sit in the atlas (u0, v0, u span, v span).
 */
function createDepthAtlas(islands: readonly Terrain[]) {
  const sizes = islands.map((t) => Math.round(Math.sqrt(t.heights.length)));
  // Shelf packing, two islands per row.
  const placed: { x: number; y: number }[] = [];
  let width = 0;
  let height = 0;
  for (let i = 0; i < sizes.length; i += 2) {
    const a = sizes[i]!;
    const b = sizes[i + 1] ?? 0;
    placed.push({ x: 0, y: height });
    if (i + 1 < sizes.length) placed.push({ x: a, y: height });
    width = Math.max(width, a + b);
    height += Math.max(a, b);
  }
  const data = new Uint16Array(width * height).fill(THREE.DataUtils.toHalfFloat(OPEN_SEA_DEPTH));
  islands.forEach((t, k) => {
    const res = sizes[k]!;
    const { x: ox, y: oy } = placed[k]!;
    for (let iz = 0; iz < res; iz++) {
      for (let ix = 0; ix < res; ix++) {
        data[(oy + iz) * width + ox + ix] = THREE.DataUtils.toHalfFloat(SEA_LEVEL - t.heights[iz * res + ix]!);
      }
    }
  });
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const rects = islands.map((t) => new THREE.Vector3(t.originX, t.originZ, 1 / t.params.size));
  // Texel centers: vertex 0 sits at the middle of texel 0, the last vertex at the middle of texel res-1.
  const atlas = islands.map((_, k) => {
    const res = sizes[k]!;
    const { x, y } = placed[k]!;
    return new THREE.Vector4((x + 0.5) / width, (y + 0.5) / height, (res - 1) / width, (res - 1) / height);
  });
  return { texture, rects, atlas };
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
  uniform sampler2D uDepth;
  uniform vec3 uIslandRect[ISLAND_COUNT];
  uniform vec4 uIslandAtlas[ISLAND_COUNT];
  uniform vec4 uWaves[WAVE_COUNT];

  /** Water depth below sea level at a world xz (the open seabed between the islands). */
  float waterDepth(vec2 xz) {
    for (int i = 0; i < ISLAND_COUNT; i++) {
      vec2 uv = (xz - uIslandRect[i].xy) * uIslandRect[i].z;
      if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
        return texture2D(uDepth, uIslandAtlas[i].xy + uv * uIslandAtlas[i].zw).r;
      }
    }
    return OPEN_SEA_DEPTH;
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
    vNormal = normalize(cross(binormal, tangent));
    // Height of the swell relative to its amplitude: crests scatter light.
    vCrest = offset.y;
    vWorld = world.xyz;

    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  ${COMMON}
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
    vec3 V = toCamera / dist;

    // Ripples: two scales drifting in different directions (whiteout blend).
    vec2 r1 = rippleXY(vWorld.xz / 13.0 + uTime * vec2(0.011, 0.007));
    vec2 r2 = rippleXY(mat2(0.8, -0.6, 0.6, 0.8) * vWorld.xz / 31.0 + uTime * vec2(-0.005, 0.009));
    vec2 r3 = rippleXY(vWorld.xz / 4.3 + uTime * vec2(-0.02, -0.013));
    float near = 1.0 - smoothstep(10.0, 60.0, dist);
    vec2 ripple = (r1 + r2 * 0.8 + r3 * 0.4 * near) * mix(0.32, 0.1, smoothstep(20.0, 400.0, dist));
    vec3 N = normalize(vNormal + vec3(ripple.x, 0.0, ripple.y));

    float ground = SEA_LEVEL - waterDepth(vWorld.xz);
    float column = max(vWorld.y - ground, 0.0);

    if (!gl_FrontFacing) {
      // Seen from underwater: the surface glows where light comes through
      // (Snell's window) and mirrors the dark water elsewhere.
      N = -N;
      float window = smoothstep(0.55, 0.8, dot(-V, vec3(0.0, 1.0, 0.0)));
      vec3 lit = uUnderwater * (0.6 + 0.4 * dot(uAmbient, vec3(0.333)));
      gl_FragColor = vec4(mix(lit, skyColor(vec3(0.0, 1.0, 0.0)) * 0.8, window), 0.92);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
      return;
    }

    vec3 L = normalize(uLightDir);
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);

    // Reflection: sky gradient in the mirrored direction (never below the horizon).
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    vec3 reflection = skyColor(R);
    // Keep the sky's brightness but pull its hue toward the sea's own color.
    float skyLuma = dot(reflection, vec3(0.2126, 0.7152, 0.0722));
    float tintLuma = max(dot(uReflectionTint, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
    reflection = mix(reflection, uReflectionTint * (skyLuma / tintLuma), uReflectionTintStrength);

    // Sun/moon glint: GGX with a tight lobe plus a broad sheen.
    vec3 H = normalize(L + V);
    float NdotH = max(dot(N, H), 0.0);
    float a2 = 0.0016;
    float dn = NdotH * NdotH * (a2 - 1.0) + 1.0;
    float ggx = a2 / (3.14159 * dn * dn);
    float sunUp = smoothstep(-0.02, 0.08, L.y);
    vec3 glint = uLightColor * (ggx * 0.02 + pow(NdotH, 120.0) * 0.18) * sunUp * fresnel * 6.0;

    // Water body: light that went in and came back out, darker with depth.
    // Lit by the light's brightness, not its hue, so the sea keeps its own color.
    vec3 irradiance = vec3(dot(uAmbient + uLightColor * max(L.y, 0.0), vec3(0.2126, 0.7152, 0.0722))) / 3.14159;
    float deepness = 1.0 - exp(-column * 0.22);
    vec3 body = mix(uShallow, uDeep, deepness) * irradiance;
    // Light through the backs of crests, strongest when looking toward the sun.
    float sss = pow(max(dot(V, -L + N * 0.4), 0.0), 4.0) * smoothstep(-0.1, 0.5, vCrest);
    body += uScatter * uLightColor * sss * 0.08;

    vec3 color = mix(body, reflection, fresnel) + glint;

    // How much water the eye looks through: clear in the shallows, opaque in the deep.
    float path = column / max(V.y, 0.08);
    float alpha = 1.0 - exp(-path * uClarity);

    // Shore foam: a soft edge at the waterline plus bands that run up the beach.
    float foamTex = texture2D(uRipples, vWorld.xz / 6.0 + vec2(uTime * 0.01, 0.0)).a;
    float foamTex2 = texture2D(uRipples, vWorld.xz / 2.3 - vec2(0.0, uTime * 0.017)).a;
    float pattern = foamTex * 0.6 + foamTex2 * 0.4;
    float edge = 1.0 - smoothstep(0.0, 0.35, column);
    float wave = sin(column * 5.0 - uTime * 1.3 + pattern * 4.0);
    float bands = smoothstep(0.55, 1.0, wave) * (1.0 - smoothstep(0.2, 1.6, column));
    float foam = smoothstep(0.42, 0.62, pattern + edge * 0.45 + bands * 0.35) * max(edge, bands);
    foam *= 1.0 - smoothstep(60.0, 180.0, dist);
    color = mix(color, uFoam * irradiance * 1.6, foam);
    alpha = max(max(alpha, fresnel * smoothstep(0.0, 0.15, column)), foam);
    // Fade the very edge into the sand so the waterline isn't a hard line.
    alpha *= smoothstep(0.0, 0.06, column + foam * 0.05);

    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Lighter fog than the land, so the sea's color reaches the horizon.
    #ifdef USE_FOG
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth) * uFogAmount);
    #endif
  }
`;
