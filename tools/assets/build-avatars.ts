/**
 * Player avatars: Microsoft Rocketbox characters (MIT) with clips from the
 * Rocketbox animation library, one GLB per character in
 * apps/client/public/assets/avatars/. Downloads the sources from GitHub into
 * tools/assets/.cache/rocketbox/ (set GITHUB_TOKEN if the API rate limit bites),
 * converts them in Blender (blender/avatars.py; `blender` must be on PATH or
 * in BLENDER), then shrinks them: WebP textures, resampled animation,
 * meshopt geometry. Sources are listed in assets/CREDITS.md.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { dedup, meshopt, prune, resample, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { packIO } from './pack.ts';

const REPO = 'microsoft/Microsoft-Rocketbox';
const CACHE = resolve(import.meta.dirname, '.cache/rocketbox');
const OUT = resolve(import.meta.dirname, '../../apps/client/public/assets/avatars');

/** Characters: Rocketbox folder and the prefix its textures carry. Seat order: the first is player 1. */
export const AVATARS = [
  { name: 'Business_Male_05', prefix: 'm016' },
  { name: 'Business_Male_02', prefix: 'm008' },
] as const;

const ANIM = 'Assets/Animations';
/** Clips every avatar gets: name, then the Rocketbox file (`#frames` keeps only the start of a long take). */
export const CLIPS = [
  ['idle', `${ANIM}/all_animations_max_motextr_static/m_idle_neutral_01.max.fbx`],
  ['walk', `${ANIM}/all_animations_max_motextr_xy/m_walk_fast_01.max.fbx`],
  ['jog', `${ANIM}/all_animations_max_motextr_xy/m_run_neutral_01.max.fbx`],
  ['sprint', `${ANIM}/all_animations_max_motextr_xy/m_run_fast_01.max.fbx`],
  // A seated pose to build the riding pose from (the client turns the thighs out round the saddle).
  ['sit', `${ANIM}/all_animations_max_motextr_static/m_sit_chair_idle_neutral_01.max.fbx#2`],
] as const;

async function fetchRepoFile(path: string): Promise<void> {
  const target = resolve(CACHE, path);
  if (existsSync(target)) return;
  const headers: Record<string, string> = { Accept: 'application/vnd.github.raw', 'User-Agent': 'nearshore-assets' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${encodeURI(path)}`, { headers });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  console.log('  fetched', path);
}

const TEXTURES = ['body_color', 'body_normal', 'head_color', 'head_normal'];

console.log('Downloading Rocketbox sources…');
for (const a of AVATARS) {
  const dir = `Assets/Avatars/Professions/${a.name}`;
  await fetchRepoFile(`${dir}/Export/${a.name}.fbx`);
  for (const t of TEXTURES) await fetchRepoFile(`${dir}/Textures/${a.prefix}_${t}.tga`);
}
for (const [, file] of CLIPS) await fetchRepoFile(file.split('#')[0]!);
await fetchRepoFile('LICENSE.md');

console.log('Converting in Blender…');
const raw = resolve(CACHE, 'out');
mkdirSync(raw, { recursive: true });
execFileSync(
  process.env.BLENDER ?? 'blender',
  [
    '-b',
    '--factory-startup',
    '-P',
    resolve(import.meta.dirname, 'blender/avatars.py'),
    '--',
    CACHE,
    raw,
    ...AVATARS.map((a) => `${a.name}:${a.prefix}`),
    '--',
    ...CLIPS.map(([name, file]) => `${name}=${file}`),
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);

console.log('Optimizing…');
const io = await packIO();
await MeshoptEncoder.ready;
mkdirSync(OUT, { recursive: true });
for (const a of AVATARS) {
  const doc = await io.read(resolve(raw, `${a.name}.glb`));
  await doc.transform(
    dedup(),
    prune(),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const out = resolve(OUT, `${a.name}.glb`);
  await io.write(out, doc);
  console.log('wrote', out);
}
