import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const port = 8792;
const child = spawn(process.execPath, ['dist/server/main.js'], { env: { ...process.env, PULSE_GATEWAY_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
let exited = false; child.once('exit', () => { exited = true; });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (exited) throw new Error();
    try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) })).ok; } catch { /* startup */ }
    if (ready) break; await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const requests = [], errors = [];
  page.on('request', request => requests.push(request.url())); page.on('pageerror', () => errors.push('browser-error'));
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByRole('button', { name: 'Connect BTC/USD', exact: true }).click();
  await page.locator('#feed-status').filter({ hasText: /^live/ }).waitFor({ timeout: 45000 });
  if (errors.length || requests.some(url => url.includes('twelvedata.com') || /[?&](apikey|api_key)=/.test(url))) throw new Error();
  await page.screenshot({ path: 'docs/PHASE_5_LIVE_BROWSER.png', fullPage: true });
  const report = JSON.parse(readFileSync('docs/PHASE_5_LIVE_VERIFICATION.json', 'utf8'));
  report.browser = { checkedAt: new Date().toISOString(), productionPage: true, livePriceReceived: true, directProviderRequests: 0, pageErrors: errors.length, screenshot: 'PHASE_5_LIVE_BROWSER.png' };
  writeFileSync('docs/PHASE_5_LIVE_VERIFICATION.json', JSON.stringify(report, null, 2) + '\n');
  console.log('Production browser verification passed. Live BTC/USD reached Canvas through the local gateway, with no direct provider requests or page errors.');
} catch {
  console.error('Production browser verification failed. Check local gateway availability, quota and provider entitlement. Details suppressed.'); process.exitCode = 1;
} finally {
  await browser?.close();
  const stopped = new Promise(resolve => { if (exited) resolve(); else child.once('exit', resolve); });
  child.kill(); await stopped;
}
