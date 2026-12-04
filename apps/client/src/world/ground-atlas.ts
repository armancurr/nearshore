import * as THREE from 'three';
import { BEACH_GRASS_START } from './coastal-surface.ts';
import { createGrassCoverage } from './grass-coverage.ts';
import { islandForestField, OPEN_SEA_DEPTH, SEA_LEVEL, smoothstep, type Archipelago, type Clearing } from '@nearshore/sim';

/**
 * Every island's heightmap packed side by side into one RG half-float
 * texture, for shaders that need the ground: R = ground height, G = how
 * densely grass grows (0..1). The water reads the height for its depth and
 * shore foam; the grass field reads both to plant its blades.
 *
 * Per island the shader gets its world rect (originX, originZ, 1 / size) and
 * where its texels sit in the atlas (u0, v0, u span, v span).
 */
export interface GroundAtlas {
  texture: THREE.DataTexture;
  rects: THREE.Vector3[];
  atlas: THREE.Vector4[];
  /** Height outside every island. */
  openSeaHeight: number;
  /** Conservative lookup for any nonzero grass density inside a world-space rectangle. */
  hasGrass(minX: number, minZ: number, maxX: number, maxZ: number): boolean;
}

/** Upper bound for grass roots, shared with the renderer's tile culling. */
export const GRASS_CEILING = 270;

/**
 * GLSL: `groundSample(xz)` → vec2(height, grass density), bilinear; `groundMeshHeight(xz)` →
 * the height on the terrain mesh's triangles. Needs ISLAND_COUNT and OPEN_SEA_HEIGHT defines.
 */
export const GROUND_ATLAS_GLSL = /* glsl */ `
  uniform sampler2D uGround;
  uniform vec3 uIslandRect[ISLAND_COUNT];
  uniform vec4 uIslandAtlas[ISLAND_COUNT];

  vec2 groundSample(vec2 xz) {
    for (int i = 0; i < ISLAND_COUNT; i++) {
      vec2 uv = (xz - uIslandRect[i].xy) * uIslandRect[i].z;
      if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
        return texture2D(uGround, uIslandAtlas[i].xy + uv * uIslandAtlas[i].zw).rg;
      }
    }
    return vec2(OPEN_SEA_HEIGHT, 0.0);
  }

  /**
   * Ground height exactly as the terrain mesh draws it up close: the two
   * triangles of each heightmap cell (split along the +x/-z diagonal, as in
   * terrain.ts), not a bilinear blend, which bulges off the triangles on
   * rough ground and leaves grass hanging in the air or buried.
   */
  float groundMeshHeight(vec2 xz) {
    for (int i = 0; i < ISLAND_COUNT; i++) {
      vec2 uv = (xz - uIslandRect[i].xy) * uIslandRect[i].z;
      if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
        vec2 size = vec2(textureSize(uGround, 0));
        vec2 cells = floor(uIslandAtlas[i].zw * size + 0.5);
        vec2 g = uv * cells;
        vec2 c = min(floor(g), cells - 1.0);
        vec2 f = g - c;
        ivec2 t = ivec2(floor(uIslandAtlas[i].xy * size)) + ivec2(c);
        float a = texelFetch(uGround, t, 0).r;
        float b = texelFetch(uGround, t + ivec2(1, 0), 0).r;
        float d = texelFetch(uGround, t + ivec2(0, 1), 0).r;
        float e = texelFetch(uGround, t + ivec2(1, 1), 0).r;
        return f.x + f.y <= 1.0
          ? a + (b - a) * f.x + (d - a) * f.y
          : e + (d - e) * (1.0 - f.x) + (b - e) * (1.0 - f.y);
      }
    }
    return OPEN_SEA_HEIGHT;
  }
`;

export function groundAtlasUniforms(a: GroundAtlas) {
  return {
    uniforms: {
      uGround: { value: a.texture },
      uIslandRect: { value: a.rects },
      uIslandAtlas: { value: a.atlas },
    },
    defines: { ISLAND_COUNT: a.rects.length, OPEN_SEA_HEIGHT: a.openSeaHeight.toFixed(3) },
  };
}

/** Where grass grows: open ground above the beach, off the trails and pads, thinner in the forest. */
function grassDensity(
  h: number,
  slopeDeg: number,
  trailDistance: number,
  forest: number,
  cleared: boolean,
): number {
  if (cleared) return 0;
  const shore = smoothstep(SEA_LEVEL + BEACH_GRASS_START, SEA_LEVEL + BEACH_GRASS_START + 1.3, h);
  const high = 1 - smoothstep(GRASS_CEILING - 15, GRASS_CEILING, h);
  const flat = 1 - smoothstep(40, 50, slopeDeg);
  const trail = smoothstep(1.7, 2.6, trailDistance);
  // Under the canopy the floor belongs to ferns and undergrowth.
  const open = 1 - smoothstep(0.38, 0.6, forest) * 0.85;
  return shore * high * flat * trail * open;
}

export function createGroundAtlas(archipelago: Archipelago, clearings: readonly Clearing[]): GroundAtlas {
  const islands = archipelago.islands.map((i) => i.terrain);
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
  const toHalf = THREE.DataUtils.toHalfFloat;
  const data = new Uint16Array(width * height * 2);
  const sea = toHalf(-OPEN_SEA_DEPTH);
  for (let i = 0; i < width * height; i++) data[i * 2] = sea;

  const coverage = createGrassCoverage(archipelago.bound, Math.max(...islands.map((t) => t.cellSize)));

  islands.forEach((t, k) => {
    const res = sizes[k]!;
    const { x: ox, y: oy } = placed[k]!;
    const forest = islandForestField(t);
    const near = clearings.filter(
      (c) =>
        c.x + c.radius >= t.originX &&
        c.x - c.radius <= t.originX + t.params.size &&
        c.z + c.radius >= t.originZ &&
        c.z - c.radius <= t.originZ + t.params.size,
    );
    for (let iz = 0; iz < res; iz++) {
      for (let ix = 0; ix < res; ix++) {
        const i = iz * res + ix;
        const h = t.heights[i]!;
        const x = t.originX + ix * t.cellSize;
        const z = t.originZ + iz * t.cellSize;
        let density = 0;
        if (h > SEA_LEVEL + BEACH_GRASS_START) {
          const cleared = near.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < c.radius * c.radius);
          density = grassDensity(h, t.slopeAt(x, z), t.trailDistance[i]!, forest(x, z), cleared);
        }
        const o = ((oy + iz) * width + ox + ix) * 2;
        const grass = toHalf(density);
        data[o] = toHalf(h);
        data[o + 1] = grass;
        if (grass !== 0) coverage.mark(x, z);
      }
    }
  });

  const texture = new THREE.DataTexture(data, width, height, THREE.RGFormat, THREE.HalfFloatType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const rects = islands.map((t) => new THREE.Vector3(t.originX, t.originZ, 1 / t.params.size));
  // Texel centers: vertex 0 sits in the middle of texel 0, the last vertex in the middle of texel res-1.
  const atlas = islands.map((_, k) => {
    const res = sizes[k]!;
    const { x, y } = placed[k]!;
    return new THREE.Vector4((x + 0.5) / width, (y + 0.5) / height, (res - 1) / width, (res - 1) / height);
  });
  return { texture, rects, atlas, openSeaHeight: -OPEN_SEA_DEPTH, hasGrass: coverage.build() };
}
