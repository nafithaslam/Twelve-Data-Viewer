import { test, expect } from '@playwright/test';

test('demo loads gateway history, applies live ticks, switches intervals and returns to the sample', async ({ page }, testInfo) => {
  const requests = [];
  const sockets = [];
  await page.route('**/api/history?**', async route => {
    const url = new URL(route.request().url()); requests.push(url);
    const timeframe = url.searchParams.get('interval'), duration = timeframe === '5min' ? 300000 : 60000;
    const now = Date.now(), start = Math.floor(now / duration) * duration;
    const closed = Array.from({ length: 12 }, (_, i) => ({ time: start - (12 - i) * duration, open: 100 + i, high: 103 + i, low: 98 + i, close: 101 + i, source: 'history', provisional: false }));
    await route.fulfill({ json: { symbol: 'BTC/USD', timeframe, closed, forming: { time: start, open: 112, high: 114, low: 111, close: 113, source: 'history', provisional: true }, observedAt: now, windowLimited: false } });
  });
  await page.routeWebSocket(/\/api\/stream\?/, socket => { sockets.push(socket); socket.send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' })); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect BTC/USD', exact: true }).click();
  await expect(page.locator('#instrument-name')).toHaveText('Bitcoin / US Dollar');
  await expect(page.locator('#fixture-label')).toHaveText('Twelve Data');
  await expect.poll(() => requests.length).toBe(1); await expect(page.locator('#feed-status')).toContainText('subscribed');
  sockets[0].send(JSON.stringify({ type: 'tick', symbol: 'BTC/USD', tick: { time: Math.floor(Date.now() / 1000) * 1000 + 1000, price: 115 } }));
  await expect(page.locator('#feed-status')).toContainText('live');
  await page.getByRole('button', { name: '5m', exact: true }).click();
  await expect(page.locator('#interval-label')).toHaveText('5min candles · UTC');
  expect(requests[1].searchParams.get('interval')).toBe('5min');
  expect(requests.every(url => !url.searchParams.has('apikey') && !url.searchParams.has('api_key'))).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('phase-5-gateway-fixture.png'), fullPage: true });
  await page.getByRole('button', { name: 'Return to sample', exact: true }).click();
  await expect(page.locator('#fixture-label')).toHaveText('Synthetic fixture');
  await expect(page.locator('#feed-status')).toHaveText('Sample mode');
});

test('history failures stay visible and do not substitute synthetic market prices', async ({ page }) => {
  await page.route('**/api/history?**', route => route.fulfill({ status: 403, json: { code: 403 } }));
  await page.routeWebSocket(/\/api\/stream\?/, socket => socket.send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' })));
  await page.goto('/'); await page.getByRole('button', { name: 'Connect BTC/USD', exact: true }).click();
  await expect(page.locator('#feed-status')).toContainText('403'); await expect(page.locator('#fixture-label')).toHaveText('Twelve Data');
  await expect(page.locator('#instrument-name')).toHaveText('Bitcoin / US Dollar');
});
