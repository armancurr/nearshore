import * as THREE from 'three';
import {
  createForestField,
  createNoise2D,
  deriveSeed,
  fbm,
  FOREST_THRESHOLD,
  SEA_LEVEL,
  smoothstep,
  type Terrain,
} from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import { luminanceStats, rampColors, RECOLOR_GLSL, type LuminanceStats } from './recolor.ts';

/**
 * Realistic terrain (§3.1): the sim heightmap rendered as smooth-shaded chunks
 * with a splat shader over photo-scanned CC0 ground textures (Poly Haven, see
 * assets/CREDITS.md and tools/assets/build-terrain.ts).
 *
 * Per vertex the CPU decides how much sand, grass, forest floor, rock and
 * trail goes where (from height, slope, the vegetation forest field and the
 * trail distance field). The shader then blends the layers by their height
 * maps, so pebbles and rock poke through grass instead of fading into it.
 * Each layer's photo is gradient-mapped onto its palette ramp (recolor.ts).
 */

export const TERRAIN_LAYERS = ['sand', 'grass', 'forest', 'rock', 'trail'] as const;
export type TerrainLayer = (typeof TERRAIN_LAYERS)[number];

interface LayerLook {
  /** World size of one texture repeat, in meters. */
  tile: number;
  roughness: number;
}

const LOOK: Record<TerrainLayer, LayerLook> = {
  sand: { tile: 3, roughness: 0.92 },
  grass: { tile: 2.6, roughness: 0.95 },
  forest: { tile: 2.2, roughness: 0.95 },
  rock: { tile: 5, roughness: 0.85 },
  trail: { tile: 2.6, roughness: 0.93 },
};

/** Vertices per chunk side minus one; chunks are frustum-culled on their own. */
const CHUNK_CELLS = 64;
const TEXTURE_SIZE = 1024;

export const TERRAIN_TEXTURE_URL = `${import.meta.env.BASE_URL}assets/terrain/`;

export interface TerrainTextures {
  albedo: THREE.DataArrayTexture;
  /** RG = normal XY, B = height. */
  normal: THREE.DataArrayTexture;
  /** Per layer: albedo brightness stats for gradient mapping. */
  stats: LuminanceStats[];
}

export async function loadTerrainTextures(
  renderer: THREE.WebGLRenderer,
  baseUrl: string = TERRAIN_TEXTURE_URL,
): Promise<TerrainTextures> {
  const stats: LuminanceStats[] = [];
  const load = async (kind: 'albedo' | 'normal', colorSpace: THREE.ColorSpace) => {
    const layers = await Promise.all(
      TERRAIN_LAYERS.map((layer) => loadPixels(`${baseUrl}${layer}_${kind}.webp`)),
    );
    if (kind === 'albedo') stats.push(...layers.map((pixels) => luminanceStats(pixels, 7)));
    const layerBytes = TEXTURE_SIZE * TEXTURE_SIZE * 4;
    const data = new Uint8Array(layerBytes * layers.length);
    layers.forEach((pixels, i) => data.set(pixels, i * layerBytes));
    const texture = new THREE.DataArrayTexture(data, TEXTURE_SIZE, TEXTURE_SIZE, layers.length);
    texture.format = THREE.RGBAFormat;
    texture.type = THREE.UnsignedByteType;
    texture.colorSpace = colorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    return texture;
  };
  const [albedo, normal] = await Promise.all([
    load('albedo', THREE.SRGBColorSpace),
    load('normal', THREE.NoColorSpace),
  ]);
  return { albedo, normal, stats };
}

/** Decodes an image to raw RGBA, bottom row first (GL texture convention). */
async function loadPixels(url: string): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`terrain texture ${url}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), {
    imageOrientation: 'flipY',
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  if (bitmap.width !== TEXTURE_SIZE || bitmap.height !== TEXTURE_SIZE) {
    throw new Error(`terrain texture ${url}: expected ${TEXTURE_SIZE}px, got ${bitmap.width}×${bitmap.height}`);
  }
  const canvas = new OffscreenCanvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, TEXTURE_SIZE, TEXTURE_SIZE).data;
}

export function createTerrainMesh(terrain: Terrain, textures: TerrainTextures, palette: Palette): THREE.Group {
  const { resolution: n } = terrain.params;
  const { heights, cellSize, origin } = terrain;
  const count = n * n;

  // Per-vertex data for the whole grid; chunks copy their window out of it.
  const normals = new Float32Array(count * 3);
  const splat = new Uint8Array(count * 4);
  const extra = new Uint8Array(count * 3);

  const forest = createForestField(terrain.seed);
  const variationNoise = createNoise2D(deriveSeed(terrain.seed, 200));
  const edgeNoise = createNoise2D(deriveSeed(terrain.seed, 201));
  const h = (ix: number, iz: number) =>
    heights[Math.min(n - 1, Math.max(0, iz)) * n + Math.min(n - 1, Math.max(0, ix))]!;
  const { halfWidth } = terrain.params.trails;
  const summitY = terrain.trails.summit.y;

  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const i = iz * n + ix;
      const x = origin + ix * cellSize;
      const z = origin + iz * cellSize;
      const y = heights[i]!;

      const dx = (h(ix + 1, iz) - h(ix - 1, iz)) / (2 * cellSize);
      const dz = (h(ix, iz + 1) - h(ix, iz - 1)) / (2 * cellSize);
      const len = Math.hypot(dx, 1, dz);
      normals[i * 3] = -dx / len;
      normals[i * 3 + 1] = 1 / len;
      normals[i * 3 + 2] = -dz / len;
      const slopeDeg = (Math.acos(1 / len) * 180) / Math.PI;

      const edge = fbm(edgeNoise, x / 14, z / 14, 3);
      // Bare rock on the steepest flanks and in patches near the summit.
      const rock = Math.max(
        smoothstep(29, 38, slopeDeg + edge * 7),
        smoothstep(summitY - 10, summitY + 2, y + edge * 8) * 0.6,
      );
      const sand = smoothstep(2.7, 1.5, y + edge * 0.8);
      const forestFloor = smoothstep(FOREST_THRESHOLD - 0.1, FOREST_THRESHOLD + 0.06, forest(x, z) + edge * 0.05);
      let rem = 1 - rock;
      const wSand = sand * rem;
      rem -= wSand;
      const wForest = forestFloor * rem;
      const wGrass = rem - wForest;
      splat[i * 4] = Math.round(wSand * 255);
      splat[i * 4 + 1] = Math.round(wGrass * 255);
      splat[i * 4 + 2] = Math.round(wForest * 255);
      splat[i * 4 + 3] = Math.round(rock * 255);

      const trail = 1 - smoothstep(halfWidth - 0.5, halfWidth + 1.2, terrain.trailDistance[i]! + edge * 0.6);
      // Concave ground (gullies, valley floors) reads darker; ridges a little lighter.
      const lap = (h(ix + 2, iz) + h(ix - 2, iz) + h(ix, iz + 2) + h(ix, iz - 2) - 4 * y) / (4 * cellSize * cellSize);
      const cavity = Math.max(-0.5, Math.min(0.5, lap * 0.6));
      const variation = fbm(variationNoise, x / 45, z / 45, 3);
      extra[i * 3] = Math.round(trail * 255);
      extra[i * 3 + 1] = Math.round((variation * 0.5 + 0.5) * 255);
      extra[i * 3 + 2] = Math.round((cavity + 0.5) * 255);
    }
  }

  const material = createTerrainMaterial(textures, palette);
  const group = new THREE.Group();
  group.name = 'terrain';

  // One shared index buffer: every chunk has the same topology.
  const side = CHUNK_CELLS + 1;
  const index: number[] = [];
  for (let z = 0; z < CHUNK_CELLS; z++) {
    for (let x = 0; x < CHUNK_CELLS; x++) {
      const a = z * side + x;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;
      // Counter-clockwise seen from above (+y).
      index.push(a, c, b, b, c, d);
    }
  }
  const indexAttr = new THREE.BufferAttribute(new Uint16Array(index), 1);

  for (let cz = 0; cz < n - 1; cz += CHUNK_CELLS) {
    for (let cx = 0; cx < n - 1; cx += CHUNK_CELLS) {
      const positions = new Float32Array(side * side * 3);
      const chunkNormals = new Float32Array(side * side * 3);
      const chunkSplat = new Uint8Array(side * side * 4);
      const chunkExtra = new Uint8Array(side * side * 3);
      for (let z = 0; z < side; z++) {
        for (let x = 0; x < side; x++) {
          const gx = Math.min(cx + x, n - 1);
          const gz = Math.min(cz + z, n - 1);
          const src = gz * n + gx;
          const dst = z * side + x;
          positions[dst * 3] = origin + gx * cellSize;
          positions[dst * 3 + 1] = heights[src]!;
          positions[dst * 3 + 2] = origin + gz * cellSize;
          chunkNormals.set(normals.subarray(src * 3, src * 3 + 3), dst * 3);
          chunkSplat.set(splat.subarray(src * 4, src * 4 + 4), dst * 4);
          chunkExtra.set(extra.subarray(src * 3, src * 3 + 3), dst * 3);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex(indexAttr);
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(chunkNormals, 3));
      geometry.setAttribute('aSplat', new THREE.BufferAttribute(chunkSplat, 4, true));
      geometry.setAttribute('aExtra', new THREE.BufferAttribute(chunkExtra, 3, true));
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();

      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.name = `terrain:${cx / CHUNK_CELLS},${cz / CHUNK_CELLS}`;
      group.add(mesh);
    }
  }
  return group;
}

function createTerrainMaterial(textures: TerrainTextures, palette: Palette): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  const ramps = TERRAIN_LAYERS.map((layer) => rampColors(palette.terrain[layer]));
  const uniforms = {
    uTerrainAlbedo: { value: textures.albedo },
    uTerrainNormal: { value: textures.normal },
    uTerrainTile: { value: TERRAIN_LAYERS.map((l) => LOOK[l].tile) },
    uTerrainRoughness: { value: TERRAIN_LAYERS.map((l) => LOOK[l].roughness) },
    uRampDark: { value: ramps.map((r) => r[0]) },
    uRampMid: { value: ramps.map((r) => r[1]) },
    uRampLight: { value: ramps.map((r) => r[2]) },
    uLumaStats: { value: textures.stats },
    uSeabedTint: { value: new THREE.Color(palette.terrain.seabed) },
    uSeaLevel: { value: SEA_LEVEL },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec4 aSplat;
        attribute vec3 aExtra;
        varying vec4 vSplat;
        varying vec3 vExtra;
        varying vec3 vTerrainPos;
        varying vec3 vTerrainNormal;`,
      )
      .replace(
        '#include <fog_vertex>',
        /* glsl */ `#include <fog_vertex>
        vTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);
        vSplat = aSplat;
        vExtra = aExtra;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TERRAIN_FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', TERRAIN_FRAGMENT_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = terrainRough;')
      .replace(
        '#include <normal_fragment_maps>',
        'normal = normalize((viewMatrix * vec4(terrainN, 0.0)).xyz);',
      );
  };
  material.customProgramCacheKey = () => 'nearshore-terrain';
  return material;
}

const TERRAIN_FRAGMENT_PARS = /* glsl */ `
uniform sampler2DArray uTerrainAlbedo;
uniform sampler2DArray uTerrainNormal;
uniform float uTerrainTile[5];
uniform float uTerrainRoughness[5];
uniform vec3 uRampDark[5];
uniform vec3 uRampMid[5];
uniform vec3 uRampLight[5];
uniform vec2 uLumaStats[5];
${RECOLOR_GLSL}
uniform vec3 uSeabedTint;
uniform float uSeaLevel;
varying vec4 vSplat;
varying vec3 vExtra;
varying vec3 vTerrainPos;
varying vec3 vTerrainNormal;

struct TerrainSample {
  vec3 albedo;
  vec3 normal;
  float height;
};

// ~37 degree rotation, used for the second, larger anti-tiling sample.
vec2 terrainRotate(vec2 p) {
  return vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
}

// Top-down projection; textureGrad keeps mip selection valid inside branches.
TerrainSample terrainPlanar(float layer, float tile, vec3 pos, vec3 dpx, vec3 dpy, vec3 N, float farMix) {
  vec2 uv = pos.xz / tile;
  vec2 gx = dpx.xz / tile;
  vec2 gy = dpy.xz / tile;
  vec4 a = textureGrad(uTerrainAlbedo, vec3(uv, layer), gx, gy);
  vec4 n = textureGrad(uTerrainNormal, vec3(uv, layer), gx, gy);
  vec2 uv2 = terrainRotate(uv) * 0.29 + 0.37;
  vec4 a2 = textureGrad(uTerrainAlbedo, vec3(uv2, layer), terrainRotate(gx) * 0.29, terrainRotate(gy) * 0.29);
  TerrainSample s;
  s.albedo = mix(a.rgb, a2.rgb, farMix);
  vec2 t = n.xy * 2.0 - 1.0;
  s.normal = normalize(vec3(N.x + t.x, N.y, N.z + t.y));
  s.height = n.b;
  return s;
}

// Triplanar projection for cliffs, so rock doesn't smear on steep faces. The
// projection weights come from the true triangle normal G (smoothed vertex
// normals can lie about steep faces and stretch the texture into streaks).
TerrainSample terrainTriplanar(float layer, float tile, vec3 pos, vec3 dpx, vec3 dpy, vec3 N, vec3 G) {
  vec3 bw = pow(abs(G), vec3(6.0));
  bw /= bw.x + bw.y + bw.z;
  vec3 p = pos / tile;
  vec3 gx = dpx / tile;
  vec3 gy = dpy / tile;
  vec4 aX = textureGrad(uTerrainAlbedo, vec3(p.zy, layer), gx.zy, gy.zy);
  vec4 aY = textureGrad(uTerrainAlbedo, vec3(p.xz, layer), gx.xz, gy.xz);
  vec4 aZ = textureGrad(uTerrainAlbedo, vec3(p.xy, layer), gx.xy, gy.xy);
  vec4 nX = textureGrad(uTerrainNormal, vec3(p.zy, layer), gx.zy, gy.zy);
  vec4 nY = textureGrad(uTerrainNormal, vec3(p.xz, layer), gx.xz, gy.xz);
  vec4 nZ = textureGrad(uTerrainNormal, vec3(p.xy, layer), gx.xy, gy.xy);
  vec2 tX = nX.xy * 2.0 - 1.0;
  vec2 tY = nY.xy * 2.0 - 1.0;
  vec2 tZ = nZ.xy * 2.0 - 1.0;
  vec3 wX = vec3(N.x, N.y + tX.y, N.z + tX.x);
  vec3 wY = vec3(N.x + tY.x, N.y, N.z + tY.y);
  vec3 wZ = vec3(N.x + tZ.x, N.y + tZ.y, N.z);
  TerrainSample s;
  s.albedo = aX.rgb * bw.x + aY.rgb * bw.y + aZ.rgb * bw.z;
  s.normal = normalize(wX * bw.x + wY * bw.y + wZ * bw.z);
  s.height = nX.b * bw.x + nY.b * bw.y + nZ.b * bw.z;
  return s;
}
`;

const TERRAIN_FRAGMENT_MAIN = /* glsl */ `
vec3 tPos = vTerrainPos;
vec3 tN = normalize(vTerrainNormal);
vec3 dpx = dFdx(tPos);
vec3 dpy = dFdy(tPos);
vec3 gN = normalize(cross(dpx, dpy));
gN *= sign(dot(gN, tN));
float trail = vExtra.x;
float variation = vExtra.y * 2.0 - 1.0;
float cavity = vExtra.z * 2.0 - 1.0;
float farMix = clamp(0.4 + variation * 0.35, 0.0, 1.0);

float w[5];
w[0] = vSplat.x * (1.0 - trail);
w[1] = vSplat.y * (1.0 - trail);
w[2] = vSplat.z * (1.0 - trail);
w[3] = vSplat.w * (1.0 - trail);
w[4] = trail;

TerrainSample ts[5];
for (int i = 0; i < 5; i++) ts[i] = TerrainSample(vec3(0.0), tN, 0.0);
if (w[0] > 0.004) ts[0] = terrainPlanar(0.0, uTerrainTile[0], tPos, dpx, dpy, tN, farMix);
if (w[1] > 0.004) ts[1] = terrainPlanar(1.0, uTerrainTile[1], tPos, dpx, dpy, tN, farMix);
if (w[2] > 0.004) ts[2] = terrainPlanar(2.0, uTerrainTile[2], tPos, dpx, dpy, tN, farMix);
if (w[3] > 0.004) ts[3] = terrainTriplanar(3.0, uTerrainTile[3], tPos, dpx, dpy, tN, gN);
if (w[4] > 0.004) ts[4] = terrainPlanar(4.0, uTerrainTile[4], tPos, dpx, dpy, tN, farMix * 0.5);

// Height-based blend: the taller texel wins near a transition.
float sc[5];
float top = 0.0;
for (int i = 0; i < 5; i++) {
  sc[i] = w[i] > 0.004 ? w[i] + ts[i].height * 0.5 : -10.0;
  top = max(top, sc[i]);
}
float total = 0.0;
for (int i = 0; i < 5; i++) {
  sc[i] = max(sc[i] - top + 0.2, 0.0);
  total += sc[i];
}
vec3 terrainAlbedo = vec3(0.0);
vec3 terrainN = vec3(0.0);
float terrainRough = 0.0;
for (int i = 0; i < 5; i++) {
  float b = sc[i] / max(total, 1e-4);
  terrainAlbedo += recolor(ts[i].albedo, uRampDark[i], uRampMid[i], uRampLight[i], uLumaStats[i]) * b;
  terrainN += ts[i].normal * b;
  terrainRough += uTerrainRoughness[i] * b;
}
terrainN = normalize(terrainN);

// Large-scale variation and cavity darkening so distant ground isn't uniform.
terrainAlbedo *= 1.0 + variation * 0.12;
terrainAlbedo *= 1.0 - 0.3 * max(cavity, 0.0) + 0.08 * max(-cavity, 0.0);

// Wet sand at the waterline; tinted, darker seabed below it.
float wet = smoothstep(uSeaLevel + 0.9, uSeaLevel + 0.05, tPos.y);
terrainAlbedo *= mix(1.0, 0.62, wet);
terrainRough = mix(terrainRough, 0.4, wet * 0.8);
terrainAlbedo *= mix(vec3(1.0), uSeabedTint, smoothstep(uSeaLevel, uSeaLevel - 4.0, tPos.y));

diffuseColor.rgb *= terrainAlbedo;
`;
