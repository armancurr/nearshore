import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { VegetationCategory, VegetationSetDef } from '@nearshore/content';
import { scatterLayer, type Terrain } from '@nearshore/sim';
import type { Palette, VegetationLook } from '../theme/palette.ts';
import { rampColors, RECOLOR_GLSL, textureStats } from './recolor.ts';
import { tameGltfMaterials } from './gltf-materials.ts';

/**
 * Instanced vegetation (§6.4): Stylized Nature MegaKit plants, photoscanned
 * rocks and procedural grass.
 *
 * Every vegetation category gets one shared rendering treatment (§3.1): draw
 * distance with a grow-in fade, shadow range and wind sway. Instances are
 * streamed around the camera: each frame only the ones in range are written
 * to the GPU buffers, so draw calls stay at one per model part.
 */

interface Treatment {
  /** Instances further than this are not drawn. */
  drawDistance: number;
  /** Instances within this range cast sun shadows (0 = never). */
  shadowDistance: number;
  /** Sway strength; displacement grows with height above the base. */
  wind: number;
  /** Models with `<name>_lod1`, `<name>_lod2` variants switch to them beyond these distances. */
  lods: readonly number[];
}

const TREATMENT: Record<VegetationCategory, Treatment> = {
  tree: { drawDistance: 240, shadowDistance: 70, wind: 0.0035, lods: [45, 110] },
  rock: { drawDistance: 240, shadowDistance: 60, wind: 0, lods: [] },
  bush: { drawDistance: 110, shadowDistance: 35, wind: 0.02, lods: [18, 50] },
  ground: { drawDistance: 55, shadowDistance: 0, wind: 0.05, lods: [] },
  grass: { drawDistance: 48, shadowDistance: 0, wind: 0.35, lods: [] },
};

/** Re-stream instances after the camera moves this far. */
const RESTREAM_DISTANCE = 3;

/** Layer 1 is seen by the sun's shadow camera but not by the player camera. */
const SHADOW_ONLY_LAYER = 1;

/** Photoscanned ground plants (tools/assets/build-plants.ts): one root node per variant. */
export const PLANTS_URL = `${import.meta.env.BASE_URL}assets/plants/plants.glb`;
/** Photoscanned rocks (tools/assets/build-rocks.ts): same layout, one root node per rock. */
export const ROCKS_URL = `${import.meta.env.BASE_URL}assets/rocks/rocks.glb`;
/** EZ-Tree trees and bushes (tools/assets/build-trees.ts): `<name>` near, `<name>_lod1` far. */
export const TREES_URL = `${import.meta.env.BASE_URL}assets/trees/trees.glb`;

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  /** Vertex colors are real albedo (procedural models), not the pack's shader masks. */
  keepVertexColors?: boolean;
}

export type NatureModels = Map<string, ModelPart[]>;

export async function loadNatureModels(url: string): Promise<NatureModels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  tameGltfMaterials(gltf.scene);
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

interface Bucket {
  category: VegetationCategory;
  /** 16 floats per instance. */
  matrices: Float32Array;
  xs: Float32Array;
  zs: Float32Array;
  mesh: THREE.InstancedMesh;
  shadow: THREE.InstancedMesh | null;
  /** Distance band this bucket draws, in meters [min, max). */
  near: number;
  far: number;
}

export interface VegetationOptions {
  /** Keep this circle clear of instances (e.g. the spawn point). */
  clearings?: readonly { x: number; z: number; radius: number }[];
}

export function buildVegetation(
  terrain: Terrain,
  set: VegetationSetDef,
  models: NatureModels,
  palette: Palette,
  options: VegetationOptions = {},
) {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const time = { value: 0 };
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const clearings = options.clearings ?? [];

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
      applyTreatment(mat, TREATMENT[category], time, recolor);
      materials.set(key, mat);
    }
    return mat;
  };

  const buckets: Bucket[] = [];
  /** Far canopy: one blob per tree, drawn only where the real trees have faded out. */
  const far: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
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

      if (layer.category === 'tree') {
        const look = /pine/i.test(modelName) ? 'conifer' : /dead|snag/i.test(modelName) ? null : 'foliage';
        const crown = crownOf(parts);
        if (look && crown) {
          const color = rampColors(palette.vegetation[look])[0];
          for (const p of mine) {
            const s = p.scale;
            far.push({
              matrix: new THREE.Matrix4().compose(
                pos.set(p.x, p.y + crown.y * s, p.z),
                q.setFromAxisAngle(up, p.rotY),
                scl.set(crown.rx * s, crown.ry * s, crown.rx * s),
              ),
              color,
            });
          }
        }
      }

      const matrices = new Float32Array(mine.length * 16);
      const xs = new Float32Array(mine.length);
      const zs = new Float32Array(mine.length);
      mine.forEach((p, i) => {
        m.compose(pos.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.rotY), scl.setScalar(p.scale));
        m.toArray(matrices, i * 16);
        xs[i] = p.x;
        zs[i] = p.z;
      });

      // Levels of detail: the model up close, then each `_lodN` variant from its distance on.
      const levels: { parts: ModelPart[]; near: number; far: number }[] = [{ parts, near: 0, far: treatment.drawDistance }];
      treatment.lods.forEach((distance, i) => {
        const lodParts = models.get(`${modelName}_lod${i + 1}`);
        if (!lodParts) return;
        levels[levels.length - 1]!.far = distance;
        levels.push({ parts: lodParts, near: distance, far: treatment.drawDistance });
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
        group.add(mesh);

        let shadow: THREE.InstancedMesh | null = null;
        if (treatment.shadowDistance > 0) {
          shadow = new THREE.InstancedMesh(part.geometry, part.material, mine.length);
          shadow.count = 0;
          shadow.frustumCulled = false;
          shadow.castShadow = true;
          shadow.layers.set(SHADOW_ONLY_LAYER);
          shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          shadow.name = `${mesh.name}:shadow`;
          group.add(shadow);
        }
        buckets.push({ category: layer.category, matrices, xs, zs, mesh, shadow, near: level.near, far: level.far });
      }
    });
  });

  if (far.length > 0) group.add(createFarCanopy(far, TREATMENT.tree.drawDistance));

  const lastStream = new THREE.Vector3(Infinity, 0, Infinity);
  const maxDraw = Math.max(...Object.values(TREATMENT).map((t) => t.drawDistance));
  const x0 = terrain.originX;
  const z0 = terrain.originZ;
  const x1 = x0 + terrain.params.size;
  const z1 = z0 + terrain.params.size;
  let inRange = true;

  const stream = (mesh: THREE.InstancedMesh, b: Bucket, x: number, z: number, from: number, range: number) => {
    const r2 = range * range;
    const f2 = from * from;
    const dst = mesh.instanceMatrix.array as Float32Array;
    let count = 0;
    for (let i = 0; i < b.xs.length; i++) {
      const dx = b.xs[i]! - x;
      const dz = b.zs[i]! - z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r2 || d2 < f2) continue;
      dst.set(b.matrices.subarray(i * 16, i * 16 + 16), count * 16);
      count++;
    }
    mesh.count = count;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    instanceCount: buckets.reduce((n, b) => n + b.xs.length, 0),
    update(camera: THREE.Vector3, elapsedSeconds: number) {
      time.value = elapsedSeconds;
      const dx = camera.x - lastStream.x;
      const dz = camera.z - lastStream.z;
      if (dx * dx + dz * dz < RESTREAM_DISTANCE * RESTREAM_DISTANCE) return;
      lastStream.copy(camera);
      // A whole island out of draw range: empty its buffers once, then skip it.
      const ox = Math.max(x0 - camera.x, 0, camera.x - x1);
      const oz = Math.max(z0 - camera.z, 0, camera.z - z1);
      const near = Math.hypot(ox, oz) < maxDraw;
      if (!near && !inRange) return;
      inRange = near;
      for (const b of buckets) {
        const t = TREATMENT[b.category];
        stream(b.mesh, b, camera.x, camera.z, b.near, b.far);
        if (b.shadow) stream(b.shadow, b, camera.x, camera.z, b.near, Math.min(b.far, t.shadowDistance));
      }
    },
  };
}

/** Rough crown of a tree model: middle height and radii of its upper part, in model units. */
function crownOf(parts: readonly ModelPart[]): { y: number; rx: number; ry: number } | null {
  const box = new THREE.Box3();
  for (const part of parts) {
    part.geometry.computeBoundingBox();
    if (part.geometry.boundingBox) box.union(part.geometry.boundingBox);
  }
  if (box.isEmpty()) return null;
  const height = box.max.y - Math.max(box.min.y, 0);
  const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  return { y: box.max.y - height * 0.32, rx: width * 0.42, ry: height * 0.36 };
}

/**
 * Distant forest as low-poly crowns (§6.4 LOD): the real trees stop at their
 * draw distance, so from another island the forest would be gone. These
 * blobs grow in exactly where the trees fade out.
 */
function createFarCanopy(crowns: readonly { matrix: THREE.Matrix4; color: THREE.Color }[], drawDistance: number) {
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, flatShading: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFarFade = { value: new THREE.Vector2(drawDistance * 0.8, drawDistance) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uFarFade;')
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          vec3 base = instanceMatrix[3].xyz;
          float grow = smoothstep(uFarFade.x, uFarFade.y, distance(base.xz, cameraPosition.xz));
          mvPosition.xyz = base + (mvPosition.xyz - base) * grow;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  material.customProgramCacheKey = () => 'nearshore-far-canopy';
  const mesh = new THREE.InstancedMesh(geometry, material, crowns.length);
  crowns.forEach((c, i) => {
    mesh.setMatrixAt(i, c.matrix);
    mesh.setColorAt(i, c.color);
  });
  mesh.computeBoundingSphere();
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  mesh.name = 'far-canopy';
  return mesh;
}

/** Which palette ramp a nature-pack or rock-scan material gets, by material name. */
function lookFor(materialName: string): VegetationLook {
  if (/rock|boulder/i.test(materialName)) return 'rock';
  if (/^leaves_(oak|ash|aspen)/i.test(materialName)) return 'foliage';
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
  time: { value: number },
  recolor: Recolor | null,
): void {
  const fadeEnd = t.drawDistance;
  const fadeStart = t.drawDistance * 0.8;
  material.onBeforeCompile = (shader) => {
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
            diffuseColor *= vec4(recolor(sampledDiffuseColor.rgb, uRampDark, uRampMid, uRampLight, uLumaStats), sampledDiffuseColor.a);
          #endif`,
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
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform vec2 uFade;`,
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
          mvPosition.xz += vec2(0.8, 0.6) * gust * uWind * pow(h, 1.5);
          float fade = 1.0 - smoothstep(uFade.x, uFade.y, distance(base.xz, cameraPosition.xz));
          mvPosition.xyz = base + (mvPosition.xyz - base) * fade;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  const sided = material.side === THREE.DoubleSide ? '-2s' : '';
  material.customProgramCacheKey = () => (recolor ? 'nearshore-vegetation-recolor' : 'nearshore-vegetation') + sided;
}
