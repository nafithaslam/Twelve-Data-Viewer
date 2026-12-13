import { defineConfig } from 'vite';

export default defineConfig({
  envPrefix: 'PULSE_PUBLIC_',
  server: { host: '127.0.0.1', proxy: { '/api': { target: 'http://127.0.0.1:8787', ws: true } } },
  build: { outDir: 'dist/demo' },
});
