import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, renameSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const publicAssets = fileURLToPath(new URL('./public/assets/', import.meta.url));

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

export default defineConfig(({ command }) => {
  const assets = command === 'build' ? fingerprintAssets() : {};
  return {
    define: { __ASSET_PATHS__: JSON.stringify(assets) },
    plugins: [{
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
      strictPort: true,
      proxy: {
        '^/health(?:\\?|$)': 'http://127.0.0.1:8787',
        '/dev/match/': 'http://127.0.0.1:8787',
        '^/match/[^/]+/ws(?:\\?|$)': { target: 'http://127.0.0.1:8787', ws: true },
      },
    },
    build: { target: 'es2023', sourcemap: true, chunkSizeWarningLimit: 1500 },
  };
});
