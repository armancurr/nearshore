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

/**
 * The other vehicles, from the Objaverse mirror of Sketchfab (CC-BY 4.0):
 * each is scaled to real size, turned to face −z, centered on x/z, and
 * stood with `floor` (a fraction of its height above the lowest point) at
 * y = 0: the waterline for the jet ski, the tires' contact for the bike.
 */
interface VehicleSource {
  readonly name: string;
  readonly url: string;
  /** Length after scaling, meters (along the long axis). */
  readonly length: number;
  /** Turn about y after the source's own transforms, degrees. */
  readonly turn: number;
  readonly floor: number;
  /** Nodes to leave out (a display floor). */
  readonly skip?: RegExp;
  /** Overrides for glossy sources that read as plastic toys. */
  readonly roughness?: number;
  /** Simplify to about this many triangles. */
  readonly triangles?: number;
  /** Undo a small yaw the source's root mesh node carries, degrees. */
  readonly unYaw?: number;
}

const VEHICLES: VehicleSource[] = [
  {
    // "Jetski" by cm21.
    name: 'jet_ski',
    url: 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-129/d011473f3ea64da28bdc194013480610.glb',
    length: 3.2,
    turn: 90,
    floor: 0.24,
    roughness: 0.38,
    triangles: 9000,
  },
  {
    // "Dirt Bike" by KobieCaestecker: a weathered scrambler.
    name: 'dirt_bike',
    url: 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-048/792295f9b1c347a09d776edab55f997e.glb',
    length: 2.1,
    turn: 90,
    floor: 0,
    skip: /floor/i,
    unYaw: -4.7,
  },
];

const turnY = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
};

async function loadVehicle(io: Awaited<ReturnType<typeof packIO>>, v: VehicleSource): Promise<Document> {
  const file = await download(v.url, join(CACHE, 'objaverse', `${v.name}.glb`));
  const doc = await io.read(file);
  await doc.transform(weld());
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const nodes = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh() && !(v.skip && v.skip.test(n.getName())) && !(v.skip && n.getParentNode() && v.skip.test(n.getParentNode()!.getName())));
  // Measure first, at the source's scale, to find the scale for the real length.
  const probe = bakeNodes(doc, nodes, 'probe', turnY(v.turn + (v.unYaw ?? 0)));
  const probeNode = doc.createNode('probe').setMesh(probe);
  const pb = getBounds(probeNode);
  const s = v.length / Math.max(pb.max[0] - pb.min[0], pb.max[2] - pb.min[2]);
  probeNode.dispose();
  probe.listPrimitives().forEach((p) => p.dispose());
  probe.dispose();

  const mesh = bakeNodes(doc, nodes, v.name, multiply(scale(s), turnY(v.turn + (v.unYaw ?? 0))));
  if (v.triangles !== undefined) {
    const before = mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0);
    for (const prim of mesh.listPrimitives()) simplify(prim, Math.round((v.triangles * triangleCountOf(prim)) / before));
  }
  const root = doc.createNode(v.name).setMesh(mesh);
  const { min, max } = getBounds(root);
  transformMesh(mesh, translate(-(min[0] + max[0]) / 2, -(min[1] + (max[1] - min[1]) * v.floor), -(min[2] + max[2]) / 2));
  if (v.roughness !== undefined) for (const prim of mesh.listPrimitives()) prim.getMaterial()?.setRoughnessFactor(v.roughness).setMetallicFactor(0);
  const b = getBounds(root);
  // The highest point (handlebars) sits toward the front: check the turn put the front at −z.
  let top = { y: -Infinity, z: 0 };
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION')!;
    const e = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, e);
      if (e[1]! > top.y) top = { y: e[1]!, z: e[2]! };
    }
  }
  console.log(
    `${v.name.padEnd(12)} ${mesh.listPrimitives().reduce((n, p) => n + triangleCountOf(p), 0)} tris, ` +
      `${(b.max[0] - b.min[0]).toFixed(2)} × ${(b.max[1] - b.min[1]).toFixed(2)} × ${(b.max[2] - b.min[2]).toFixed(2)} m, ` +
      `y ${b.min[1].toFixed(2)}..${b.max[1].toFixed(2)}, highest point at z ${top.z.toFixed(2)}`,
  );
  for (const node of doc.getRoot().listNodes()) if (node !== root) node.dispose();
  for (const other of doc.getRoot().listScenes()) for (const child of other.listChildren()) other.removeChild(child);
  scene.addChild(root);
  return doc;
}

const io = await packIO();
const docs = [await loadPier(io), await loadBoat(io)];
for (const v of VEHICLES) docs.push(await loadVehicle(io, v));
await writePack(io, docs, OUT, 1024);
