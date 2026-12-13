import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser-tests',
  fullyParallel: false,
  use: { baseURL: 'http://127.0.0.1:4173', headless: true },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1 } },
    { name: 'mobile-dpr2', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
  webServer: [
    { command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: false },
    { command: 'node browser-tests/serve-examples.mjs', url: 'http://127.0.0.1:4180/health', reuseExistingServer: false },
  ],
});
