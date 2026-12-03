/**
 * Downloads photoscanned rocks from Poly Haven (CC0) and packs them into one
 * game-ready GLB for the vegetation system.
 *
 *   pnpm --filter @nearshore/tools-assets rocks
 *
 * Each rock becomes a root node named `<source>` or, for multi-rock sets,
 * `<source>_<n>`. Every rock is normalized so its footprint (largest
 * horizontal extent) is 1 m, centered on x/z with its lowest point at y = 0:
 * a content layer's `scale` is then the rock's width in meters and colliders
 * scale with it. Meshes are simplified to a triangle budget (the scans are
 * 10k–125k triangles), textures resized to WebP, geometry meshopt-compressed.
 *
 * Writes apps/client/public/assets/rocks/rocks.glb. Sources are listed in
 * assets/CREDITS.md.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Document, NodeIO, type Node, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  clearNodeParent,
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

interface RockSource {
  id: string;
  /** Triangle budget per rock after simplification. */
  triangles: number;
  /** Also emit a `<name>_pebble` copy at this budget, for small scattered stones. */
  pebbleTriangles?: number;
}

/** Poly Haven model id → budget. Sets (several rocks per file) are split. */
export const ROCKS: RockSource[] = [
  { id: 'rock_moss_set_01', triangles: 1400 },
  { id: 'rock_moss_set_02', triangles: 1400, pebbleTriangles: 160 },
  { id: 'boulder_01', triangles: 2600 },
  // Cave walls and roofs (rock shelters, Phase 8): drawn 6–10 m wide, so more triangles.
  { id: 'rock_face_02', triangles: 4000 },
  { id: 'mountainside', triangles: 4000 },
  { id: 'rock_07', triangles: 2400 },
  // Driftwood on the beaches and lagoon shores (it's wood, but it's dressed like the rocks).
  { id: 'dead_tree_trunk_02', triangles: 1800 },
];

const ULTRA = process.argv.includes('--ultra');
const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/rocks', ULTRA ? 'rocks-ultra.glb' : 'rocks.glb');

function triangleCountOf(prim: Primitive): number {
  return (prim.getIndices()?.getCount() ?? 0) / 3;
}

function triangleCount(node: Node): number {
  let n = 0;
  for (const prim of node.getMesh()?.listPrimitives() ?? []) n += triangleCountOf(prim);
  return n;
}

/**
 * Simplifies to about `triangles`. Photoscans are cut into many UV islands, and
 * a seam-preserving simplifier stalls on them; 'Permissive' lets edges collapse
 * across seams, with UVs and normals weighted so the texture stays in place.
 */
function simplifyRock(prim: Primitive, triangles: number): void {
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
    1,
    ['Permissive'],
  );
  indices.setArray(result);
  if (error > 0.05) console.warn(`  simplify error ${error.toFixed(3)} (fraction of radius)`);
}

/** Splits a source into one root node per rock, normalized and simplified. */
async function loadRocks(io: NodeIO, source: RockSource, file: string): Promise<Document> {
  const doc = await io.read(file);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const meshNodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh());
  await doc.transform(weld());

  meshNodes.forEach((node, i) => {
    // Bake the node's world transform into its own mesh, so it can live at the scene root.
    clearNodeParent(node);
    const mesh = node.getMesh()!;
    if (mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1) {
      node.setMesh(mesh.clone());
    }
    transformMesh(node.getMesh()!, node.getMatrix());
    node.setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

    const before = triangleCount(node);
    for (const prim of node.getMesh()!.listPrimitives()) {
      const budget = source.triangles * (ULTRA ? 5 : 1);
      simplifyRock(prim, Math.round((budget * triangleCountOf(prim)) / before));
    }

    // Normalize: 1 m footprint, centered, resting on y = 0.
    const { min, max } = getBounds(node);
    const width = Math.max(max[0] - min[0], max[2] - min[2]);
    const s = 1 / width;
    const cx = (min[0] + max[0]) / 2;
    const cz = (min[2] + max[2]) / 2;
    transformMesh(node.getMesh()!, [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -cx * s, -min[1] * s, -cz * s, 1]);

    const name = meshNodes.length > 1 ? `${source.id}_${i + 1}` : source.id;
    node.setName(name);
    scene.addChild(node);

    if (source.pebbleTriangles) {
      // Mesh.clone() shares primitives: copy each one, and its index buffer.
      const mesh = doc.createMesh(`${name}_pebble`);
      for (const original of node.getMesh()!.listPrimitives()) {
        const prim = original.clone().setIndices(original.getIndices()!.clone());
        simplifyRock(prim, source.pebbleTriangles * (ULTRA ? 4 : 1));
        mesh.addPrimitive(prim);
      }
      const pebble = doc.createNode(`${name}_pebble`).setMesh(mesh);
      scene.addChild(pebble);
    }
    const after = triangleCount(node);
    const height = (max[1] - min[1]) * s;
    console.log(
      `${name.padEnd(20)} ${before} → ${after} tris, ${width.toFixed(2)} m wide in source, height/width ${height.toFixed(2)}`,
    );
  });

  // Drop the leftover empty parents.
  for (const child of scene.listChildren()) if (!child.getMesh()) child.dispose();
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
  const files = await Promise.all(ROCKS.map((source) => fetchPolyHavenModel(source.id, ULTRA ? '2k' : '1k')));
  for (const [i, source] of ROCKS.entries()) docs.push(await loadRocks(io, source, files[i]!));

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
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: ULTRA ? [2048, 2048] : [1024, 1024], quality: ULTRA ? 92 : 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await io.write(OUT, target);
  console.log(`wrote ${OUT} (${scene.listChildren().length} rocks)`);
}

await main();
