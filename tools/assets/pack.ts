/**
 * Shared pipeline for packs of Poly Haven scans (props, plants): download,
 * bake every sub-mesh into one root node per model at real-world scale
 * (meters), centered on x/z and resting on y = 0, simplify to a triangle
 * budget, WebP textures, meshopt geometry.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Document, NodeIO, type Mesh, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  getBounds,
  mergeDocuments,
  meshopt,
  prune,
  textureCompress,
  transformMesh,
  unpartition,
  weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { fetchPolyHavenModel } from './polyhaven.ts';

export interface PropSource {
  id: string;
  /** Triangle budget for the whole prop after simplification. */
  triangles: number;
  /** Rotation (degrees, XYZ) that lays the prop down the way it rests on the ground. */
  rotate?: [number, number, number];
  /**
   * Scans that hold several variants side by side (most plants): one model per
   * top-level node, named after the node (without `_LOD0`), each with its own
   * `triangles` budget. Optionally only the listed variant suffixes ('a', 'b').
   */
  split?: boolean | readonly string[];
}

export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

export type Mat4 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];

/** Column-major rotation matrix from XYZ Euler degrees (applied X, then Y, then Z). */
export function restingRotation(deg: [number, number, number] = [0, 0, 0]): Mat4 {
  const [x, y, z] = deg.map((d) => (d * Math.PI) / 180) as [number, number, number];
  const rx: Mat4 = [1, 0, 0, 0, 0, Math.cos(x), Math.sin(x), 0, 0, -Math.sin(x), Math.cos(x), 0, 0, 0, 0, 1];
  const ry: Mat4 = [Math.cos(y), 0, -Math.sin(y), 0, 0, 1, 0, 0, Math.sin(y), 0, Math.cos(y), 0, 0, 0, 0, 1];
  const rz: Mat4 = [Math.cos(z), Math.sin(z), 0, 0, -Math.sin(z), Math.cos(z), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return multiply(rz, multiply(ry, rx));
}

/** Column-major 4×4 product a · b. */
export function multiply(a: readonly number[], b: readonly number[]): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
    }
  }
  return out as Mat4;
}

export function triangleCountOf(prim: Primitive): number {
  return (prim.getIndices()?.getCount() ?? 0) / 3;
}

/** Simplifies to about `triangles`, keeping UV seams and normals in place (hard-surface models). */
export function simplify(prim: Primitive, triangles: number): void {
  const indices = prim.getIndices();
  if (!indices || triangleCountOf(prim) <= triangles) return;
  const positions = prim.getAttribute('POSITION')!.getArray() as Float32Array;
  const uv = prim.getAttribute('TEXCOORD_0')?.getArray() as Float32Array | undefined;
  const normal = prim.getAttribute('NORMAL')?.getArray() as Float32Array | undefined;
  const count = positions.length / 3;
  const attributes = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    attributes[i * 5] = uv?.[i * 2] ?? 0;
    attributes[i * 5 + 1] = uv?.[i * 2 + 1] ?? 0;
    attributes[i * 5 + 2] = normal?.[i * 3] ?? 0;
    attributes[i * 5 + 3] = normal?.[i * 3 + 1] ?? 0;
    attributes[i * 5 + 4] = normal?.[i * 3 + 2] ?? 0;
  }
  const [result, error] = MeshoptSimplifier.simplifyWithAttributes(
    Uint32Array.from(indices.getArray()!),
    positions,
    3,
    attributes,
    5,
    [1, 1, 0.5, 0.5, 0.5],
    null,
    triangles * 3,
    0.02,
    [],
  );
  indices.setArray(result);
  if (error > 0.02) console.warn(`  simplify error ${error.toFixed(3)} (fraction of radius)`);
}

/** One mesh holding copies of every primitive of `nodes`, each node's world transform (then `pre`) baked in. */
export function bakeNodes(doc: Document, nodes: readonly Node[], name: string, pre: readonly number[] = IDENTITY): Mesh {
  const mesh = doc.createMesh(name);
  for (const node of nodes) {
    // Copy each primitive (and its accessors), bake the node's world transform into it.
    const baked = doc.createMesh();
    for (const original of node.getMesh()!.listPrimitives()) {
      const prim = original.clone();
      for (const semantic of prim.listSemantics()) prim.setAttribute(semantic, prim.getAttribute(semantic)!.clone());
      const indices = original.getIndices();
      if (indices) prim.setIndices(indices.clone());
      baked.addPrimitive(prim);
    }
    transformMesh(baked, multiply(pre, node.getWorldMatrix()));
    for (const prim of baked.listPrimitives()) mesh.addPrimitive(prim);
    baked.dispose();
  }
  return mesh;
}

/** Node name without the scan's LOD suffix. */
const variantName = (name: string) => name.replace(/_LOD\d+$/i, '');

/** One root node per prop (or per variant): meshes baked to world space, simplified, grounded. */
async function loadProp(io: NodeIO, source: PropSource): Promise<Document> {
  const doc = await io.read(await fetchPolyHavenModel(source.id));
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  await doc.transform(weld());
  const meshNodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh());

  const groups = new Map<string, typeof meshNodes>();
  if (source.split) {
    const only = Array.isArray(source.split) ? source.split : null;
    for (const node of meshNodes) {
      const name = variantName(node.getName());
      if (only && !only.some((suffix) => name.endsWith(`_${suffix}`))) continue;
      groups.set(name, [...(groups.get(name) ?? []), node]);
    }
  } else {
    groups.set(source.id, meshNodes);
  }

  const roots = [...groups].map(([name, nodes]) => {
    const mesh = bakeNodes(doc, nodes, name, restingRotation(source.rotate));
    const before = mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);

    for (const prim of mesh.listPrimitives()) {
      simplify(prim, Math.max(12, Math.round((source.triangles * triangleCountOf(prim)) / before)));
    }

    const root = doc.createNode(name).setMesh(mesh);
    const { min, max } = getBounds(root);
    const cx = (min[0] + max[0]) / 2;
    const cz = (min[2] + max[2]) / 2;
    transformMesh(mesh, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, -min[1], -cz, 1]);
    root.setMatrix([...IDENTITY]);

    const after = mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);
    const size = [0, 1, 2].map((i) => ((max[i]! - min[i]!) * 100).toFixed(0)).join(' × ');
    console.log(`${name.padEnd(26)} ${before} → ${after} tris, ${size} cm (x × y × z)`);
    return root;
  });

  for (const node of doc.getRoot().listNodes()) if (!roots.includes(node)) node.dispose();
  for (const root of roots) scene.addChild(root);
  // Alpha blending sorts badly on instanced foliage; cut out instead.
  for (const material of doc.getRoot().listMaterials()) {
    if (material.getAlphaMode() === 'BLEND') material.setAlphaMode('MASK').setAlphaCutoff(0.5);
  }
  return doc;
}

/** Builds one GLB from `sources`, textures resized to `textureSize`. */
export async function buildPack(sources: readonly PropSource[], out: string, textureSize: number): Promise<void> {
  const io = await packIO();
  const docs: Document[] = [];
  for (const source of sources) docs.push(await loadProp(io, source));
  await writePack(io, docs, out, textureSize);
}

/** NodeIO with every extension and the meshopt encoder, once the codecs are ready. */
export async function packIO(): Promise<NodeIO> {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
}

/** Merges `docs` (one scene each) into one GLB: WebP textures at `textureSize`, meshopt geometry. */
export async function writePack(io: NodeIO, docs: Document[], out: string, textureSize: number): Promise<void> {
  mkdirSync(dirname(out), { recursive: true });
  const target = docs[0]!;
  const scene = target.getRoot().getDefaultScene() ?? target.getRoot().listScenes()[0]!;
  for (const doc of docs.slice(1)) mergeDocuments(target, doc);
  for (const other of target.getRoot().listScenes()) {
    if (other === scene) continue;
    for (const child of other.listChildren()) scene.addChild(child);
    other.dispose();
  }

  await target.transform(
    unpartition(),
    dedup(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [textureSize, textureSize], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await io.write(out, target);
  console.log(`wrote ${out} (${scene.listChildren().length} models)`);
}

