/**
 * The marina kit (§Phase 5): a weathered wooden pier from Poly Haven (CC0)
 * and the old fishing motorboat every island keeps at its pier (CC-BY,
 * Sketchfab via Objaverse).
 *
 *   pnpm --filter @nearshore/tools-assets marina
 *
 * Pier sections are centered on their footprints with the deck at y = 0,
 * running along z: the sea end (`pier_end`, with a hoist frame) faces +z,
 * the ramp (`pier_ramp`) slopes down toward −z. Their spacing in the scan's
 * layout is in `MARINA` (packages/sim/src/marina.ts). The boat is scaled to about 6 m, bow
 * toward −z, origin on its waterline.
 *
 * Writes apps/client/public/assets/marina/marina.glb. Sources are listed in
 * assets/CREDITS.md.
 */
import { join, resolve } from 'node:path';
import type { Document, Node, Primitive } from '@gltf-transform/core';
import { getBounds, transformMesh, weld } from '@gltf-transform/functions';
import { CACHE, download, fetchPolyHavenModel } from './polyhaven.ts';
import { bakeNodes, IDENTITY, multiply, packIO, simplify, triangleCountOf, writePack } from './pack.ts';

const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/marina/marina.glb');

/** "Fisher boat" by Batuhan13 (CC-BY 4.0), from the Objaverse mirror of Sketchfab. */
const BOAT_URL =
  'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-005/385b039e95754dca8d8c045ed0c515cf.glb';
/** Source is in centimeters and 4.6 m long; a working boat is closer to 6 m. */
const BOAT_SCALE = 0.01 * 1.35;
/** Waterline above the keel in the source (top of the red antifouling paint), centimeters. */
const BOAT_WATERLINE = 49.5;

const PIER_SECTIONS: Record<string, string> = {
  pier_mid: 'modular_wooden_pier_section_02',
  pier_mid_b: 'modular_wooden_pier_section_03',
  pier_end: 'modular_wooden_pier_section_01',
  pier_ramp: 'modular_wooden_pier_section_04',
};
const PIER_TRIANGLES = 4000;

const translate = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const scale = (s: number) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
const turnY180 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];

/** Highest surface straight down through (x, z) among `prims`, or null. */
function surfaceAt(prims: readonly Primitive[], x: number, z: number): number | null {
  let best: number | null = null;
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION')!;
    const idx = prim.getIndices()!.getArray()!;
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    const c = [0, 0, 0];
    for (let i = 0; i < idx.length; i += 3) {
      pos.getElement(idx[i]!, a);
      pos.getElement(idx[i + 1]!, b);
      pos.getElement(idx[i + 2]!, c);
      // Barycentric test in the xz-plane.
      const d = (b[2]! - c[2]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[2]! - c[2]!);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((b[2]! - c[2]!) * (x - c[0]!) + (c[0]! - b[0]!) * (z - c[2]!)) / d;
      const v = ((c[2]! - a[2]!) * (x - c[0]!) + (a[0]! - c[0]!) * (z - c[2]!)) / d;
      const w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const y = u * a[1]! + v * b[1]! + w * c[1]!;
      if (best === null || y > best) best = y;
    }
  }
  return best;
}

async function loadPier(io: Awaited<ReturnType<typeof packIO>>): Promise<Document> {
  const doc = await io.read(await fetchPolyHavenModel('modular_wooden_pier'));
  await doc.transform(weld());
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const byName = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
  const roots: Node[] = [];
  for (const [name, source] of Object.entries(PIER_SECTIONS)) {
    const node = byName.get(source);
    if (!node) throw new Error(`pier: no node ${source}`);
    const mesh = bakeNodes(doc, [node], name, IDENTITY);
    const before = mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);
    for (const prim of mesh.listPrimitives()) {
      simplify(prim, Math.round((PIER_TRIANGLES * triangleCountOf(prim)) / before));
    }
    roots.push(doc.createNode(name).setMesh(mesh));
  }
  // Deck height: straight down through the middle of the plain section.
  const mid = roots[0]!;
  const { min, max } = getBounds(mid);
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const deck = surfaceAt(mid.getMesh()!.listPrimitives(), cx, cz);
  if (deck === null) throw new Error('pier: no deck under the middle of pier_mid');
  for (const root of roots) {
    // Deck at y = 0 everywhere; each section centered on its own footprint
    // (the sim lays them out by center, packages/sim/src/marina.ts).
    const own = getBounds(root);
    transformMesh(root.getMesh()!, translate(-(own.min[0] + own.max[0]) / 2, -deck, -(own.min[2] + own.max[2]) / 2));
    const b = getBounds(root);
    const tris = root.getMesh()!.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);
    const center = [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2];
    console.log(
      `${root.getName().padEnd(12)} ${tris} tris, z ${b.min[2].toFixed(2)}..${b.max[2].toFixed(2)}, y ${b.min[1].toFixed(2)}..${b.max[1].toFixed(2)}, ` +
        `deck ${[0.15, 0.3, 0.5, 0.7, 0.85].map((f) => surfaceAt(root.getMesh()!.listPrimitives(), center[0]!, b.min[2] + (b.max[2] - b.min[2]) * f)?.toFixed(2)).join(' ')} (−z → +z)`,
    );
  }
  for (const node of doc.getRoot().listNodes()) if (!roots.includes(node)) node.dispose();
  for (const root of roots) scene.addChild(root);
  return doc;
}

async function loadBoat(io: Awaited<ReturnType<typeof packIO>>): Promise<Document> {
  const file = await download(BOAT_URL, join(CACHE, 'objaverse', 'fisher_boat.glb'));
  const doc = await io.read(file);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const nodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh());
  const mesh = bakeNodes(doc, nodes, 'fishing_boat', multiply(turnY180, scale(BOAT_SCALE)));
  const root = doc.createNode('fishing_boat').setMesh(mesh);
  const { min, max } = getBounds(root);
  transformMesh(mesh, translate(-(min[0] + max[0]) / 2, -(min[1] + BOAT_WATERLINE * BOAT_SCALE), -(min[2] + max[2]) / 2));
  const b = getBounds(root);
  console.log(
    `fishing_boat ${mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0)} tris, ` +
      `${(b.max[0] - b.min[0]).toFixed(2)} × ${(b.max[1] - b.min[1]).toFixed(2)} × ${(b.max[2] - b.min[2]).toFixed(2)} m, keel ${b.min[1].toFixed(2)}`,
  );
  for (const node of doc.getRoot().listNodes()) if (node !== root) node.dispose();
  for (const other of doc.getRoot().listScenes()) for (const child of other.listChildren()) other.removeChild(child);
  scene.addChild(root);
  return doc;
}

const io = await packIO();
await writePack(io, [await loadPier(io), await loadBoat(io)], OUT, 1024);
