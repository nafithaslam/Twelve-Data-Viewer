import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  envPrefix: 'PULSE_PUBLIC_',
  build: { outDir: 'dist/sdk', emptyOutDir: false, target: 'es2022', sourcemap: false, lib: { entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)), name: 'PulseChart', formats: ['iife'], fileName: () => 'pulsechart.iife.js' } },
});
