/**
 * Downloads photoscanned ground plants from Poly Haven (CC0) and packs them
 * into one GLB for the vegetation layers under the trees: ferns, broad-leaf
 * undergrowth, nettles and flowers.
 *
 *   pnpm --filter @nearshore/tools-assets plants
 *
 * Most scans hold several variants side by side; each becomes its own root
 * node named after the scan's node (e.g. `fern_02_b`), at real-world scale,
 * centered on x/z and resting on y = 0. Leaves are alpha-tested cards
 * (MASK), simplified hard because they are instanced by the thousand.
 *
 * Writes apps/client/public/assets/plants/plants.glb. Sources are listed in
 * assets/CREDITS.md.
 */
import { resolve } from 'node:path';
import { buildPack, type PropSource } from './pack.ts';

export const PLANTS: PropSource[] = [
  // Forest floor.
  { id: 'fern_02', triangles: 700, split: true },
  { id: 'calathea_orbifolia_01', triangles: 700, split: ['a', 'b', 'c'] },
  { id: 'shrub_03', triangles: 600, split: true },
  { id: 'nettle_plant', triangles: 500, split: ['medium_a', 'tall_a', 'tall_b'] },
  // Flowers in the open (taller than the meadow grass).
  { id: 'periwinkle_plant', triangles: 600, split: ['02', '03'] },
];

const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/plants/plants.glb');

await buildPack(PLANTS, OUT, 1024);
