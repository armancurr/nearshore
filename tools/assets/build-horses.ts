/**
 * The riding horse: "Horse" by sevketkabatas (CC-BY 4.0, Sketchfab via the
 * Objaverse mirror), a photo-textured draft horse. The source rig can't walk
 * (one bone for both forelegs, one for both hind legs), so blender/horse.py
 * re-rigs it with four real legs and authors its gaits: idle, walk, trot,
 * canter, gallop (one in-place loop each). `blender` must be on PATH or in
 * BLENDER.
 *
 *   pnpm --filter @nearshore/tools-assets horses
 *
 * Writes apps/client/public/assets/horses/horse.glb: 1.65 m at the withers,
 * hooves on y = 0, centred between its hooves, facing +z. Listed in
 * assets/CREDITS.md.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { dedup, meshopt, prune, resample, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { packIO } from './pack.ts';
import { CACHE, download } from './polyhaven.ts';

const SOURCE_URL =
  'https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-124/53a6eb7ccf054aa2a378dd7ec08f88fe.glb';
const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/horses/horse.glb');

console.log('Downloading the source horse…');
const source = await download(SOURCE_URL, join(CACHE, 'objaverse', 'horse.glb'));

console.log('Rigging and animating in Blender…');
const raw = join(CACHE, 'horse', 'horse_raw.glb');
mkdirSync(join(CACHE, 'horse'), { recursive: true });
execFileSync(
  process.env.BLENDER ?? 'blender',
  ['-b', '--factory-startup', '-P', resolve(import.meta.dirname, 'blender/horse.py'), '--', source, raw],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);

console.log('Optimizing…');
const io = await packIO();
await MeshoptEncoder.ready;
const doc = await io.read(raw);
// The source marks everything fully metallic with a metal/rough map; a coat, mane and eyes are none of that.
for (const m of doc.getRoot().listMaterials()) {
  const name = m.getName().toLowerCase();
  m.setMetallicFactor(0).setMetallicRoughnessTexture(null);
  m.setRoughnessFactor(name.includes('eye') ? 0.25 : name.includes('hair') ? 0.85 : 0.72);
  m.setName(name.includes('eye') ? 'horse_eye' : name.includes('hair') ? 'horse_hair' : 'horse_coat');
}
await doc.transform(
  dedup(),
  prune(),
  resample(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
mkdirSync(resolve(OUT, '..'), { recursive: true });
await io.write(OUT, doc);
console.log('wrote', OUT);
