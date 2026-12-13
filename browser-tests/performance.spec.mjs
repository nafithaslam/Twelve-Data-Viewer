import { test, expect } from '@playwright/test';

test('reconnect during panning preserves inspection anchor and avoids raw data exposure', async ({ page }) => {
  const now = Date.now(), d = 60000, start = Math.floor(now / d) * d - 20 * d;
  const bar = slot => ({ time: start + slot * d, open: 100 + slot, high: 103 + slot, low: 98 + slot, close: 101 + slot, source: 'history', provisional: false });
  let historyCalls = 0;
  const sockets = [];
  await page.route('**/api/history?**', async route => {
    historyCalls++;
    const closed = Array.from({ length: 15 }, (_, i) => bar(i));
    await route.fulfill({ json: { symbol: 'BTC/USD', timeframe: '1min', closed, forming: null, observedAt: now, windowLimited: false } });
  });
  await page.routeWebSocket(/\/api\/stream\?/, socket => {
    sockets.push(socket);
    socket.send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' }));
  });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const host = document.createElement('div');
    host.style.cssText = 'width:640px;height:340px';
    document.body.append(host);
    const chart = createChart(host, { symbol: 'BTC/USD', schedule: { kind: 'continuous' } });
    const session = chart.connectData({ reconcileDelayMs: 50 });
    window.__pulseTest = { chart, host, session };
    return true;
  });
  expect(result).toBe(true);
  await expect.poll(() => historyCalls).toBe(1);
  const panned = await page.evaluate(() => {
    const { chart } = window.__pulseTest;
    chart.pan(-180000);
    return chart.state().viewport.time;
  });
  await page.evaluate(() => window.__pulseTest.chart.resize(420, 260));
  sockets[0].send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'reconnecting' }));
  sockets[0].send(JSON.stringify({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' }));
  await expect.poll(() => historyCalls).toBeGreaterThanOrEqual(2);
  const after = await page.evaluate(() => {
    const { chart, host } = window.__pulseTest;
    const viewport = chart.state().viewport.time;
    const followLive = chart.state().viewport.followLive;
    const globalCandleArrays = Object.keys(window).filter(k => k !== '__pulseTest' && Array.isArray(window[k]));
    const domArrayProps = [...host.querySelectorAll('*')].filter(el => Object.values(el).some(v => Array.isArray(v))).length;
    chart.destroy();
    host.remove();
    delete window.__pulseTest;
    return { viewport, followLive, globalCandleArrays, domArrayProps };
  });
  expect(after.viewport).toEqual(panned);
  expect(after.followLive).toBe(false);
  expect(after.globalCandleArrays).toEqual([]);
  expect(after.domArrayProps).toBe(0);
});

test('100 create and destroy cycles return DOM nodes and canvases to baseline', async ({ page }) => {
  await page.goto('/');
  const outcome = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const beforeNodes = document.body.querySelectorAll('*').length;
    const bars = Array.from({ length: 60 }, (_, i) => ({ time: i * 60000, open: 100, high: 102, low: 99, close: 101, source: 'history', provisional: false }));
    for (let i = 0; i < 100; i++) {
      const host = document.createElement('div');
      host.style.cssText = 'width:400px;height:260px';
      document.body.append(host);
      const chart = createChart(host, { symbol: 'CYCLE', schedule: { kind: 'continuous' } });
      chart.loadHistory(bars);
      chart.selectRange({ from: 0, to: 180000 });
      chart.rangeAnalysis();
      chart.destroy();
      host.remove();
    }
    await new Promise(r => requestAnimationFrame(r));
    return { beforeNodes, afterNodes: document.body.querySelectorAll('*').length };
  });
  expect(outcome.afterNodes).toBe(outcome.beforeNodes);
});
