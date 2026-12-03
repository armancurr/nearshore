import * as THREE from 'three';
import { assetUrl } from '../render/asset-url.ts';
import { GROUND_DETAIL_LAYER, REFLECTED_VEGETATION_LAYER } from '../render/layers.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { VegetationCategory, VegetationSetDef } from '@nearshore/content';
import { scatterLayer, SEA_LEVEL, type Terrain } from '@nearshore/sim';
import type { Palette, VegetationLook } from '../theme/palette.ts';
import { rampColors, RECOLOR_GLSL, textureStats } from './recolor.ts';
import { tameGltfMaterials } from './gltf-materials.ts';
import type { WaterLighting } from './water.ts';

/**
 * Instanced vegetation (§6.4): Stylized Nature MegaKit plants, photoscanned
 * rocks and procedural grass.
 *
 * Every vegetation category gets one shared rendering treatment (§3.1): draw
 * distance with a grow-in fade, shadow range and wind sway. Instances are
 * streamed around the camera: only the ones in range and inside the view
 * frustum are written to the GPU buffers, so draw calls stay at one per
 * model part and nothing behind the camera is drawn.
 *
 * Trees and boulders are drawn as far as the fog lets you see, with their
 * lightest model past the last LOD distance, so a far island shows the same
 * trees you'll walk under (no stand-in shapes that swap out as you get close).
 */

interface Treatment {
  /** Instances further than this are not drawn. */
  drawDistance: number;
  /** Instances shrink away over this last part of the draw distance, in meters. */
  fadeBand: number;
  /** Instances within this range cast sun shadows (0 = never). */
  shadowDistance: number;
  /** Sway strength; displacement grows with height above the base. */
  wind: number;
  /** Models with `<name>_lod1`, `<name>_lod2` variants switch to them beyond these distances. */
  lods: readonly number[];
}

/**
 * The clear-day fog ends at 1000 m (palette.lighting.day.fogFar): trees and
 * boulders fade out only where the fog has already swallowed them.
 */
const TREATMENT: Record<VegetationCategory, Treatment> = {
  tree: { drawDistance: 1000, fadeBand: 80, shadowDistance: 70, wind: 0.0035, lods: [45, 110] },
  rock: { drawDistance: 650, fadeBand: 80, shadowDistance: 60, wind: 0, lods: [] },
  bush: { drawDistance: 130, fadeBand: 30, shadowDistance: 35, wind: 0.02, lods: [18, 50] },
  ground: { drawDistance: 55, fadeBand: 11, shadowDistance: 0, wind: 0.05, lods: [] },
  grass: { drawDistance: 48, fadeBand: 10, shadowDistance: 0, wind: 0.35, lods: [] },
};

/** Re-stream instances after the camera moves this far... */
const RESTREAM_DISTANCE = 2;
/** ...or turns this far (radians). */
const RESTREAM_TURN = THREE.MathUtils.degToRad(5);
const RESTREAM_DOT = Math.cos(RESTREAM_TURN);
/**
 * Culling uses a frustum this much wider on every side (radians), so a turn
 * smaller than RESTREAM_TURN never shows an edge where instances are missing.
 */
const CULL_MARGIN = THREE.MathUtils.degToRad(8);
const MAIN_VIEW = 1;
const REFLECTED_VIEW = 2;

/** Layer 1 is seen by the sun's shadow camera but not by the player camera. */
const SHADOW_ONLY_LAYER = 1;

/** Photoscanned ground plants (tools/assets/build-plants.ts): one root node per variant. */
export const PLANTS_URL = assetUrl('plants/plants.glb');
/** Photoscanned rocks (tools/assets/build-rocks.ts): same layout, one root node per rock. */
export const ROCKS_URL = assetUrl('rocks/rocks.glb');
export const ULTRA_ROCKS_URL = assetUrl('rocks/rocks-ultra.glb');
/** EZ-Tree trees and bushes (tools/assets/build-trees.ts): `<name>` near, `<name>_lod1` far. */
export const TREES_URL = assetUrl('trees/trees.glb');

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  /** Vertex colors are real albedo (procedural models), not the pack's shader masks. */
  keepVertexColors?: boolean;
}

export type NatureModels = Map<string, ModelPart[]>;

export async function loadNatureModels(url: string, anisotropy: number): Promise<NatureModels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  tameGltfMaterials(gltf.scene, anisotropy);
  gltf.scene.updateMatrixWorld(true);

  const models: NatureModels = new Map();
  for (const root of gltf.scene.children) {
    const parts: ModelPart[] = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geometry = toFloatGeometry(obj.geometry);
      geometry.applyMatrix4(obj.matrixWorld);
      geometry.computeBoundingSphere();
      parts.push({ geometry, material: obj.material as THREE.MeshStandardMaterial });
    });
    models.set(root.name, parts);
  }
  return models;
}

/**
 * meshopt output is quantized (normalized int attributes + a node transform).
 * Bake to float so geometry lives in meters and shaders can reason about height.
 */
function toFloatGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index);
  for (const [name, attr] of Object.entries(source.attributes)) {
    const size = attr.itemSize;
    const out = new Float32Array(attr.count * size);
    for (let i = 0; i < attr.count; i++) {
      out[i * size] = attr.getX(i);
      if (size > 1) out[i * size + 1] = attr.getY(i);
      if (size > 2) out[i * size + 2] = attr.getZ(i);
      if (size > 3) out[i * size + 3] = attr.getW(i);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  return geometry;
}

/** One model's placements on this island, and the meshes that draw them. */
interface Group {
  category: VegetationCategory;
  /** 16 floats per instance. */
  matrices: Float32Array;
  xs: Float32Array;
  zs: Float32Array;
  /** Bounding sphere per instance (world middle height and radius), for frustum culling. */
  cys: Float32Array;
  radii: Float32Array;
  /** Per instance, filled while streaming: distance to the camera, inside the frustum. */
  dist: Float32Array;
  seen: Uint8Array;
  buckets: Bucket[];
}

interface Bucket {
  mesh: THREE.InstancedMesh;
  reflection: THREE.InstancedMesh | null;
  shadow: THREE.InstancedMesh | null;
  /** Distance band this bucket draws, in meters [min, max). */
  near: number;
  far: number;
}

export interface VegetationOptions {
  /** Keep this circle clear of instances (e.g. the spawn point). */
  clearings?: readonly { x: number; z: number; radius: number }[];
  lodScale?: number;
  drawScale?: number;
  shadowScale?: number;
  reflections?: boolean;
}

export function buildVegetation(
  terrain: Terrain,
  set: VegetationSetDef,
  models: NatureModels,
  palette: Palette,
  options: VegetationOptions = {},
) {
  const vegetationGroup = new THREE.Group();
  vegetationGroup.name = 'vegetation';
  const time = { value: 0 };
  const light = {
    uLeafLightDirection: { value: new THREE.Vector3(0, 1, 0) },
    uLeafLightColor: { value: new THREE.Color(0, 0, 0) },
    uStormWind: { value: 0 },
    uLeafCool: { value: new THREE.Color(palette.foliageTints[0]) },
    uLeafWarm: { value: new THREE.Color(palette.foliageTints[1]) },
  };
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const clearings = options.clearings ?? [];
  const drawScale = options.drawScale ?? 1;
  const shadowScale = options.shadowScale ?? 1;

  const materialFor = (part: ModelPart, category: VegetationCategory) => {
    const source = part.material;
    const key = `${source.uuid}|${category}`;
    let mat = materials.get(key);
    if (!mat) {
      mat = source.clone();
      let recolor: Recolor | null = null;
      if (!part.keepVertexColors) {
        // The pack's COLOR_0 holds masks for its own engine shaders (wind, AO),
        // not albedo; multiplying it in turns some foliage red.
        mat.vertexColors = false;
        mat.color.set(1, 1, 1);
        if (mat.map) {
          const ramp = rampColors(palette.vegetation[lookFor(source.name)]);
          recolor = { dark: ramp[0], mid: ramp[1], light: ramp[2], stats: textureStats(mat.map) };
        }
      }
      applyTreatment(mat, TREATMENT[category], drawScale, time, light, recolor);
      materials.set(key, mat);
    }
    return mat;
  };

  const groups: Group[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  set.layers.forEach((layer, layerIndex) => {
    const treatment = TREATMENT[layer.category];
    const placements = scatterLayer(terrain, layer, layerIndex).filter(
      (p) => !clearings.some((c) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < c.radius ** 2),
    );

    layer.models.forEach((modelName, modelIndex) => {
      const parts = models.get(modelName);
      if (!parts) throw new Error(`vegetation layer "${layer.id}": model "${modelName}" not in any loaded model pack`);
      const mine = placements.filter((p) => p.model === modelIndex);
      if (mine.length === 0) return;

      const bounds = boundsOf(parts);
      const group: Group = {
        category: layer.category,
        matrices: new Float32Array(mine.length * 16),
        xs: new Float32Array(mine.length),
        zs: new Float32Array(mine.length),
        cys: new Float32Array(mine.length),
        radii: new Float32Array(mine.length),
        dist: new Float32Array(mine.length),
        seen: new Uint8Array(mine.length),
        buckets: [],
      };
      mine.forEach((p, i) => {
        m.compose(pos.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rotY), scl.setScalar(p.scale));
        m.toArray(group.matrices, i * 16);
        group.xs[i] = p.x;
        group.zs[i] = p.z;
        group.cys[i] = p.y + bounds.center.y * p.scale;
        // Room for the wind sway and the off-center bounds of a rotated model.
        group.radii[i] = (bounds.radius + Math.hypot(bounds.center.x, bounds.center.z)) * p.scale * 1.1;
      });
      groups.push(group);

      // Levels of detail: the model up close, then each `_lodN` variant from its distance on.
      const far = treatment.drawDistance * drawScale;
      const levels: { parts: ModelPart[]; near: number; far: number }[] = [{ parts, near: 0, far }];
      treatment.lods.forEach((threshold, i) => {
        const lodParts = models.get(`${modelName}_lod${i + 1}`);
        if (!lodParts) return;
        const distance = threshold * (options.lodScale ?? 1);
        levels[levels.length - 1]!.far = distance;
        levels.push({ parts: lodParts, near: distance, far });
      });
      for (const level of levels)
      for (const part of level.parts) {
        const material = materialFor(part, layer.category);
        const mesh = new THREE.InstancedMesh(part.geometry, material, mine.length);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.name = `${layer.id}:${modelName}`;
        vegetationGroup.add(mesh);

        let reflection: THREE.InstancedMesh | null = null;
        if (options.reflections) {
          mesh.layers.set(GROUND_DETAIL_LAYER);
          // Small plants disappear at the resolution of the planar target.
          if (layer.category === 'tree' || layer.category === 'rock' || layer.category === 'bush') {
            reflection = new THREE.InstancedMesh(part.geometry, material, mine.length);
            reflection.count = 0;
            reflection.frustumCulled = false;
            reflection.receiveShadow = true;
            reflection.layers.set(REFLECTED_VEGETATION_LAYER);
            reflection.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            reflection.name = `${mesh.name}:reflection`;
            vegetationGroup.add(reflection);
          }
        }

        let shadow: THREE.InstancedMesh | null = null;
        if (treatment.shadowDistance * shadowScale > level.near) {
          shadow = new THREE.InstancedMesh(part.geometry, part.material, mine.length);
          shadow.count = 0;
          shadow.frustumCulled = false;
          shadow.castShadow = true;
          shadow.layers.set(SHADOW_ONLY_LAYER);
          shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          shadow.name = `${mesh.name}:shadow`;
          vegetationGroup.add(shadow);
        }
        group.buckets.push({ mesh, reflection, shadow, near: level.near, far: level.far });
      }
    });
  });

  const lastStream = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastDir = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const maxDraw = Math.max(...Object.values(TREATMENT).map((t) => t.drawDistance)) * drawScale;
  const x0 = terrain.originX;
  const z0 = terrain.originZ;
  const x1 = x0 + terrain.params.size;
  const z1 = z0 + terrain.params.size;
  let inRange = true;
  let lastAspect = 0;
  let wasReflecting = false;
  const cullCamera = new THREE.PerspectiveCamera();
  const frustum = new THREE.Frustum();
  const reflectionFrustum = options.reflections ? new THREE.Frustum() : null;
  const mirror = new THREE.Matrix4().makeScale(1, -1, 1).setPosition(0, SEA_LEVEL * 2, 0);
  const projView = new THREE.Matrix4();
  const sphere = new THREE.Sphere();

  /** The camera's frustum, widened by CULL_MARGIN on every side. */
  const updateFrustum = (camera: THREE.PerspectiveCamera) => {
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    const wideV = Math.min(halfV + CULL_MARGIN, 1.5);
    const wideH = Math.min(halfH + CULL_MARGIN, 1.5);
    cullCamera.fov = THREE.MathUtils.radToDeg(wideV * 2);
    cullCamera.aspect = Math.tan(wideH) / Math.tan(wideV);
    cullCamera.near = 0.1;
    cullCamera.far = maxDraw + 50;
    cullCamera.updateProjectionMatrix();
    projView.multiplyMatrices(cullCamera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projView);
    if (reflectionFrustum) reflectionFrustum.setFromProjectionMatrix(projView.multiply(mirror));
  };

  const write = (mesh: THREE.InstancedMesh, g: Group, near: number, far: number, viewMask = 0) => {
    const dst = mesh.instanceMatrix.array as Float32Array;
    let count = 0;
    for (let i = 0; i < g.xs.length; i++) {
      const d = g.dist[i]!;
      if (d >= far || d < near || (viewMask !== 0 && (g.seen[i]! & viewMask) === 0)) continue;
      dst.set(g.matrices.subarray(i * 16, i * 16 + 16), count * 16);
      count++;
    }
    if (count === 0 && mesh.count === 0) return;
    mesh.count = count;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    group: vegetationGroup,
    instanceCount: groups.reduce((n, g) => n + g.xs.length, 0),
    /** Call after the camera's world matrix is up to date for this frame. */
    update(camera: THREE.PerspectiveCamera, elapsedSeconds: number, lighting: Pick<WaterLighting, 'lightDir' | 'lightColor'>, storm: number, reflecting: boolean) {
      time.value = elapsedSeconds;
      light.uLeafLightDirection.value.copy(lighting.lightDir);
      light.uLeafLightColor.value.copy(lighting.lightColor);
      light.uStormWind.value = storm;
      const at = camera.position;
      camera.getWorldDirection(dir);
      const moved = at.distanceToSquared(lastStream) >= RESTREAM_DISTANCE * RESTREAM_DISTANCE;
      const turned = dir.dot(lastDir) < RESTREAM_DOT;
      if (!moved && !turned && camera.aspect === lastAspect && reflecting === wasReflecting) return;
      lastAspect = camera.aspect;
      wasReflecting = reflecting;
      // A whole island out of draw range: empty its buffers once, then skip it.
      const ox = Math.max(x0 - at.x, 0, at.x - x1);
      const oz = Math.max(z0 - at.z, 0, at.z - z1);
      const near = Math.hypot(ox, oz) < maxDraw;
      if (!near && !inRange) return;
      inRange = near;
      lastDir.copy(dir);
      if (moved) lastStream.copy(at);
      updateFrustum(camera);
      for (const g of groups) {
        const t = TREATMENT[g.category];
        for (let i = 0; i < g.xs.length; i++) {
          const ix = g.xs[i]! - at.x;
          const iz = g.zs[i]! - at.z;
          const d = near ? Math.sqrt(ix * ix + iz * iz) : Infinity;
          g.dist[i] = d;
          if (d >= t.drawDistance * drawScale) {
            g.seen[i] = 0;
            continue;
          }
          sphere.center.set(g.xs[i]!, g.cys[i]!, g.zs[i]!);
          // Cover the camera movement allowed before the next stream update.
          sphere.radius = g.radii[i]! + RESTREAM_DISTANCE;
          g.seen[i] = frustum.intersectsSphere(sphere) ? MAIN_VIEW : 0;
          if (reflecting && sphere.center.y + sphere.radius > SEA_LEVEL && reflectionFrustum?.intersectsSphere(sphere)) {
            g.seen[i] = g.seen[i]! | REFLECTED_VIEW;
          }
        }
        for (const b of g.buckets) {
          write(b.mesh, g, b.near, b.far, MAIN_VIEW);
          if (b.reflection) write(b.reflection, g, b.near, b.far, REFLECTED_VIEW);
          // Shadows fall into view from outside it: distance only, and only when we moved.
          if (b.shadow && moved) write(b.shadow, g, b.near, Math.min(b.far, t.shadowDistance * shadowScale));
        }
      }
    },
  };
}

/** Bounding sphere of a model (all its parts), in model units. */
function boundsOf(parts: readonly ModelPart[]): THREE.Sphere {
  const box = new THREE.Box3();
  for (const part of parts) {
    part.geometry.computeBoundingBox();
    if (part.geometry.boundingBox) box.union(part.geometry.boundingBox);
  }
  const sphere = new THREE.Sphere();
  if (box.isEmpty()) return sphere;
  return box.getBoundingSphere(sphere);
}

/** Which palette ramp a nature-pack or rock-scan material gets, by material name. */
function lookFor(materialName: string): VegetationLook {
  if (/rock|boulder/i.test(materialName)) return 'rock';
  if (/^leaves_oak/i.test(materialName)) return 'oak';
  if (/^leaves_ash/i.test(materialName)) return 'ash';
  if (/^leaves_aspen/i.test(materialName)) return 'aspen';
  if (/flower|periwinkle/i.test(materialName)) return 'flowers';
  if (/bark_deadtree/i.test(materialName)) return 'deadwood';
  if (/bark/i.test(materialName)) return 'bark';
  if (/pine/i.test(materialName)) return 'conifer';
  if (/twistedtree/i.test(materialName)) return 'blossom';
  if (/^leaves$/i.test(materialName)) return 'undergrowth';
  return 'foliage';
}

interface Recolor {
  dark: THREE.Color;
  mid: THREE.Color;
  light: THREE.Color;
  stats: THREE.Vector2;
}

/**
 * The shared vegetation shader treatment: wind sway and a grow-in fade at the
 * edge of the draw distance, applied in world space per instance, plus the
 * palette gradient map on the albedo texture (when `recolor` is given).
 */
function applyTreatment(
  material: THREE.MeshStandardMaterial,
  t: Treatment,
  drawScale: number,
  time: { value: number },
  light: {
    uLeafLightDirection: { value: THREE.Vector3 };
    uLeafLightColor: { value: THREE.Color };
    uStormWind: { value: number };
    uLeafCool: { value: THREE.Color };
    uLeafWarm: { value: THREE.Color };
  },
  recolor: Recolor | null,
): void {
  const fadeEnd = t.drawDistance * drawScale;
  const fadeStart = fadeEnd - t.fadeBand * drawScale;
  const leaves = material.alphaTest > 0 && material.side === THREE.DoubleSide;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, light);
    shader.uniforms.uTime = time;
    shader.uniforms.uWind = { value: t.wind };
    shader.uniforms.uFade = { value: new THREE.Vector2(fadeStart, fadeEnd) };
    if (recolor) {
      shader.uniforms.uRampDark = { value: recolor.dark };
      shader.uniforms.uRampMid = { value: recolor.mid };
      shader.uniforms.uRampLight = { value: recolor.light };
      shader.uniforms.uLumaStats = { value: recolor.stats };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uRampDark;
          uniform vec3 uRampMid;
          uniform vec3 uRampLight;
          uniform vec2 uLumaStats;
          ${RECOLOR_GLSL}`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `#ifdef USE_MAP
            vec4 sampledDiffuseColor = texture2D(map, vMapUv);
            // Pure gradient map: the photo gives detail, the palette gives every color.
            diffuseColor *= vec4(recolor(sampledDiffuseColor.rgb, uRampDark, uRampMid, uRampLight, uLumaStats), sampledDiffuseColor.a);
          #endif`,
        );
    }
    if (material.alphaTest > 0) {
      // Mipmaps average a leaf's cut-out alpha toward the background, so with a
      // plain alpha test a distant crown thins to bare twigs. Sharpen the alpha
      // by how far down the mip chain this pixel samples, so the canopy keeps
      // its body at every distance (Ben Golus, "Anti-aliased Alpha Test").
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        /* glsl */ `#ifdef USE_MAP
          vec2 leafTexel = vMapUv * vec2(textureSize(map, 0));
          vec2 leafDx = dFdx(leafTexel);
          vec2 leafDy = dFdy(leafTexel);
          // An elongated sample across an edge-on card is not a reason to
          // inflate its mask. Use the area footprint and cap compensation.
          float leafArea = abs(leafDx.x * leafDy.y - leafDx.y * leafDy.x);
          float leafMip = max(0.0, 0.5 * log2(max(leafArea, 1e-4)));
          diffuseColor.a *= 1.0 + min(leafMip, 3.0) * 0.17;
          ${leaves ? `
          vec3 cardNormal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
          float cardFacing = abs(dot(cardNormal, normalize(vViewPosition)));
          float closeCard = 1.0 - smoothstep(2.0, 12.0, length(vViewPosition));
          diffuseColor.a *= mix(1.0, smoothstep(0.025, 0.14, cardFacing), closeCard);
          ` : ''}
        #endif
        #include <alphatest_fragment>`,
      );
    }
    if (material.side === THREE.DoubleSide) {
      // Leaf cards: light both faces with the crown normal (no back-face flip,
      // which would turn every card facing away from the camera black).
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace(/normal\s*\*=\s*faceDirection;/g, ''),
      );
    }
    if (leaves) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uLeafLightDirection;
          uniform vec3 uLeafLightColor;
          uniform vec3 uLeafCool;
          uniform vec3 uLeafWarm;
          varying float vLeafTint;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= mix(vec3(1.0), mix(uLeafCool, uLeafWarm, vLeafTint) * 1.22, 0.55);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + 0.12 - 0.25 * diffuseColor.g, 0.46, 1.0);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec3 leafLight = normalize(mat3(viewMatrix) * uLeafLightDirection);
          vec3 leafEye = normalize(vViewPosition);
          float leafBacklight = max(dot(-leafEye, leafLight), 0.0);
          float leafThickness = mix(0.35, 1.0, clamp(diffuseColor.g * 3.0, 0.0, 1.0));
          float leafIncidence = 0.45 + 0.55 * abs(dot(normal, leafLight));
          totalEmissiveRadiance += diffuseColor.rgb * uLeafLightColor
            * leafBacklight * leafBacklight * leafThickness * leafIncidence * 0.24;`);
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uStormWind;
        ${leaves ? 'varying float vLeafTint;' : ''}
        uniform vec2 uFade;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        ${leaves ? `
        vLeafTint = 0.5;
        #ifdef USE_INSTANCING
          vLeafTint = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        #endif` : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          vec3 base = instanceMatrix[3].xyz;
          float h = max(mvPosition.y - base.y, 0.0);
          float phase = uTime * 1.6 + base.x * 0.07 + base.z * 0.05;
          float gust = sin(phase) * 0.65 + sin(phase * 2.3 + 1.7) * 0.35;
          mvPosition.xz += vec2(0.8, 0.6) * gust * uWind * (1.0 + uStormWind * 1.5) * pow(h, 1.5);
          ${leaves ? `
          float leafPhase = dot(position, vec3(1.63, 0.47, 1.89)) + phase;
          float flutter = sin(phase * 4.2 + leafPhase) + 0.38 * sin(phase * 7.6 + leafPhase * 1.8);
          mvPosition.y += flutter * min(h * uWind * 0.38, 0.035) * (1.0 + uStormWind);` : ''}
          float fade = 1.0 - smoothstep(uFade.x, uFade.y, distance(base.xz, cameraPosition.xz));
          mvPosition.xyz = base + (mvPosition.xyz - base) * fade;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  const sided = material.side === THREE.DoubleSide ? '-2s' : '';
  const cutout = material.alphaTest > 0 ? '-cut' : '';
  material.customProgramCacheKey = () => (recolor ? 'nearshore-vegetation-recolor' : 'nearshore-vegetation') + sided + cutout;
}
