import * as THREE from 'three';
import { assetUrl } from '../render/asset-url.ts';
import {
  islandForestField,
  createNoise2D,
  deriveSeed,
  fbm,
  FOREST_THRESHOLD,
  SEA_LEVEL,
  smoothstep,
  type Terrain,
} from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';
import { BEACH_GRASS_START, COASTAL_SURFACE_GLSL } from './coastal-surface.ts';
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
/**
 * Level of detail per chunk: every `step`-th vertex from `distance` on
 * (measured from the chunk's middle). Bands are wider than a chunk, so two
 * neighbors are never more than one level apart.
 *
 * Every level hangs a skirt down its edges, deep enough to cover the
 * T-junction gap against a neighbor one level finer or coarser, so the sky
 * never shows through the ground.
 */
const LODS: readonly { step: number; distance: number }[] = [
  { step: 1, distance: 0 },
  { step: 2, distance: 200 },
  { step: 4, distance: 420 },
  { step: 8, distance: 900 },
];
/**
 * THREE.LOD hysteresis is a fraction of the switch distance. (It was 20,
 * which made a level stay forever once it had been picked: chunks seen
 * from afar stayed coarse up close, with holes and floating grass.)
 */
const LOD_HYSTERESIS = 0.08;
/** Skirt depth on top of the measured edge gap, in meters. */
const SKIRT_MARGIN = 0.6;

export interface TerrainTextures {
  albedo: THREE.DataArrayTexture;
  /** RG = normal XY, B = height. */
  normal: THREE.DataArrayTexture;
  /** Per layer: albedo brightness stats for gradient mapping. */
  stats: LuminanceStats[];
}

export async function loadTerrainTextures(
  anisotropy: number,
  detail: boolean,
): Promise<TerrainTextures> {
  const size = detail ? 2048 : 1024;
  const directory = detail ? 'terrain-ultra' : 'terrain';
  const stats: LuminanceStats[] = [];
  const load = async (kind: 'albedo' | 'normal', colorSpace: THREE.ColorSpace) => {
    const layerBytes = size * size * 4;
    const data = new Uint8Array(layerBytes * TERRAIN_LAYERS.length);
    await Promise.all(TERRAIN_LAYERS.map(async (layer, i) => {
      const pixels = await loadPixels(assetUrl(`${directory}/${layer}_${kind}.webp`), size);
      if (kind === 'albedo') stats[i] = luminanceStats(pixels, detail ? 14 : 7);
      data.set(pixels, i * layerBytes);
    }));
    const texture = new THREE.DataArrayTexture(data, size, size, TERRAIN_LAYERS.length);
    texture.format = THREE.RGBAFormat;
    texture.type = THREE.UnsignedByteType;
    texture.colorSpace = colorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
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
async function loadPixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`terrain texture ${url}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), {
    imageOrientation: 'flipY',
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  try {
    if (bitmap.width !== size || bitmap.height !== size) {
      throw new Error(`terrain texture ${url}: expected ${size}px, got ${bitmap.width}×${bitmap.height}`);
    }
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, size, size).data;
  } finally {
    bitmap.close();
  }
}

export function createTerrainMesh(terrain: Terrain, material: THREE.MeshStandardMaterial, lodScale: number): THREE.Group {
  const { resolution: n } = terrain.params;
  const { heights, cellSize, originX, originZ } = terrain;
  const count = n * n;

  // Per-vertex data for the whole grid; chunks copy their window out of it.
  const normals = new Float32Array(count * 3);
  const splat = new Uint8Array(count * 4);
  const extra = new Uint8Array(count * 3);

  const forest = islandForestField(terrain);
  const variationNoise = createNoise2D(deriveSeed(terrain.seed, 200));
  const edgeNoise = createNoise2D(deriveSeed(terrain.seed, 201));
  const h = (ix: number, iz: number) =>
    heights[Math.min(n - 1, Math.max(0, iz)) * n + Math.min(n - 1, Math.max(0, ix))]!;
  const { halfWidth } = terrain.params.trails;
  const summitY = terrain.trails.summit.y;

  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const i = iz * n + ix;
      const x = originX + ix * cellSize;
      const z = originZ + iz * cellSize;
      const y = heights[i]!;

      const dx = (h(ix + 1, iz) - h(ix - 1, iz)) / (2 * cellSize);
      const dz = (h(ix, iz + 1) - h(ix, iz - 1)) / (2 * cellSize);
      const len = Math.hypot(dx, 1, dz);
      normals[i * 3] = -dx / len;
      normals[i * 3 + 1] = 1 / len;
      normals[i * 3 + 2] = -dz / len;
      const slopeDeg = (Math.acos(1 / len) * 180) / Math.PI;

      const edge = fbm(edgeNoise, x / 14, z / 14, 3);
      // Bare rock only where the ground is too steep to walk up (the cliffs, past
      // PLAYER_MOVEMENT.maxSlopeDeg): every slope you can walk on is green, so the
      // rock reads as the wall it is. A little shows through on the summit.
      const rock = Math.max(
        smoothstep(43, 52, slopeDeg + edge * 6),
        smoothstep(summitY - 6, summitY + 4, y + edge * 8) * 0.25,
      );
      const sand = 1 - smoothstep(SEA_LEVEL + BEACH_GRASS_START - 0.55, SEA_LEVEL + BEACH_GRASS_START + 1.1, y + edge * 0.45);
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

  const group = new THREE.Group();
  group.name = 'terrain';

  const indexCache = new Map<number, THREE.BufferAttribute>();
  const gridIndex = (cells: number) => {
    let attr = indexCache.get(cells);
    if (attr) return attr;
    const side = cells + 1;
    const index: number[] = [];
    for (let z = 0; z < cells; z++) {
      for (let x = 0; x < cells; x++) {
        const a = z * side + x;
        const b = a + 1;
        const c = a + side;
        const d = c + 1;
        // Counter-clockwise seen from above (+y).
        index.push(a, c, b, b, c, d);
      }
    }
    // Skirt: one quad hanging under every edge segment (vertices after the grid).
    {
      const ring = edgeRing(cells);
      const base = side * side;
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % ring.length]!;
        const a2 = base + k;
        const b2 = base + ((k + 1) % ring.length);
        index.push(a, b, a2, b, b2, a2, a, a2, b, b, a2, b2);
      }
    }
    attr = new THREE.BufferAttribute(new Uint16Array(index), 1);
    indexCache.set(cells, attr);
    return attr;
  };

  const gridAt = (cx: number, cz: number, x: number, z: number) => {
    const gx = Math.min(cx + x, n - 1);
    const gz = Math.min(cz + z, n - 1);
    return { gx, gz, src: gz * n + gx };
  };

  /**
   * How far each level's edge can sit from its neighbors' edges: along every
   * chunk side, the gap between this level's straight edge segments and those
   * of the levels one finer and one coarser.
   */
  const skirtDepths = (cx: number, cz: number): number[] => {
    const sides: Float32Array[] = [];
    for (const [ox, oz, ax, az] of [
      [0, 0, 1, 0],
      [0, CHUNK_CELLS, 1, 0],
      [0, 0, 0, 1],
      [CHUNK_CELLS, 0, 0, 1],
    ] as const) {
      const f = new Float32Array(CHUNK_CELLS + 1);
      for (let k = 0; k <= CHUNK_CELLS; k++) f[k] = heights[gridAt(cx, cz, ox + ax * k, oz + az * k).src]!;
      sides.push(f);
    }
    const edgeAt = (f: Float32Array, step: number, k: number) => {
      const a = Math.floor(k / step) * step;
      const b = Math.min(a + step, CHUNK_CELLS);
      return a === b ? f[a]! : f[a]! + (f[b]! - f[a]!) * ((k - a) / (b - a));
    };
    return LODS.map((level, i) => {
      let gap = 0;
      for (const j of [i - 1, i + 1]) {
        const other = LODS[j];
        if (!other) continue;
        for (const f of sides) {
          for (let k = 0; k <= CHUNK_CELLS; k++) {
            gap = Math.max(gap, Math.abs(edgeAt(f, level.step, k) - edgeAt(f, other.step, k)));
          }
        }
      }
      return gap + SKIRT_MARGIN;
    });
  };

  /** Chunk geometry relative to (px, py, pz), so the LOD object can sit at the chunk's middle. */
  const chunkGeometry = (cx: number, cz: number, step: number, skirtDepth: number, px: number, py: number, pz: number) => {
    const cells = CHUNK_CELLS / step;
    const side = cells + 1;
    const ring = edgeRing(cells);
    const total = side * side + ring.length;
    const positions = new Float32Array(total * 3);
    const chunkNormals = new Float32Array(total * 3);
    const chunkSplat = new Uint8Array(total * 4);
    const chunkExtra = new Uint8Array(total * 3);
    const copy = (src: number, dst: number, gx: number, gz: number, drop: number) => {
      positions[dst * 3] = originX + gx * cellSize - px;
      positions[dst * 3 + 1] = heights[src]! - drop - py;
      positions[dst * 3 + 2] = originZ + gz * cellSize - pz;
      chunkNormals.set(normals.subarray(src * 3, src * 3 + 3), dst * 3);
      chunkSplat.set(splat.subarray(src * 4, src * 4 + 4), dst * 4);
      chunkExtra.set(extra.subarray(src * 3, src * 3 + 3), dst * 3);
    };
    for (let z = 0; z < side; z++) {
      for (let x = 0; x < side; x++) {
        const { gx, gz, src } = gridAt(cx, cz, x * step, z * step);
        copy(src, z * side + x, gx, gz, 0);
      }
    }
    ring.forEach((v, k) => {
      const { gx, gz, src } = gridAt(cx, cz, (v % side) * step, Math.floor(v / side) * step);
      copy(src, side * side + k, gx, gz, skirtDepth);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(gridIndex(cells));
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(chunkNormals, 3));
    geometry.setAttribute('aSplat', new THREE.BufferAttribute(chunkSplat, 4, true));
    geometry.setAttribute('aExtra', new THREE.BufferAttribute(chunkExtra, 3, true));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  };

  for (let cz = 0; cz < n - 1; cz += CHUNK_CELLS) {
    for (let cx = 0; cx < n - 1; cx += CHUNK_CELLS) {
      const lod = new THREE.LOD();
      lod.name = `terrain:${terrain.seed}:${cx / CHUNK_CELLS},${cz / CHUNK_CELLS}`;
      const mid = gridAt(cx, cz, CHUNK_CELLS / 2, CHUNK_CELLS / 2);
      const px = originX + mid.gx * cellSize;
      const pz = originZ + mid.gz * cellSize;
      // Anchored at the ground's height, so the switch distance is the real 3D distance.
      const py = heights[mid.src]!;
      lod.position.set(px, py, pz);
      const depths = skirtDepths(cx, cz);
      LODS.forEach((level, i) => {
        const mesh = new THREE.Mesh(chunkGeometry(cx, cz, level.step, depths[i]!, px, py, pz), material);
        mesh.receiveShadow = true;
        mesh.castShadow = level.step === 1;
        lod.addLevel(mesh, level.distance * lodScale, LOD_HYSTERESIS);
      });
      group.add(lod);
    }
  }
  return group;
}

/** Grid indices around the edge of a (cells+1)² grid, in order. */
function edgeRing(cells: number): number[] {
  const side = cells + 1;
  const out: number[] = [];
  for (let x = 0; x < cells; x++) out.push(x);
  for (let z = 0; z < cells; z++) out.push(z * side + cells);
  for (let x = cells; x > 0; x--) out.push(cells * side + x);
  for (let z = cells; z > 0; z--) out.push(z * side);
  return out;
}

export function createTerrainMaterial(textures: TerrainTextures, palette: Palette, detail: boolean) {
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
    uRainWetness: { value: 0 },
    uShoreTime: { value: 0 },
    uShoreSwell: { value: 1 },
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
      .replace('#include <common>', `#include <common>\n${detail ? '#define TERRAIN_DETAIL 1\n' : ''}${TERRAIN_FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', TERRAIN_FRAGMENT_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = terrainRough;')
      .replace(
        '#include <normal_fragment_maps>',
        'normal = normalize((viewMatrix * vec4(terrainN, 0.0)).xyz);',
      );
  };
  material.customProgramCacheKey = () => `nearshore-terrain-${detail}`;
  return {
    material,
    updateWeather(seconds: number, swell: number, rain: number, dt: number) {
      uniforms.uShoreTime.value = seconds;
      uniforms.uShoreSwell.value = swell;
      const wetness = uniforms.uRainWetness.value;
      const response = rain > wetness ? 1.3 : 0.14;
      uniforms.uRainWetness.value += (rain - wetness) * (1 - Math.exp(-response * dt));
    },
  };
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
uniform float uRainWetness;
uniform float uShoreTime;
uniform float uShoreSwell;
${COASTAL_SURFACE_GLSL}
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

// Short-range parallax from the native scan's height channel. Explicit
// gradients keep the displaced lookup stable under camera motion.
vec2 reliefUv(vec2 uv, vec2 dx, vec2 dy, vec3 eye, float layer, float amount) {
  #ifdef TERRAIN_DETAIL
    if (amount > 0.001) {
      float height = textureGrad(uTerrainNormal, vec3(uv, layer), dx, dy).b;
      return uv + eye.xy / max(abs(eye.z), 0.33) * (height - 0.5) * amount;
    }
  #endif
  return uv;
}

// Top-down projection; textureGrad keeps mip selection valid inside branches.
TerrainSample terrainPlanar(float layer, float tile, vec3 pos, vec3 dpx, vec3 dpy, vec3 N, float farMix) {
  vec2 uv = pos.xz / tile;
  vec2 gx = dpx.xz / tile;
  vec2 gy = dpy.xz / tile;
  #ifdef TERRAIN_DETAIL
    vec3 toEye = cameraPosition - pos;
    float distanceToEye = length(toEye);
    float relief = (layer > 3.5 ? 0.025 : 0.012) * (1.0 - smoothstep(2.0, 14.0, distanceToEye));
    uv = reliefUv(uv, gx, gy, toEye.xzy / max(distanceToEye, 0.001), layer, relief);
  #endif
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
  vec2 uvX = p.zy;
  vec2 uvY = p.xz;
  vec2 uvZ = p.xy;
  #ifdef TERRAIN_DETAIL
    vec3 toEye = cameraPosition - pos;
    float distanceToEye = length(toEye);
    vec3 eye = toEye / max(distanceToEye, 0.001);
    float relief = 0.032 * (1.0 - smoothstep(3.0, 21.0, distanceToEye));
    uvX = reliefUv(uvX, gx.zy, gy.zy, eye.zyx, layer, relief * smoothstep(0.1, 0.45, bw.x));
    uvY = reliefUv(uvY, gx.xz, gy.xz, eye.xzy, layer, relief * smoothstep(0.1, 0.45, bw.y));
    uvZ = reliefUv(uvZ, gx.xy, gy.xy, eye.xyz, layer, relief * smoothstep(0.1, 0.45, bw.z));
  #endif
  vec4 aX = textureGrad(uTerrainAlbedo, vec3(uvX, layer), gx.zy, gy.zy);
  vec4 aY = textureGrad(uTerrainAlbedo, vec3(uvY, layer), gx.xz, gy.xz);
  vec4 aZ = textureGrad(uTerrainAlbedo, vec3(uvZ, layer), gx.xy, gy.xy);
  vec4 nX = textureGrad(uTerrainNormal, vec3(uvX, layer), gx.zy, gy.zy);
  vec4 nY = textureGrad(uTerrainNormal, vec3(uvY, layer), gx.xz, gy.xz);
  vec4 nZ = textureGrad(uTerrainNormal, vec3(uvZ, layer), gx.xy, gy.xy);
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
  // Pure gradient map: the photo gives detail, the palette gives every color.
  terrainAlbedo += recolor(ts[i].albedo, uRampDark[i], uRampMid[i], uRampLight[i], uLumaStats[i]) * b;
  terrainN += ts[i].normal * b;
  terrainRough += uTerrainRoughness[i] * b;
}
terrainN = normalize(terrainN);

#ifdef TERRAIN_DETAIL
  // A second scale of the authored surface adds grain to close-up ground.
  // Compute gradients before the distance branch to keep mip selection stable.
  vec2 microDx = dFdx(tPos.xz) * 4.0;
  vec2 microDy = dFdy(tPos.xz) * 4.0;
  float closeDetail = (1.0 - smoothstep(3.0, 22.0, distance(cameraPosition, tPos))) * smoothstep(0.4, 0.8, gN.y);
  if (closeDetail > 0.0) {
    int dominant = 0;
    for (int i = 1; i < 5; i++) if (sc[i] > sc[dominant]) dominant = i;
    vec3 grain = textureGrad(uTerrainNormal, vec3(tPos.xz * 4.0, float(dominant)), microDx, microDy).rgb;
    terrainN = normalize(terrainN + vec3(grain.x * 2.0 - 1.0, 0.0, grain.y * 2.0 - 1.0) * closeDetail * 0.22);
    terrainRough = clamp(terrainRough + (grain.b - 0.5) * closeDetail * 0.14, 0.0, 1.0);
  }
#endif

// Large-scale variation and cavity darkening so distant ground isn't uniform.
terrainAlbedo *= 1.0 + variation * 0.12;
terrainAlbedo *= 1.0 - 0.3 * max(cavity, 0.0) + 0.08 * max(-cavity, 0.0);

// Run-up darkens porous sand above the waterline. Dampness persists above the moving thin film.
float runup = shoreRunup(tPos.xz, uShoreTime, uShoreSwell);
float shoreMask = smoothstep(0.45, 0.9, gN.y);
float wetFilm = (1.0 - smoothstep(0.03, 0.28, tPos.y - uSeaLevel - runup)) * shoreMask;
float wetSand = (1.0 - smoothstep(0.18, 0.88 + variation * 0.2, tPos.y - uSeaLevel)) * shoreMask;
float wet = max(wetFilm, wetSand * 0.55);
float damp = uRainWetness * mix(0.28, 0.85, smoothstep(0.15, 0.9, gN.y));
wet = max(wet, damp);
terrainAlbedo *= mix(1.0, 0.69, wet);
terrainRough = mix(terrainRough, 0.33, wet * 0.78);
// Broaden highlights when micro-detail would otherwise shimmer below a pixel.
vec3 filteredNormalWidth = fwidth(terrainN);
terrainRough = sqrt(min(1.0, terrainRough * terrainRough + dot(filteredNormalWidth, filteredNormalWidth) * 0.25));
terrainAlbedo = mix(terrainAlbedo, uSeabedTint * 0.6, (1.0 - smoothstep(uSeaLevel - 4.0, uSeaLevel, tPos.y)) * 0.52);

diffuseColor.rgb *= terrainAlbedo;
`;
