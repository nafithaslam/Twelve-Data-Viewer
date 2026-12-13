import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: 'examples', base: './', envPrefix: 'PULSE_PUBLIC_',
  resolve: { alias: { pulsechart: fileURLToPath(new URL('./dist/sdk/index.js', import.meta.url)) } },
  build: { outDir: '../dist/examples', emptyOutDir: true, target: 'es2022', rolldownOptions: { input: fileURLToPath(new URL('./examples/typescript.html', import.meta.url)) } },
});
