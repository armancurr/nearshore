import { defineConfig } from 'vite';

export default defineConfig({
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
});
