/**
 * Downloads the terrain ground textures from Poly Haven and ambientCG (both
 * CC0) and packs them for the client's terrain shader.
 *
 *   pnpm --filter @nearshore/tools-assets terrain
 *
 * Per layer it writes two 1024px WebP files to apps/client/public/assets/terrain/:
 *   <layer>_albedo.webp  RGB base color (lossy)
 *   <layer>_normal.webp  RG = OpenGL normal XY, B = height (near-lossless, so
 *                        the channels don't bleed into each other)
 *
 * The shader reconstructs normal Z and uses the height for height-based
 * blending between layers. Downloads are cached in tools/assets/.cache.
 * Every source is listed in assets/CREDITS.md.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';

type Source = { site: 'polyhaven' | 'ambientcg'; id: string };

/** Terrain layer → source texture. Order matches the client's TERRAIN_LAYERS. */
export const LAYERS: Record<string, Source> = {
  sand: { site: 'polyhaven', id: 'sand_03' },
  grass: { site: 'ambientcg', id: 'Grass004' },
  forest: { site: 'polyhaven', id: 'brown_mud_leaves_01' },
  rock: { site: 'polyhaven', id: 'lichen_rock' },
  trail: { site: 'polyhaven', id: 'rocky_trail' },
};

const SIZE = 1024;
const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/terrain');
const CACHE = resolve(import.meta.dirname, '.cache');

interface PolyHavenFile {
  url: string;
}
type PolyHavenFiles = Record<string, Record<string, Record<string, PolyHavenFile>>>;

async function download(url: string, file: string): Promise<string> {
  if (existsSync(file)) return file;
  const res = await fetch(url, { headers: { 'User-Agent': 'nearshore-asset-tool' } });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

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
  const zip = await download(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, join(CACHE, `${id}_1K-JPG.zip`));
  const dir = join(CACHE, `${id}_1K-JPG`);
  if (!existsSync(dir)) execFileSync('unzip', ['-q', '-o', zip, '-d', dir]);
  return {
    diffuse: join(dir, `${id}_1K-JPG_Color.jpg`),
    normal: join(dir, `${id}_1K-JPG_NormalGL.jpg`),
    height: join(dir, `${id}_1K-JPG_Displacement.jpg`),
  };
}

async function fetchPolyHaven(id: string): Promise<Maps> {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, {
    headers: { 'User-Agent': 'nearshore-asset-tool' },
  });
  if (!res.ok) throw new Error(`Poly Haven files for ${id}: HTTP ${res.status}`);
  const files = (await res.json()) as PolyHavenFiles;
  const pick = (map: string) => {
    const url = files[map]?.['1k']?.['jpg']?.url;
    if (!url) throw new Error(`${id}: no 1k jpg for ${map}`);
    return download(url, join(CACHE, `${id}_${map}_1k.jpg`));
  };
  return {
    diffuse: await pick('Diffuse'),
    normal: await pick('nor_gl'),
    height: await pick('Displacement'),
  };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  for (const [layer, source] of Object.entries(LAYERS)) {
    const maps = await fetchMaps(source);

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
