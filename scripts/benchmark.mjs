import { performance } from 'node:perf_hooks';
import { ChartEngine, IntegrityLens, RangeIntelligence } from '../dist/sdk/index.js';

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  return {
    count: sorted.length,
    medianMs: Number(pick(0.5).toFixed(4)),
    p95Ms: Number(pick(0.95).toFixed(4)),
    maxMs: Number((sorted.at(-1) ?? 0).toFixed(4)),
  };
}

function makeBars(count) {
  const bars = new Array(count);
  let price = 100;
  for (let i = 0; i < count; i++) {
    const close = price + Math.sin(i * 0.1) * 0.5;
    bars[i] = {
      time: i * 60000,
      open: price,
      high: Math.max(price, close) + 0.4,
      low: Math.min(price, close) - 0.4,
      close,
      volume: 10,
      provisional: false,
      source: 'history',
    };
    price = close;
  }
  return bars;
}

function heapMB() {
  globalThis.gc?.();
  return Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2));
}

function runCoreFixture(totalBars, capacity) {
  const bars = makeBars(totalBars);
  const engine = new ChartEngine('BENCH', '1min', { capacity });
  const lens = new IntegrityLens(capacity);
  lens.setSchedule({ kind: 'continuous' });
  const tLoadStart = performance.now();
  engine.loadHistory(bars);
  const retained = engine.seriesBounds();
  lens.record(bars.slice(-capacity), { provider: 'bench', transport: 'rest', observedAt: totalBars * 60000 }, retained);
  const loadMs = Number((performance.now() - tLoadStart).toFixed(3));
  const end = totalBars * 60000;
  engine.setViewport({ from: Math.max(0, end - 300 * 60000), to: end });
  const visibleCount = engine.visible().length;

  // Warmup
  for (let i = 0; i < 30; i++) {
    engine.push({ time: end + i * 1000, price: 100 + (i % 5) * 0.1 });
  }

  // 3 repeated 600-tick runs (simulating 10 minutes at 1 event/second)
  const runs = [];
  for (let r = 0; r < 3; r++) {
    const times = [];
    const baseTime = end + (r + 1) * 600000;
    for (let i = 0; i < 600; i++) {
      const t0 = performance.now();
      const res = engine.push({ time: baseTime + i * 1000, price: 100 + Math.sin(i * 0.2) });
      if (res.candle) {
        lens.record([res.candle], { provider: 'bench', transport: 'websocket', observedAt: baseTime + i * 1000 }, engine.seriesBounds());
      }
      engine.visible();
      times.push(performance.now() - t0);
    }
    runs.push(stats(times));
  }

  // Burst 1000 ticks with IDs
  const burstTimes = [];
  const burstBase = end + 4 * 600000;
  for (let i = 0; i < 1000; i++) {
    const t0 = performance.now();
    engine.push({ time: burstBase + i * 50, price: 101 + (i % 10) * 0.05, id: `burst-${i}`, sequence: i });
    burstTimes.push(performance.now() - t0);
  }

  const snapT0 = performance.now();
  const snap = lens.snapshot(engine.visible(), engine.state().viewport.time, engine.seriesBounds(), '1min', burstBase + 60000);
  const integritySnapMs = Number((performance.now() - snapT0).toFixed(3));

  const range = new RangeIntelligence();
  range.select({ from: Math.max(0, end - 300 * 60000), to: end });
  const rangeT0 = performance.now();
  range.update(engine.candlesInRange(range.selection()), { symbol: 'BENCH', timeframe: '1min', asOf: burstBase + 60000, integrity: snap });
  const rangeUpdateMs = Number((performance.now() - rangeT0).toFixed(3));

  range.destroy();
  lens.destroy();
  engine.destroy();

  return { totalBars, capacity, visibleCount, loadMs, runs, burst1000: stats(burstTimes), integritySnapMs, rangeUpdateMs };
}

function runMultiInstance(instances, ticksPerRun = 600) {
  const baseBars = makeBars(1000);
  const startHeap = heapMB();
  const engines = Array.from({ length: instances }, (_, idx) => {
    const e = new ChartEngine(`SYM-${idx}`, '1min', { capacity: 10000 });
    e.loadHistory(baseBars);
    e.setViewport({ from: 700 * 60000, to: 1000 * 60000 });
    return e;
  });
  const latencies = [];
  for (let i = 0; i < ticksPerRun; i++) {
    const ts = 1000 * 60000 + i * 1000;
    for (let k = 0; k < instances; k++) {
      const t0 = performance.now();
      engines[k].push({ time: ts, price: 100 + Math.sin(i + k) });
      engines[k].visible();
      latencies.push(performance.now() - t0);
    }
  }
  const activeHeap = heapMB();
  engines.forEach(e => e.destroy());
  const destroyedHeap = heapMB();
  return { instances, ticksPerInstance: ticksPerRun, latency: stats(latencies), startHeapMB: startHeap, activeHeapMB: activeHeap, destroyedHeapMB: destroyedHeap };
}

function runLifecycleCycles(cycles = 100) {
  const bars = makeBars(300);
  const beforeHeap = heapMB();
  const t0 = performance.now();
  for (let i = 0; i < cycles; i++) {
    const e = new ChartEngine('CYCLE', '1min');
    const lens = new IntegrityLens();
    const range = new RangeIntelligence();
    const off = e.subscribe(() => {});
    e.loadHistory(bars);
    lens.setSchedule({ kind: 'continuous' });
    lens.record(bars, { provider: 'bench', transport: 'manual', observedAt: 300 * 60000 }, e.seriesBounds());
    range.select({ from: 0, to: 300 * 60000 });
    range.update(e.visible(), { symbol: 'CYCLE', timeframe: '1min', asOf: 300 * 60000, integrity: lens.snapshot(e.visible(), e.state().viewport.time, e.seriesBounds(), '1min', 300 * 60000) });
    off();
    range.destroy();
    lens.destroy();
    e.destroy();
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(2));
  const afterHeap = heapMB();
  return { cycles, elapsedMs, beforeHeapMB: beforeHeap, afterHeapMB: afterHeap };
}

const report = {
  checkedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  fixtures: [
    runCoreFixture(1000, 10000),
    runCoreFixture(10000, 10000),
    runCoreFixture(100000, 10000),
    runCoreFixture(100000, 100000),
  ],
  multiInstance: [runMultiInstance(1, 600), runMultiInstance(4, 600)],
  lifecycle: runLifecycleCycles(100),
};
console.log(JSON.stringify(report, null, 2));
