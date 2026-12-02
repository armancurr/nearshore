/** Download helpers for Poly Haven (CC0) assets, cached in tools/assets/.cache. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const CACHE = resolve(import.meta.dirname, '.cache');

const HEADERS = { 'User-Agent': 'nearshore-asset-tool' };

/** Downloads `url` to `file` unless it is already cached. */
export async function download(url: string, file: string): Promise<string> {
  if (existsSync(file)) return file;
  mkdirSync(dirname(file), { recursive: true });
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

interface PolyHavenFile {
  url: string;
  include?: Record<string, { url: string }>;
}
/** files[map][resolution][format] */
export type PolyHavenFiles = Record<string, Record<string, Record<string, PolyHavenFile>>>;

export async function polyHavenFiles(id: string): Promise<PolyHavenFiles> {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Poly Haven files for ${id}: HTTP ${res.status}`);
  return (await res.json()) as PolyHavenFiles;
}

/** Downloads a Poly Haven model's 1k glTF with its buffers and textures; returns the .gltf path. */
export async function fetchPolyHavenModel(id: string): Promise<string> {
  const dir = join(CACHE, 'models', id);
  const gltf = join(dir, `${id}.gltf`);
  if (existsSync(gltf)) return gltf;
  const entry = (await polyHavenFiles(id))['gltf']?.['1k']?.['gltf'];
  if (!entry) throw new Error(`${id}: no 1k glTF`);
  for (const [path, file] of Object.entries(entry.include ?? {})) await download(file.url, join(dir, path));
  // The .gltf last, so a cached .gltf means everything it references is there.
  return download(entry.url, gltf);
}
