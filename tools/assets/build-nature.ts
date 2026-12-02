/**
 * Packs the Quaternius Stylized Nature MegaKit (glTF folder) into one
 * optimized GLB for the client (§6.4, §8).
 *
 *   pnpm --filter @nearshore/tools-assets nature <path/to/pack/glTF>
 *
 * Every model becomes a root node named after its file (e.g. "CommonTree_1"),
 * so the client can look models up by name. Shared textures (bark, leaves) are
 * stored once. Geometry is meshopt-compressed; textures are resized WebP.
 *
 * The source pack is not committed; download it from
 * https://quaternius.com/packs/stylizednaturemegakit.html (CC0, see
 * assets/CREDITS.md).
 */
import { readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  mergeDocuments,
  meshopt,
  prune,
  textureCompress,
  unpartition,
  weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

/** Skipped: models we don't use (rocks and pebbles come from rocks.glb). */
const SKIP = /^(RockPath_|Petal_|Mushroom_|Rock_|Pebble_)/;

const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/nature/nature.glb');

async function main(): Promise<void> {
  const srcDir = process.argv[2];
  if (!srcDir) throw new Error('usage: build-nature.ts <path/to/Stylized Nature MegaKit/glTF>');

  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith('.gltf') && !SKIP.test(f))
    .sort();

  const target = await io.read(join(srcDir, files[0]!));
  const scene = target.getRoot().getDefaultScene() ?? target.getRoot().listScenes()[0]!;
  for (const file of files.slice(1)) {
    const source = await io.read(join(srcDir, file));
    mergeDocuments(target, source);
  }

  // Collapse every merged scene into one, one named root node per model.
  for (const other of target.getRoot().listScenes()) {
    if (other === scene) continue;
    for (const child of other.listChildren()) scene.addChild(child);
    other.dispose();
  }
  const names = scene.listChildren().map((n) => n.getName());
  const expected = files.map((f) => basename(f, '.gltf'));
  for (const name of expected) {
    if (!names.includes(name)) throw new Error(`model node "${name}" missing after merge`);
  }

  await target.transform(
    unpartition(),
    dedup(),
    prune(),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );

  await io.write(OUT, target);
  console.log(`wrote ${OUT} (${expected.length} models)`);
}

await main();
