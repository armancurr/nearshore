import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, renameSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

const publicAssets = fileURLToPath(new URL('./public/assets/', import.meta.url));
const simSource = fileURLToPath(new URL('../../packages/sim/src/', import.meta.url));

/** Fingerprint files Vite would otherwise copy to stable URLs. */
function fingerprintAssets() {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(publicAssets, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const fullPath = resolve(entry.parentPath, entry.name);
    const path = relative(publicAssets, fullPath).replaceAll('\\', '/');
    const hash = createHash('sha256').update(readFileSync(fullPath)).digest('hex').slice(0, 16);
    const ext = extname(path);
    const stem = ext ? path.slice(0, -ext.length) : path;
    files[path] = `${stem}-${hash}${ext}`;
  }
  return files;
}

/** Any change to the generator invalidates cached terrain, including its dependencies. */
function fingerprintWorld() {
  const hash = createHash('sha256').update('terrain-snapshot-v1');
  const paths = readdirSync(simSource, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts')).sort();
  for (const path of paths) hash.update(path).update('\0').update(readFileSync(resolve(simSource, path)));
  return hash.digest('hex');
}

export default defineConfig(({ command, mode }) => {
  const assets = command === 'build' ? fingerprintAssets() : {};
  // In dev the game server (Worker + MatchDO) runs inside this Vite server: one
  // process, one port, the next free one when 5173 is taken (other worktrees).
  // Production still builds the Worker with `wrangler deploy` in apps/server.
  process.env.CLOUDFLARE_ENV ??= 'dev';
  const devServer = command === 'serve' ? [cloudflare({ configPath: '../server/wrangler.jsonc' })] : [];
  return {
    define: {
      __ASSET_PATHS__: JSON.stringify(assets),
      __WORLD_CACHE_VERSION__: JSON.stringify(command === 'build' ? fingerprintWorld() : ''),
    },
    plugins: [...devServer, {
      name: 'nearshore-immutable-assets',
      apply: 'build',
      writeBundle(output) {
        const dir = resolve(output.dir ?? 'dist', 'assets');
        for (const [source, target] of Object.entries(assets)) {
          renameSync(resolve(dir, source), resolve(dir, target));
        }
      },
    }],
    server: {
      port: 5173,
    },
    build: {
      target: 'es2023',
      sourcemap: mode === 'profile',
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        output: {
          codeSplitting: { groups: [{ name: 'three', test: /\/node_modules\/three\// }] },
        },
      },
    },
  };
});
