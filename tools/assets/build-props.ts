/**
 * Downloads item props from Poly Haven (CC0) and packs them into one
 * game-ready GLB for pickups, the held-item view and site dressing.
 *
 *   pnpm --filter @nearshore/tools-assets props
 *
 * Each prop becomes one root node named after its Poly Haven id, at real-world
 * scale (meters), centered on x/z and resting on y = 0, with every sub-mesh
 * baked into it. Meshes are simplified to a triangle budget, textures resized
 * to WebP, geometry meshopt-compressed. Item definitions in
 * `packages/content/src/defs/items.ts` refer to these node names.
 *
 * Writes apps/client/public/assets/props/props.glb. Sources are listed in
 * assets/CREDITS.md.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Document, NodeIO, type Primitive } from '@gltf-transform/core';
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

interface PropSource {
  id: string;
  /** Triangle budget for the whole prop after simplification. */
  triangles: number;
  /** Rotation (degrees, XYZ) that lays the prop down the way it rests on the ground. */
  rotate?: [number, number, number];
}

export const PROPS: PropSource[] = [
  { id: 'metal_jerrycan', triangles: 3000 },
  { id: 'propane_tank', triangles: 2400 },
  { id: 'crowbar_01', triangles: 1200, rotate: [0, 0, 90] },
  { id: 'vintage_flashlight', triangles: 2400 },
  { id: 'adjustable_wrench', triangles: 1600, rotate: [90, 0, 0] },
  { id: 'circuit_board', triangles: 1600 },
  // Set dressing for escape sites.
  { id: 'Barrel_01', triangles: 1600 },
  { id: 'portable_generator', triangles: 3000 },
  { id: 'wooden_crate_02', triangles: 1500 },
  { id: 'old_military_crate', triangles: 1800 },
];

const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/props/props.glb');
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

type Mat4 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];

/** Column-major rotation matrix from XYZ Euler degrees (applied X, then Y, then Z). */
function restingRotation(deg: [number, number, number] = [0, 0, 0]): Mat4 {
  const [x, y, z] = deg.map((d) => (d * Math.PI) / 180) as [number, number, number];
  const rx: Mat4 = [1, 0, 0, 0, 0, Math.cos(x), Math.sin(x), 0, 0, -Math.sin(x), Math.cos(x), 0, 0, 0, 0, 1];
  const ry: Mat4 = [Math.cos(y), 0, -Math.sin(y), 0, 0, 1, 0, 0, Math.sin(y), 0, Math.cos(y), 0, 0, 0, 0, 1];
  const rz: Mat4 = [Math.cos(z), Math.sin(z), 0, 0, -Math.sin(z), Math.cos(z), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return multiply(rz, multiply(ry, rx));
}

/** Column-major 4×4 product a · b. */
function multiply(a: readonly number[], b: readonly number[]): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
    }
  }
  return out as Mat4;
}

function triangleCountOf(prim: Primitive): number {
  return (prim.getIndices()?.getCount() ?? 0) / 3;
}

/** Simplifies to about `triangles`, keeping UV seams and normals in place (hard-surface models). */
function simplify(prim: Primitive, triangles: number): void {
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

/** One root node per prop: all meshes baked to world space, simplified, grounded. */
async function loadProp(io: NodeIO, source: PropSource): Promise<Document> {
  const doc = await io.read(await fetchPolyHavenModel(source.id));
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  await doc.transform(weld());
  const meshNodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh());

  const mesh = doc.createMesh(source.id);
  let before = 0;
  for (const node of meshNodes) {
    // Copy each primitive (and its accessors), bake the node's world transform into it.
    const baked = doc.createMesh();
    for (const original of node.getMesh()!.listPrimitives()) {
      const prim = original.clone();
      for (const semantic of prim.listSemantics()) prim.setAttribute(semantic, prim.getAttribute(semantic)!.clone());
      prim.setIndices(original.getIndices()!.clone());
      baked.addPrimitive(prim);
    }
    transformMesh(baked, multiply(restingRotation(source.rotate), node.getWorldMatrix()));
    for (const prim of baked.listPrimitives()) {
      mesh.addPrimitive(prim);
      before += triangleCountOf(prim);
    }
    baked.dispose();
  }

  for (const prim of mesh.listPrimitives()) {
    simplify(prim, Math.max(12, Math.round((source.triangles * triangleCountOf(prim)) / before)));
  }

  const root = doc.createNode(source.id).setMesh(mesh);
  const { min, max } = getBounds(root);
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  transformMesh(mesh, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, -min[1], -cz, 1]);
  root.setMatrix([...IDENTITY]);
  for (const node of doc.getRoot().listNodes()) if (node !== root) node.dispose();
  scene.addChild(root);

  const after = mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);
  const size = [0, 1, 2].map((i) => ((max[i]! - min[i]!) * 100).toFixed(0)).join(' × ');
  console.log(`${source.id.padEnd(20)} ${before} → ${after} tris, ${size} cm (x × y × z)`);
  return doc;
}

async function main(): Promise<void> {
  mkdirSync(dirname(OUT), { recursive: true });
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const docs: Document[] = [];
  for (const source of PROPS) docs.push(await loadProp(io, source));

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
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await io.write(OUT, target);
  console.log(`wrote ${OUT} (${scene.listChildren().length} props)`);
}

await main();
