import { test, expect } from '@playwright/test';

test('renders real Canvas pixels, crosshair overlay and responsive high-DPI surfaces', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const canvases = page.locator('#chart canvas');
  await expect(canvases).toHaveCount(2);
  await expect(page.getByText('Synthetic fixture', { exact: true })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const canvas = document.querySelector('#chart canvas');
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0);
  })).toBe(true);
  const sizing = await canvases.first().evaluate(canvas => ({ width: canvas.width, css: canvas.getBoundingClientRect().width, dpr: window.devicePixelRatio }));
  expect(Math.abs(sizing.width - sizing.css * sizing.dpr)).toBeLessThanOrEqual(1);
  const hasUpAndDown = await canvases.first().evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let up = 0, down = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 65 && pixels[i + 1] === 217 && pixels[i + 2] === 174) up++;
      if (pixels[i] === 244 && pixels[i + 1] === 129 && pixels[i + 2] === 141) down++;
    }
    return { up, down };
  });
  expect(hasUpAndDown.up).toBeGreaterThan(10); expect(hasUpAndDown.down).toBeGreaterThan(10);
  const baseBefore = await canvases.first().evaluate(canvas => canvas.toDataURL());
  const box = await canvases.nth(1).boundingBox();
  await page.mouse.move(box.x + Math.min(120, box.width / 2), box.y + 150);
  await expect.poll(async () => canvases.nth(1).evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0))).toBe(true);
  expect(await canvases.first().evaluate(canvas => canvas.toDataURL())).toBe(baseBefore);
  await page.screenshot({ path: testInfo.outputPath('phase-3-crosshair.png'), fullPage: true });
  await page.mouse.move(0, 0);
  await expect.poll(async () => canvases.nth(1).evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.every((v, i) => i % 4 !== 3 || v === 0))).toBe(true);
  await page.setViewportSize({ width: 600, height: 800 });
  await expect.poll(async () => page.evaluate(() => Math.abs(document.querySelector('#chart canvas').getBoundingClientRect().width - document.querySelector('#chart').getBoundingClientRect().width) < 1)).toBe(true);
  await expect.poll(async () => canvases.first().evaluate(canvas => Math.abs(canvas.width - canvas.getBoundingClientRect().width * window.devicePixelRatio) <= 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('SDK supports empty, single, repeated updates, idle scheduling and full destruction', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const host = document.createElement('div'); host.style.cssText = 'width:640px;height:360px'; document.body.append(host);
    let requested = 0;
    const original = window.requestAnimationFrame;
    window.requestAnimationFrame = function(callback) { requested++; return original.call(window, callback); };
    const chart = createChart(host, { symbol: 'TEST' });
    const nextFrame = () => new Promise(resolve => original.call(window, resolve));
    await nextFrame(); await nextFrame();
    const emptyRendered = host.querySelectorAll('canvas').length === 2;
    chart.loadHistory([{ time: 0, open: 10, high: 10, low: 10, close: 10, source: 'history', provisional: false }]);
    chart.setViewport({ from: 0, to: 180000 });
    await nextFrame();
    const singlePriceValid = chart.state().viewport.price.from < 10 && chart.state().viewport.price.to > 10;
    const beforeBurst = requested;
    for (let i = 0; i < 100; i++) chart.push({ time: 60001 + i, price: 11 + i / 100 });
    const burstFrames = requested - beforeBurst;
    await nextFrame(); await nextFrame();
    const idleBefore = requested;
    await new Promise(resolve => setTimeout(resolve, 120));
    const idleRequests = requested - idleBefore;
    const timeBefore = chart.state().viewport.time;
    chart.resize(500, 280, 2); await nextFrame();
    const backingWidth = host.querySelector('canvas').width;
    const anchorStable = chart.state().viewport.time.from === timeBefore.from && chart.state().viewport.time.to === timeBefore.to;
    chart.push({ time: 60150, price: 12 });
    const retainedCanvases = [...host.querySelectorAll('canvas')];
    chart.destroy(); chart.destroy();
    await nextFrame();
    const removed = host.querySelectorAll('canvas').length === 0;
    const released = retainedCanvases.every(canvas => canvas.width === 0 && canvas.height === 0);
    const size = chart.state().size;
    const requestsAfterDestroy = requested;
    window.dispatchEvent(new Event('resize'));
    retainedCanvases[1].dispatchEvent(new PointerEvent('pointermove', { clientX: 20, clientY: 20 }));
    await nextFrame();
    const noWorkAfterDestroy = requested === requestsAfterDestroy;
    window.requestAnimationFrame = original; host.remove();
    return { emptyRendered, singlePriceValid, burstFrames, idleRequests, backingWidth, anchorStable, removed, released, size, noWorkAfterDestroy };
  });
  expect(result).toEqual({ emptyRendered: true, singlePriceValid: true, burstFrames: 1, idleRequests: 0, backingWidth: 1000, anchorStable: true, removed: true, released: true, size: 0, noWorkAfterDestroy: true });
});

test('separate SDK instances do not share surfaces or mutable state', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const hosts = [document.createElement('div'), document.createElement('div')];
    hosts.forEach(host => { host.style.cssText = 'width:400px;height:250px'; document.body.append(host); });
    const a = createChart(hosts[0], { symbol: 'A' }), b = createChart(hosts[1], { symbol: 'B' });
    a.push({ time: 1, price: 10 });
    const independent = b.state().size === 0 && a.state().size === 1;
    a.destroy();
    const bAlive = hosts[1].querySelectorAll('canvas').length === 2;
    b.push({ time: 1, price: 20 });
    const bSize = b.state().size;
    b.destroy(); hosts.forEach(host => host.remove());
    return { independent, bAlive, bSize };
  });
  expect(result).toEqual({ independent: true, bAlive: true, bSize: 1 });
});
