import { test, expect } from '@playwright/test';

async function setup(page, options = {}) {
  await page.goto('/');
  const handle = await page.evaluateHandle(async options => {
    const { createChart } = await import('/src/index.ts');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:8px;left:8px;width:calc(100vw - 16px);height:350px;z-index:10'; document.body.append(host);
    const chart = createChart(host, { symbol: 'TEST', ...options });
    chart.loadHistory(Array.from({ length: 120 }, (_, i) => ({ time: i * 60000, open: 10, high: 12, low: 9, close: 11, source: 'history', provisional: false })));
    chart.setViewport({ from: 1200000, to: 2400000 });
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { chart, host };
  }, options);
  return { handle, surface: page.locator('body > div .pulsechart-surface') };
}
async function state(handle) { return handle.evaluate(({ chart }) => chart.state()); }
async function cleanup(handle) { await handle.evaluate(({ chart, host }) => { chart.destroy(); host.remove(); }); await handle.dispose(); }

test('mouse drag pans, wheel anchors to cursor, and plain wheel remains available to the page', async ({ page }) => {
  const { handle, surface } = await setup(page); const box = await surface.boundingBox();
  const initial = await state(handle), width = initial.viewport.width;
  await page.mouse.move(box.x + 80, box.y + 130); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 130, { steps: 5 }); await page.mouse.up();
  const panned = await state(handle);
  expect(panned.viewport.time.from).toBeCloseTo(1200000 - 40 / width * 1200000, 3); expect(panned.viewport.followLive).toBe(false);
  const wheelResult = await surface.evaluate(element => {
    const box = element.getBoundingClientRect(); const event = new WheelEvent('wheel', { clientX: box.x + 100, clientY: box.y + 130, deltaY: 100, bubbles: true, cancelable: true }); element.dispatchEvent(event); return event.defaultPrevented;
  });
  expect(wheelResult).toBe(false); expect((await state(handle)).viewport.time).toEqual(panned.viewport.time);
  const x = 100 - 16, beforeAnchor = panned.viewport.time.from + x / width * (panned.viewport.time.to - panned.viewport.time.from);
  await surface.evaluate(element => { const b = element.getBoundingClientRect(); element.dispatchEvent(new WheelEvent('wheel', { clientX: b.x + 100, clientY: b.y + 130, deltaY: -200, ctrlKey: true, bubbles: true, cancelable: true })); });
  const zoomed = await state(handle);
  expect(zoomed.viewport.time.to - zoomed.viewport.time.from).toBeLessThan(1200000);
  expect(zoomed.viewport.time.from + x / width * (zoomed.viewport.time.to - zoomed.viewport.time.from)).toBeCloseTo(beforeAnchor, 3);
  await expect.poll(async () => {
    const settled = await state(handle);
    return settled.viewport.time.from + x / width * (settled.viewport.time.to - settled.viewport.time.from);
  }).toBeCloseTo(beforeAnchor, 3);
  const settledSpan = await page.waitForTimeout(260).then(async () => { const s = await state(handle); return s.viewport.time.to - s.viewport.time.from; });
  expect(settledSpan).toBeLessThan(zoomed.viewport.time.to - zoomed.viewport.time.from);
  await cleanup(handle);
});

test('keyboard navigation, live updates and timeframe switching preserve historical context', async ({ page }) => {
  const { handle, surface } = await setup(page);
  await surface.focus(); await page.keyboard.press('ArrowLeft'); const panned = await state(handle);
  expect(panned.viewport.time.from).toBe(1020000);
  await handle.evaluate(({ chart }) => { chart.push({ time: 7200001, price: 12 }); chart.setTimeframe('5min', [{ time: 1200000, open: 10, high: 11, low: 9, close: 10, source: 'history', provisional: false }]); });
  const switched = await state(handle); expect(switched.viewport.time).toEqual(panned.viewport.time); expect(switched.timeframe).toBe('5min');
  await page.keyboard.press('End'); expect((await state(handle)).viewport.followLive).toBe(true);
  await page.keyboard.press('+'); expect((await state(handle)).viewport.followLive).toBe(false);
  await cleanup(handle);
});

test('touch pan and pinch use real pointer delivery, inspect leaves the viewport stationary', async ({ page, context }) => {
  const { handle, surface } = await setup(page); const box = await surface.boundingBox();
  const cdp = await context.newCDPSession(page); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const touch = (id, x) => ({ id, x: box.x + x, y: box.y + 140 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, 80)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, 125)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const panned = await state(handle); expect(panned.viewport.time.from).toBeLessThan(1200000);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, 70), touch(2, 140)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, 50), touch(2, 165)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const pinched = await state(handle); expect(pinched.viewport.time.to - pinched.viewport.time.from).toBeLessThan(panned.viewport.time.to - panned.viewport.time.from);
  await handle.evaluate(({ chart }) => chart.setInteractionMode('inspect'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, 90)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, 130)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect((await state(handle)).viewport.time).toEqual(pinched.viewport.time);
  await cdp.detach(); await cleanup(handle);
});

test('timeframe controls and zoom buttons work through the public SDK', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: '5m', exact: true }).click();
  await expect(page.locator('#interval-label')).toHaveText('5min candles · UTC');
  await expect(page.getByRole('button', { name: '5m', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Follow latest', exact: true }).click();
  await expect(page.locator('#view-status')).toHaveText('Following latest');
});
