import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 },
  build: { target: 'es2023', sourcemap: true, chunkSizeWarningLimit: 1500 },
});
