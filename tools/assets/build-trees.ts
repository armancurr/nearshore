/**
 * Generates realistic trees and bushes with EZ-Tree (MIT, Daniel Greenheck,
 * https://github.com/dgreenheck/ez-tree) and packs them into one game-ready
 * GLB for the vegetation system.
 *
 *   pnpm --filter @nearshore/tools-assets trees
 *
 * Each variant becomes three root nodes: `<name>_<n>` (full detail, for the
 * near range), `<name>_<n>_lod1` and `<name>_<n>_lod2` (simplified bark and
 * fewer, bigger leaf cards, so the crown keeps its mass at a distance). Trees are
 * scaled to a real height in meters with the trunk base at the origin, so a
 * vegetation layer's `scale` stays a plain multiplier.
 *
 * Bark textures (photo scans: Poly Haven bark_brown_02 / bark_willow_02,
 * texturecan) and leaf cards ship with EZ-Tree; they are converted to WebP
 * here. Writes apps/client/public/assets/trees/trees.glb. Sources are listed
 * in assets/CREDITS.md.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Document, NodeIO, type Material, type Texture } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

// EZ-Tree loads its textures through three's ImageLoader at import time.
// Geometry is all we take from it, so a do-nothing <img> is enough in Node.
const fakeImage = () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {}, style: {} });
(globalThis as { document?: unknown }).document = { createElementNS: fakeImage, createElement: fakeImage };
const { Tree } = await import('@dgreenheck/ez-tree');
const THREE = await import('three');

interface TreeSource {
  /** Node name prefix. */
  name: string;
  /** EZ-Tree preset. */
  preset: string;
  seeds: number[];
  /** Height of the finished tree, in meters. */
  height: number;
  /** Bark texture set (EZ-Tree's `assets/bark/<bark>_*`). */
  bark: 'oak' | 'pine' | 'birch' | 'willow';
  /** Leaf card texture (`assets/leaves/<leaves>_color.png`); null = bare (dead) tree. */
  leaves: 'oak' | 'ash' | 'aspen' | 'pine' | null;
  /** Preset tweaks, applied before generating. */
  tweak?: (options: Record<string, any>) => void;
}

export const TREES: TreeSource[] = [
  { name: 'Oak', preset: 'Oak Medium', seeds: [35729, 1201, 77331], height: 12, bark: 'oak', leaves: 'oak' },
  { name: 'Ash', preset: 'Ash Medium', seeds: [5001, 8123, 9917], height: 15, bark: 'willow', leaves: 'ash' },
  { name: 'Aspen', preset: 'Aspen Medium', seeds: [4242, 3131], height: 13, bark: 'birch', leaves: 'aspen' },
  { name: 'Pine', preset: 'Pine Medium', seeds: [1111, 2222, 3333], height: 16, bark: 'pine', leaves: 'pine' },
  { name: 'PineSmall', preset: 'Pine Small', seeds: [4444, 5555], height: 6.5, bark: 'pine', leaves: 'pine' },
  { name: 'Bush', preset: 'Bush 1', seeds: [101, 202], height: 2.2, bark: 'oak', leaves: 'oak' },
  { name: 'BushAsh', preset: 'Bush 2', seeds: [303, 404], height: 2.6, bark: 'willow', leaves: 'ash' },
  {
    name: 'Snag',
    preset: 'Oak Small',
    seeds: [6060, 7070],
    height: 9,
    bark: 'oak',
    leaves: null,
    tweak: (o) => {
      o.leaves.count = 0;
      o.branch.levels = 2;
    },
  },
];

/**
 * Lower levels of detail: bark triangles kept (fraction), and one leaf card
 * in `stride` kept, grown by `grow` so the crown keeps its mass.
 */
const LODS = [
  { suffix: '_lod1', bark: 0.15, stride: 4, grow: 1.75 },
  { suffix: '_lod2', bark: 0.05, stride: 12, grow: 2.6 },
] as const;

const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/trees/trees.glb');
const EZ_ASSETS = resolve(import.meta.dirname, 'node_modules/@dgreenheck/ez-tree/src/lib/assets');

interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

function fromGeometry(g: any): Mesh {
  const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
  return {
    positions: Float32Array.from(g.attributes.position.array),
    normals: Float32Array.from(g.attributes.normal.array),
    uvs: Float32Array.from(g.attributes.uv.array),
    indices: index,
  };
}

function triangles(m: Mesh): number {
  return m.indices.length / 3;
}

/** Simplified copy (meshopt), same vertices, fewer triangles. */
function simplify(m: Mesh, ratio: number): Mesh {
  const target = Math.max(3, Math.floor((m.indices.length * ratio) / 3) * 3);
  const [indices] = MeshoptSimplifier.simplify(m.indices, m.positions, 3, target, 0.05, ['LockBorder']);
  return { ...m, indices: Uint32Array.from(indices) };
}

/**
 * Every `stride`-th leaf card, grown about its stem so the crown stays full.
 * EZ-Tree emits each card as a quad (4 vertices, 6 indices) whose first two
 * corners after the top-left are the stem edge.
 */
function thinLeaves(m: Mesh, stride: number, grow: number, cardsPerLeaf: number): Mesh {
  const quads = m.positions.length / 12;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let q = 0; q < quads; q++) {
    if (Math.floor(q / cardsPerLeaf) % stride !== 0) continue;
    const base = q * 4;
    // Stem: midpoint of corners 1 and 2.
    const sx = (m.positions[(base + 1) * 3]! + m.positions[(base + 2) * 3]!) / 2;
    const sy = (m.positions[(base + 1) * 3 + 1]! + m.positions[(base + 2) * 3 + 1]!) / 2;
    const sz = (m.positions[(base + 1) * 3 + 2]! + m.positions[(base + 2) * 3 + 2]!) / 2;
    const first = positions.length / 3;
    for (let v = 0; v < 4; v++) {
      const i = base + v;
      positions.push(
        sx + (m.positions[i * 3]! - sx) * grow,
        sy + (m.positions[i * 3 + 1]! - sy) * grow,
        sz + (m.positions[i * 3 + 2]! - sz) * grow,
      );
      normals.push(m.normals[i * 3]!, m.normals[i * 3 + 1]!, m.normals[i * 3 + 2]!);
      uvs.push(m.uvs[i * 2]!, m.uvs[i * 2 + 1]!);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices),
  };
}

/**
 * Leaf normals bent outward from the crown's middle: a card-lit crown reads
 * as flat confetti; a crown lit like a rough sphere reads as foliage.
 */
function crownNormals(m: Mesh): void {
  const box = new THREE.Box3();
  for (let i = 0; i < m.positions.length; i += 3) {
    box.expandByPoint(new THREE.Vector3(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const n = new THREE.Vector3();
  const r = new THREE.Vector3();
  for (let i = 0; i < m.positions.length; i += 3) {
    r.set(
      (m.positions[i]! - center.x) / Math.max(size.x, 1e-3),
      ((m.positions[i + 1]! - center.y) / Math.max(size.y, 1e-3)) * 0.8 + 0.25,
      (m.positions[i + 2]! - center.z) / Math.max(size.z, 1e-3),
    ).normalize();
    n.set(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!);
    if (n.dot(r) < 0) n.negate();
    n.lerp(r, 0.75).normalize();
    m.normals[i] = n.x;
    m.normals[i + 1] = n.y;
    m.normals[i + 2] = n.z;
  }
}

/** Scales about the origin (the trunk base) and multiplies the UVs (EZ-Tree's bark texture repeat). */
function transform(m: Mesh, scale: number, uvScale: { x: number; y: number }): void {
  for (let i = 0; i < m.positions.length; i++) m.positions[i]! *= scale;
  for (let i = 0; i < m.uvs.length; i += 2) {
    m.uvs[i]! *= uvScale.x;
    m.uvs[i + 1]! *= uvScale.y;
  }
}

async function webp(file: string, alpha: boolean, size = 1024): Promise<Uint8Array> {
  const image = sharp(readFileSync(file)).resize(size, size, { fit: 'fill' });
  return new Uint8Array(await (alpha ? image.ensureAlpha() : image.removeAlpha()).webp({ quality: 85, alphaQuality: 90 }).toBuffer());
}

async function main(): Promise<void> {
  mkdirSync(dirname(OUT), { recursive: true });
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;

  const doc = new Document();
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const buffer = doc.createBuffer();
  const scene = doc.createScene('trees');
  doc.getRoot().setDefaultScene(scene);

  const textures = new Map<string, Texture>();
  const texture = async (key: string, file: string, alpha: boolean): Promise<Texture> => {
    let t = textures.get(key);
    if (!t) {
      t = doc.createTexture(key).setImage(await webp(file, alpha)).setMimeType('image/webp');
      textures.set(key, t);
    }
    return t;
  };
  const materials = new Map<string, Material>();
  const barkMaterial = async (bark: TreeSource['bark']): Promise<Material> => {
    const key = `bark_${bark}`;
    let m = materials.get(key);
    if (!m) {
      m = doc
        .createMaterial(key)
        .setBaseColorTexture(await texture(`${key}_color`, join(EZ_ASSETS, 'bark', `${bark}_color_1k.jpg`), false))
        .setNormalTexture(await texture(`${key}_normal`, join(EZ_ASSETS, 'bark', `${bark}_normal_1k.jpg`), false))
        .setRoughnessFactor(0.92)
        .setMetallicFactor(0);
      materials.set(key, m);
    }
    return m;
  };
  const leafMaterial = async (leaves: NonNullable<TreeSource['leaves']>): Promise<Material> => {
    const key = `leaves_${leaves}`;
    let m = materials.get(key);
    if (!m) {
      m = doc
        .createMaterial(key)
        .setBaseColorTexture(await texture(`${key}_color`, join(EZ_ASSETS, 'leaves', `${leaves}_color.png`), true))
        .setAlphaMode('MASK')
        .setAlphaCutoff(0.5)
        .setDoubleSided(true)
        .setRoughnessFactor(0.75)
        .setMetallicFactor(0);
      materials.set(key, m);
    }
    return m;
  };

  const addNode = (name: string, parts: { mesh: Mesh; material: Material }[]) => {
    const gltfMesh = doc.createMesh(name);
    for (const { mesh, material } of parts) {
      if (mesh.indices.length === 0) continue;
      const prim = doc
        .createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(mesh.positions).setBuffer(buffer))
        .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(mesh.normals).setBuffer(buffer))
        .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(mesh.uvs).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(mesh.indices).setBuffer(buffer))
        .setMaterial(material);
      gltfMesh.addPrimitive(prim);
    }
    scene.addChild(doc.createNode(name).setMesh(gltfMesh));
  };

  for (const source of TREES) {
    for (const [n, seed] of source.seeds.entries()) {
      const tree = new Tree();
      tree.loadPreset(source.preset);
      tree.options.seed = seed;
      source.tweak?.(tree.options as unknown as Record<string, any>);
      tree.generate();

      const bark = fromGeometry(tree.branchesMesh.geometry);
      const leaves = source.leaves ? fromGeometry(tree.leavesMesh.geometry) : null;
      const box = new THREE.Box3().setFromObject(tree);
      const scale = source.height / Math.max(box.max.y, 1e-3);
      const repeat = tree.options.bark.textureScale as { x: number; y: number };
      transform(bark, scale, { x: repeat.x, y: 1 / repeat.y });
      if (leaves) {
        transform(leaves, scale, { x: 1, y: 1 });
        crownNormals(leaves);
      }
      const cardsPerLeaf = tree.options.leaves.billboard === 'double' ? 2 : 1;

      const name = `${source.name}_${n + 1}`;
      const barkMat = await barkMaterial(source.bark);
      const leafMat = source.leaves ? await leafMaterial(source.leaves) : null;
      addNode(name, [{ mesh: bark, material: barkMat }, ...(leaves && leafMat ? [{ mesh: leaves, material: leafMat }] : [])]);

      const counts = [triangles(bark) + (leaves ? triangles(leaves) : 0)];
      for (const lod of LODS) {
        const farBark = simplify(bark, lod.bark);
        const farLeaves = leaves ? thinLeaves(leaves, lod.stride, lod.grow, cardsPerLeaf) : null;
        addNode(`${name}${lod.suffix}`, [
          { mesh: farBark, material: barkMat },
          ...(farLeaves && leafMat ? [{ mesh: farLeaves, material: leafMat }] : []),
        ]);
        counts.push(triangles(farBark) + (farLeaves ? triangles(farLeaves) : 0));
      }
      const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * scale;
      console.log(`${name.padEnd(12)} ${source.height} m tall, ${width.toFixed(1)} m wide · tris by LOD ${counts.join(' / ')}`);
    }
  }

  await doc.transform(dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  await io.write(OUT, doc);
  console.log(`wrote ${OUT} (${scene.listChildren().length} nodes)`);
}

await main();
