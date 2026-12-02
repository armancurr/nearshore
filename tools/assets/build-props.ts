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
import { resolve } from 'node:path';
import { buildPack, type PropSource } from './pack.ts';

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

await buildPack(PROPS, OUT, 512);
