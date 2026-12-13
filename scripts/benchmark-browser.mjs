import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from '@playwright/test';

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><body></body></html>');
      return;
    }
    if (url.pathname.startsWith('/sdk/')) {
      const root = resolve('dist/sdk');
      const file = resolve(root, '.' + decodeURIComponent(url.pathname.slice(4)));
      const mime = { '.js': 'text/javascript', '.html': 'text/html' }[extname(file)];
      if (!file.startsWith(root + sep) || !mime) throw new Error('bad path');
      res.writeHead(200, { 'Content-Type': mime });
      res.end(await readFile(file));
      return;
    }
    res.writeHead(404);
    res.end();
  } catch {
    res.writeHead(404);
    res.end();
  }
});

await new Promise(done => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/sdk/index.js');
    function stats(samples) {
      const s = [...samples].sort((a, b) => a - b);
      const p = q => Number((s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0).toFixed(3));
      return { count: s.length, medianMs: p(0.5), p95Ms: p(0.95), maxMs: Number((s.at(-1) ?? 0).toFixed(3)) };
    }
    function makeBars(count) {
      const bars = new Array(count);
      let close = 100;
      for (let i = 0; i < count; i++) {
        const next = close + Math.sin(i * 0.1) * 0.5;
        bars[i] = { time: i * 60000, open: close, high: Math.max(close, next) + 0.3, low: Math.min(close, next) - 0.3, close: next, source: 'history', provisional: false };
        close = next;
      }
      return bars;
    }
    const nextFrame = () => new Promise(r => requestAnimationFrame(() => r(performance.now())));

    // 1. Update-to-paint latency with 10k bars, 300 visible (1 instance)
    const host = document.createElement('div');
    host.style.cssText = 'width:900px;height:420px';
    document.body.append(host);
    const chart = createChart(host, { symbol: 'BENCH', timeframe: '1min', capacity: 10000, schedule: { kind: 'continuous' } });
    chart.loadHistory(makeBars(10000));
    chart.setViewport({ from: 9700 * 60000, to: 10000 * 60000 });
    await nextFrame();

    // Warmup
    for (let i = 0; i < 10; i++) {
      chart.push({ time: 10000 * 60000 + i * 1000, price: 100 + i * 0.1 });
      await nextFrame();
    }

    const updateToPaint = [];
    for (let i = 10; i < 70; i++) {
      const t0 = performance.now();
      chart.push({ time: 10000 * 60000 + i * 1000, price: 100 + Math.sin(i) });
      const t1 = await nextFrame();
      updateToPaint.push(t1 - t0);
    }

    // Zoomed out to 10,000 visible bars
    chart.setViewport({ from: 0, to: 10000 * 60000 });
    const z0 = performance.now();
    const z1 = await nextFrame();
    const zoomedOut10kFrameMs = Number((z1 - z0).toFixed(3));

    // Data hygiene check while active
    const globalArrays = Object.keys(window).filter(k => {
      try { return Array.isArray(window[k]) && window[k].some(v => v && typeof v === 'object' && 'open' in v && 'close' in v); }
      catch { return false; }
    });
    const domArrays = [...host.querySelectorAll('*')].filter(el => Object.values(el).some(v => Array.isArray(v))).length;

    chart.destroy();
    host.remove();

    // 2. 4 concurrent instances update-to-paint
    const hosts4 = Array.from({ length: 4 }, () => {
      const h = document.createElement('div');
      h.style.cssText = 'width:450px;height:280px;display:inline-block';
      document.body.append(h);
      return h;
    });
    const charts4 = hosts4.map((h, i) => {
      const c = createChart(h, { symbol: `SYM-${i}`, timeframe: '1min', capacity: 10000 });
      c.loadHistory(makeBars(1000));
      c.setViewport({ from: 700 * 60000, to: 1000 * 60000 });
      return c;
    });
    await nextFrame();
    const fourInstanceLatencies = [];
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      charts4.forEach((c, idx) => c.push({ time: 1000 * 60000 + i * 1000, price: 100 + idx + Math.sin(i) }));
      const t1 = await nextFrame();
      fourInstanceLatencies.push(t1 - t0);
    }
    charts4.forEach(c => c.destroy());
    hosts4.forEach(h => h.remove());

    // 3. 100 create/destroy cycles
    const bars300 = makeBars(300);
    const beforeNodes = document.body.querySelectorAll('*').length;
    const beforeHeap = performance.memory?.usedJSHeapSize ?? null;
    const c0 = performance.now();
    for (let i = 0; i < 100; i++) {
      const h = document.createElement('div');
      h.style.cssText = 'width:400px;height:250px';
      document.body.append(h);
      const c = createChart(h, { symbol: 'CYCLE', timeframe: '1min', schedule: { kind: 'continuous' } });
      c.loadHistory(bars300);
      c.selectRange({ from: 0, to: 180000 });
      c.rangeAnalysis();
      c.destroy();
      h.remove();
    }
    await nextFrame();
    const cycle100Ms = Number((performance.now() - c0).toFixed(2));
    const afterNodes = document.body.querySelectorAll('*').length;
    const afterHeap = performance.memory?.usedJSHeapSize ?? null;

    return {
      userAgent: navigator.userAgent,
      dpr: window.devicePixelRatio,
      singleInstanceUpdateToPaint: stats(updateToPaint),
      zoomedOut10kFrameMs,
      fourInstanceUpdateToPaint: stats(fourInstanceLatencies),
      hygiene: { globalCandleArrays: globalArrays.length, domArrayProps: domArrays },
      lifecycle100: { cycle100Ms, beforeNodes, afterNodes, beforeHeap, afterHeap },
    };
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  server.close();
}
