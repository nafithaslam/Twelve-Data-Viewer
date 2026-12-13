import { test, expect } from '@playwright/test';

test('integrity panel explains sample gaps, unknown schedules and actual sample recovery', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.locator('#integrity-status')).toHaveText('2 suspected slots');
  await expect(page.locator('#integrity-gaps')).toContainText('Suspected gap');
  await expect(page.locator('#integrity-sources')).toContainText('synthetic / manual');
  await expect(page.locator('#observed-coverage')).not.toHaveText('Unavailable');
  const amberPixel = await page.locator('#chart canvas').first().evaluate(canvas => {
    const width = canvas.getBoundingClientRect().width, height = canvas.getBoundingClientRect().height, ratio = canvas.width / width;
    const x = 16 + 26 / 62 * (width - 110), y = 42 + (height - 76) * 0.55;
    return [...canvas.getContext('2d').getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data];
  });
  expect(amberPixel.slice(0, 3)).not.toEqual([255, 255, 255]);
  await page.screenshot({ path: testInfo.outputPath('phase-6-suspected-gap.png'), fullPage: true });
  await page.locator('#market-schedule').selectOption('unknown');
  await expect(page.locator('#observed-coverage')).toHaveText('Unavailable');
  await expect(page.locator('#integrity-status')).toHaveText('2 unexplained slots');
  await expect(page.locator('#integrity-warnings')).toContainText('Market closures may explain');
  await page.locator('#market-schedule').selectOption('continuous');
  await page.getByRole('button', { name: 'Repair sample gap', exact: true }).click();
  await expect(page.locator('#integrity-status')).toHaveText('No interval gaps detected');
  await expect(page.locator('#observed-coverage')).toHaveText('100.0%');
  await expect(page.locator('#integrity-gaps')).toContainText('Recovered observation');
  await expect(page.getByRole('button', { name: 'Repair sample gap', exact: true })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('phase-6-recovered.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('public integrity metadata is immutable, isolated and cleaned up', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const host = document.createElement('div'), other = document.createElement('div');
    host.style.cssText = other.style.cssText = 'height:200px;width:300px'; document.body.append(host, other);
    const chart = createChart(host, { symbol: 'TEST', schedule: { kind: 'continuous' } }), b = createChart(other, { symbol: 'OTHER' });
    const bar = time => ({ time, open: 10, high: 12, low: 9, close: 11, source: 'history', provisional: false });
    chart.loadHistory([bar(0), bar(120000)], { observedAt: 180000, provider: 'fixture' }); chart.setViewport({ from: 0, to: 180000 });
    const before = chart.integrity({ asOf: 180000 });
    chart.reconcile([bar(60000)], { observedAt: 240000, provider: 'fixture' });
    const after = chart.integrity({ asOf: 240000 }), provenance = chart.provenanceAt(60000);
    const isolated = b.provenanceAt(60000) === null && b.state().size === 0;
    const immutable = Object.isFrozen(after) && Object.isFrozen(after.annotations) && Object.isFrozen(provenance);
    const rawDataAbsent = [...host.querySelectorAll('*')].every(node => !Object.values(node).some(value => Array.isArray(value)));
    chart.destroy(); const cleaned = chart.provenanceAt(60000) === null; b.destroy(); host.remove(); other.remove();
    return { before: before.observedCoverage, after: after.observedCoverage, recoveredAt: provenance.recoveredAt, isolated, immutable, rawDataAbsent, cleaned };
  });
  expect(result.before).toBeCloseTo(2 / 3); expect(result).toMatchObject({ after: 1, recoveredAt: 240000, isolated: true, immutable: true, rawDataAbsent: true, cleaned: true });
});

test('targeted REST gap checks keep empty replies unresolved and heal only returned records', async ({ page }) => {
  const now = Date.now(), d = 60000, start = Math.floor(now / d) * d - 4 * d;
  const bar = time => ({ time, open: 100, high: 110, low: 90, close: 105, source: 'history', provisional: false });
  const requests = [];
  let provideRecord = false;
  await page.route('**/api/history?**', async route => {
    const url = new URL(route.request().url()); requests.push(url);
    const closed = url.searchParams.has('from') ? provideRecord ? [bar(start + d)] : [] : [bar(start), bar(start + 2 * d)];
    await route.fulfill({ json: { symbol: 'BTC/USD', timeframe: '1min', closed, forming: null, observedAt: now, windowLimited: false } });
  });
  await page.routeWebSocket(/\/api\/stream\?/, socket => socket.send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' })));
  await page.goto('/');
  const handle = await page.evaluateHandle(async () => {
    const { createChart } = await import('/src/index.ts'); const host = document.createElement('div'); host.style.cssText = 'width:500px;height:300px'; document.body.append(host);
    const chart = createChart(host, { symbol: 'BTC/USD', schedule: { kind: 'continuous' } }); const session = chart.connectData();
    return { chart, session, host };
  });
  await expect.poll(async () => handle.evaluate(({ chart }) => chart.state().size)).toBe(2);
  const before = await handle.evaluate(({ chart }, start) => { chart.setViewport({ from: start, to: start + 180000 }); return chart.integrity(); }, start);
  expect(before.suspectedSlots).toBe(1);
  await handle.evaluate(({ chart }) => chart.recoverIntegrityGap());
  const empty = await handle.evaluate(({ chart }) => chart.integrity());
  expect(empty.suspectedSlots).toBe(1); expect(empty.annotations.find(item => item.kind === 'suspected-gap').recovery).toBe('empty');
  expect(requests[1].searchParams.get('from')).toBe(String(start + d)); expect(requests[1].searchParams.get('to')).toBe(String(start + 2 * d));
  provideRecord = true;
  await handle.evaluate(({ chart }) => chart.recoverIntegrityGap());
  const healed = await handle.evaluate(({ chart }, start) => ({ view: chart.integrity(), provenance: chart.provenanceAt(start + 60000), viewport: chart.state().viewport.time }), start);
  expect(healed.view.suspectedSlots).toBe(0); expect(healed.view.observedCoverage).toBe(1);
  expect(healed.provenance).toMatchObject({ provider: 'Twelve Data', transport: 'rest', authoritative: true }); expect(healed.provenance.recoveredAt).not.toBeNull();
  expect(healed.viewport).toEqual({ from: start, to: start + 180000 });
  await handle.evaluate(({ chart, host }) => { chart.destroy(); host.remove(); }); await handle.dispose();
});
