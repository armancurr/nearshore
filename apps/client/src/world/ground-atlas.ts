import * as THREE from 'three';
import { islandForestField, OPEN_SEA_DEPTH, smoothstep, type Archipelago, type Clearing } from '@nearshore/sim';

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
}

/** GLSL: `groundSample(xz)` → vec2(height, grass density). Needs ISLAND_COUNT and OPEN_SEA_HEIGHT defines. */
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
  const shore = smoothstep(1.3, 2.4, h);
  const high = 1 - smoothstep(70, 85, h);
  const flat = 1 - smoothstep(30, 40, slopeDeg);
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
        if (h > 1.2) {
          const cleared = near.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < c.radius * c.radius);
          density = grassDensity(h, t.slopeAt(x, z), t.trailDistance[i]!, forest(x, z), cleared);
        }
        const o = ((oy + iz) * width + ox + ix) * 2;
        data[o] = toHalf(h);
        data[o + 1] = toHalf(density);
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
  return { texture, rects, atlas, openSeaHeight: -OPEN_SEA_DEPTH };
}
