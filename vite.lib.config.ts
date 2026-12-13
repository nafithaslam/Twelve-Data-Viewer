import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  envPrefix: 'PULSE_PUBLIC_',
  build: {
    outDir: 'dist/sdk', emptyOutDir: true, target: 'es2022', sourcemap: false,
    lib: {
      entry: { index: fileURLToPath(new URL('./src/index.ts', import.meta.url)), core: fileURLToPath(new URL('./src/core/index.ts', import.meta.url)), analytics: fileURLToPath(new URL('./src/analytics/index.ts', import.meta.url)), data: fileURLToPath(new URL('./src/data/index.ts', import.meta.url)) },
      formats: ['es'], fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].js' } },
  },
});
