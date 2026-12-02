/**
 * Downloads the terrain ground textures from Poly Haven and ambientCG (both
 * CC0) and packs them for the client's terrain shader.
 *
 *   pnpm --filter @nearshore/tools-assets terrain
 *
 * Writes two WebP files per layer at 1K (terrain/) or 2K (terrain-ultra/):
 *   <layer>_albedo.webp  RGB base color (lossy)
 *   <layer>_normal.webp  RG = OpenGL normal XY, B = height (near-lossless, so
 *                        the channels don't bleed into each other)
 *
 * The shader reconstructs normal Z and uses the height for height-based
 * blending between layers. Downloads are cached in tools/assets/.cache.
 * Every source is listed in assets/CREDITS.md.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { CACHE, download, polyHavenFiles } from './polyhaven.ts';

type Source = { site: 'polyhaven' | 'ambientcg'; id: string };

/** Terrain layer → source texture. Order matches the client's TERRAIN_LAYERS. */
export const LAYERS: Record<string, Source> = {
  sand: { site: 'polyhaven', id: 'sand_03' },
  grass: { site: 'ambientcg', id: 'Grass004' },
  forest: { site: 'polyhaven', id: 'brown_mud_leaves_01' },
  rock: { site: 'polyhaven', id: 'lichen_rock' },
  trail: { site: 'polyhaven', id: 'rocky_trail' },
};

const ULTRA = process.argv.includes('--ultra');
const RESOLUTION = ULTRA ? 2 : 1;
const SIZE = 1024 * RESOLUTION;
const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets', ULTRA ? 'terrain-ultra' : 'terrain');

interface Maps {
  diffuse: string;
  normal: string;
  height: string;
}

async function fetchMaps(source: Source): Promise<Maps> {
  return source.site === 'polyhaven' ? fetchPolyHaven(source.id) : fetchAmbientCg(source.id);
}

/** ambientCG ships a zip per resolution with Color, NormalGL and Displacement JPGs. */
async function fetchAmbientCg(id: string): Promise<Maps> {
  const stem = `${id}_${RESOLUTION}K-JPG`;
  const zip = await download(`https://ambientcg.com/get?file=${stem}.zip`, join(CACHE, `${stem}.zip`));
  const dir = join(CACHE, stem);
  if (!existsSync(dir)) execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
  return {
    diffuse: join(dir, `${stem}_Color.jpg`),
    normal: join(dir, `${stem}_NormalGL.jpg`),
    height: join(dir, `${stem}_Displacement.jpg`),
  };
}

async function fetchPolyHaven(id: string): Promise<Maps> {
  const files = await polyHavenFiles(id);
  const resolution = `${RESOLUTION}k`;
  const pick = (map: string) => {
    const url = files[map]?.[resolution]?.['jpg']?.url;
    if (!url) throw new Error(`${id}: no ${resolution} jpg for ${map}`);
    return download(url, join(CACHE, `${id}_${map}_${resolution}.jpg`));
  };
  const [diffuse, normal, height] = await Promise.all([pick('Diffuse'), pick('nor_gl'), pick('Displacement')]);
  return { diffuse, normal, height };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const downloads = await Promise.all(Object.entries(LAYERS).map(async ([layer, source]) => ({
    layer, source, maps: await fetchMaps(source),
  })));
  for (const { layer, source, maps } of downloads) {

    await sharp(maps.diffuse)
      .resize(SIZE, SIZE)
      .removeAlpha()
      .webp({ quality: 85 })
      .toFile(join(OUT, `${layer}_albedo.webp`));

    const normal = await sharp(maps.normal).resize(SIZE, SIZE).removeAlpha().raw().toBuffer();
    const height = await sharp(maps.height).resize(SIZE, SIZE).greyscale().raw().toBuffer();
    const packed = Buffer.alloc(SIZE * SIZE * 3);
    for (let i = 0; i < SIZE * SIZE; i++) {
      packed[i * 3] = normal[i * 3]!;
      packed[i * 3 + 1] = normal[i * 3 + 1]!;
      packed[i * 3 + 2] = height[i]!;
    }
    await sharp(packed, { raw: { width: SIZE, height: SIZE, channels: 3 } })
      .webp({ nearLossless: true, quality: 20, effort: 6 })
      .toFile(join(OUT, `${layer}_normal.webp`));

    console.log(`${layer.padEnd(7)} ← ${source.site} ${source.id}`);
  }
}

await main();
