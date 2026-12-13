import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { CandleAggregator, ChartEngine, EventEmitter, PriceScale, SeriesStore, TimeframeEngine, TimeScale, ViewportManager, type Candle } from '../src/index';

const bar = (time = 0, price = 100): Candle => ({ time, open: price, high: price + 2, low: price - 2, close: price + 1, volume: 3, provisional: false, source: 'history' });

it('keeps the core import graph local with no platform API access', () => {
  for (const file of readdirSync('src/core').filter(name => name.endsWith('.ts'))) {
    const source = readFileSync(`src/core/${file}`, 'utf8');
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) expect(match[1]).toMatch(/^\.\/[a-z-]+$/);
    expect(source).not.toMatch(/\b(window|document|fetch|WebSocket|requestAnimationFrame|setTimeout|setInterval)\s*[.(]/);
  }
});

describe('SeriesStore', () => {
  it('sorts history and binary-searches half-open visible ranges', () => {
    const store = new SeriesStore(); store.load([bar(120000), bar(0), bar(60000)]);
    expect(store.snapshot().map(c => c.time)).toEqual([0, 60000, 120000]);
    expect(store.visible({ from: 1, to: 120000 }).map(c => c.time)).toEqual([60000]);
  });
  it.each([{ high: 99 }, { low: 102 }, { close: Infinity }, { volume: -1 }, { time: 0.5 }])('rejects invalid OHLC atomically %j', patch => {
    const store = new SeriesStore(); store.load([bar()]);
    expect(() => store.load([bar(60000), { ...bar(), ...patch }])).toThrow(); expect(store.size).toBe(1);
  });
  it('rejects duplicate historical timestamps', () => { expect(() => new SeriesStore().load([bar(), bar()])).toThrow(); });
  it('inserts and replaces without duplicate buckets', () => {
    const store = new SeriesStore(); store.upsert(bar(60000)); store.upsert(bar()); store.upsert(bar(60000, 200));
    expect(store.size).toBe(2); expect(store.at(60000)?.open).toBe(200);
  });
  it('bounds memory and returns evictions including old inserts', () => {
    const store = new SeriesStore(2); store.load([bar(), bar(60000), bar(120000)]);
    expect(store.upsert(bar(180000))[0]?.time).toBe(60000);
    expect(store.upsert(bar(0))[0]?.time).toBe(0); expect(store.size).toBe(2);
  });
  it('isolates caller records and freezes snapshots', () => {
    const input = { ...bar() }; const store = new SeriesStore(); store.load([input]); input.open = 999;
    expect(store.snapshot()[0]?.open).toBe(100); expect(Object.isFrozen(store.snapshot())).toBe(true); expect(Object.isFrozen(store.snapshot()[0])).toBe(true);
  });
  it('handles empty storage', () => { expect(new SeriesStore().visible({ from: 0, to: 1 })).toEqual([]); });
});

describe('CandleAggregator', () => {
  it('uses event time for open close and extrema', () => {
    const a = new CandleAggregator('1min'); a.apply({ time: 30000, price: 105 }); a.apply({ time: 10000, price: 100 });
    expect(a.apply({ time: 20000, price: 90 }).candle).toMatchObject({ time: 0, open: 100, close: 105, high: 105, low: 90, provisional: true, source: 'live' });
  });
  it('creates a new bucket at the exact boundary', () => {
    const a = new CandleAggregator('1min'); a.apply({ time: 59999, price: 1 }); expect(a.apply({ time: 60000, price: 2 }).candle?.time).toBe(60000);
  });
  it('ignores exact replay', () => { const a = new CandleAggregator('1min'); const tick = { time: 1, price: 10, id: 'a' }; a.apply(tick); expect(a.apply(tick).status).toBe('duplicate'); expect(a.retainedTicks).toBe(1); });
  it('reports conflicting event IDs without changing accepted evidence', () => { const a = new CandleAggregator('1min'); a.apply({ time: 1, price: 10, id: 'a' }); expect(a.apply({ time: 2, price: 11, id: 'a' }).status).toBe('ambiguous'); expect(a.retainedTicks).toBe(1); });
  it('reports unsequenced equal-time prices as ambiguous', () => { const a = new CandleAggregator('1min'); a.apply({ time: 1, price: 10 }); expect(a.apply({ time: 1, price: 11 }).status).toBe('ambiguous'); });
  it('orders sequenced equal-time prices consistently across permutations', () => {
    const ticks = [{ time: 1, price: 12, sequence: 2 }, { time: 1, price: 10, sequence: 1 }, { time: 2, price: 11, sequence: 3 }];
    for (const indices of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [0, 2, 1], [1, 2, 0], [2, 0, 1]]) {
      const a = new CandleAggregator('1min'); let c: Candle | undefined;
      for (const i of indices) c = a.apply(ticks[i]!).candle;
      expect(c).toMatchObject({ open: 10, close: 11, high: 12, low: 10 });
    }
  });
  it('caps evidence and requests reconciliation for expired ticks', () => {
    const a = new CandleAggregator('1min', 2, 2); a.apply({ time: 1, price: 1 }); a.apply({ time: 2, price: 2 });
    expect(a.apply({ time: 3, price: 3 }).status).toBe('reconcile'); a.apply({ time: 120000, price: 4 });
    expect(a.apply({ time: 1, price: 1 }).status).toBe('reconcile'); expect(a.retainedTicks).toBe(1); a.clear(); expect(a.retainedTicks).toBe(0);
  });
  it('rejects invalid ticks', () => { expect(() => new CandleAggregator('1min').apply({ time: 1, price: NaN })).toThrow(); });
  it('detects conflicting identities across retained buckets', () => { const a = new CandleAggregator('1min'); a.apply({ time: 1, price: 1, id: 'x' }); expect(a.apply({ time: 60001, price: 2, id: 'x' }).status).toBe('ambiguous'); });
});

describe('TimeframeEngine', () => {
  it.each([['1min', 60000], ['5min', 300000], ['15min', 900000], ['1h', 3600000]] as const)('supports %s', (frame, duration) => {
    expect(TimeframeEngine.duration(frame)).toBe(duration); expect(TimeframeEngine.bucket(duration, frame)).toBe(duration);
  });
  it('handles origin and negative boundaries', () => { expect(TimeframeEngine.bucket(999, '1min', 1000)).toBe(-59000); expect(TimeframeEngine.bucket(-1, '1min')).toBe(-60000); });
  it('aggregates available bars without synthesizing empty groups', () => {
    const result = TimeframeEngine.aggregate([bar(60000, 110), bar(0, 100), bar(600000, 90)], '1min', '5min');
    expect(result).toHaveLength(2); expect(result[0]).toMatchObject({ time: 0, open: 100, close: 111, high: 112, low: 98, volume: 6, incomplete: true });
  });
  it('marks a complete group and does not guess unknown volume', () => {
    const bars = Array.from({ length: 5 }, (_, i) => bar(i * 60000));
    expect(TimeframeEngine.aggregate(bars, '1min', '5min')[0]?.incomplete).toBe(false);
    const { volume: _volume, ...withoutVolume } = bars[0]!;
    expect(TimeframeEngine.aggregate([withoutVolume], '1min', '5min')[0]?.volume).toBeUndefined();
  });
  it('rejects finer derivation and duplicate or unaligned input', () => {
    expect(() => TimeframeEngine.aggregate([], '1h', '1min')).toThrow(); expect(() => TimeframeEngine.aggregate([bar(), bar()], '1min', '5min')).toThrow(); expect(() => TimeframeEngine.aggregate([bar(1)], '1min', '5min')).toThrow();
  });
});

describe('scales and viewport', () => {
  it('round trips time and inverted prices', () => {
    const t = new TimeScale({ from: 100, to: 1100 }, 500), p = new PriceScale({ from: 10, to: 20 }, 200);
    for (const value of [100, 350, 1100]) expect(t.toTime(t.toX(value)!)).toBeCloseTo(value);
    for (const value of [10, 12.5, 20]) expect(p.toPrice(p.toY(value)!)).toBeCloseTo(value);
    expect(p.toY(20)).toBe(0);
  });
  it('handles absent domains and zero layout sizes', () => { expect(new TimeScale(null, 100).toTime(0)).toBeNull(); expect(new TimeScale({ from: 0, to: 1 }, 0).toX(0)).toBeNull(); expect(PriceScale.auto([], 100).domain).toBeNull(); });
  it('rejects invalid domains and layout', () => { expect(() => new TimeScale({ from: 1, to: 1 }, 1)).toThrow(); expect(() => new PriceScale(null, -1)).toThrow(); });
  it('auto-scales single and flat candles with configurable padding', () => {
    expect(PriceScale.auto([bar()], 100, 0.1).domain).toEqual({ from: 97.6, to: 102.4 });
    const scale = PriceScale.auto([{ ...bar(), open: 0, high: 0, low: 0, close: 0 }], 100, 0);
    expect(scale.toY(0)).toBe(50); expect(scale.toPrice(50)).toBe(0);
  });
  it('keeps cursor time fixed during zoom', () => { const t = new TimeScale({ from: 0, to: 1000 }, 500); const z = t.zoom(125, 0.5)!; expect(new TimeScale(z, 500).toTime(125)).toBe(t.toTime(125)); });
  it('keeps extreme flat price padding finite', () => { const p = Number.MAX_VALUE; const s = PriceScale.auto([{ ...bar(), open: p, high: p, low: p, close: p }], 100); expect(s.domain?.to).toBe(p); expect(s.toY(p)).toBe(0); });
  it('reports an unrepresentable price span as unavailable', () => { expect(PriceScale.auto([{ ...bar(), low: -Number.MAX_VALUE, high: Number.MAX_VALUE }], 100).domain).toBeNull(); });
  it('pans and preserves temporal range during resize', () => { const v = new ViewportManager({ from: 0, to: 1000 }); v.pan(100); v.resize(800, 400); expect(v.snapshot().time).toEqual({ from: 100, to: 1100 }); expect(v.snapshot().followLive).toBe(false); });
  it('follows latest data only when enabled and signals anchor eviction', () => { const v = new ViewportManager({ from: 0, to: 1000 }); v.updateBounds(0, 2000, false); expect(v.snapshot().time.to).toBe(2000); v.setTime({ from: 0, to: 1000 }); v.updateBounds(0, 3000, false); expect(v.snapshot().time.to).toBe(1000); expect(v.updateBounds(500, 3000, true)).toBe(true); expect(v.snapshot().followLive).toBe(false); });
});

describe('events and engine lifecycle', () => {
  it('subscribes and unsubscribes independently', () => { const e = new EventEmitter<number>(); let sum = 0; const off = e.subscribe(n => { sum += n; }); e.emit(2); off(); off(); e.emit(5); expect(sum).toBe(2); expect(e.size).toBe(0); });
  it('handles dispatch changes and exceptions deterministically', () => { const e = new EventEmitter<number>(); const seen: string[] = []; let off = (): void => {};
    e.subscribe(() => { seen.push('first'); off(); e.subscribe(() => { seen.push('new'); }); throw new Error('listener'); }); off = e.subscribe(() => { seen.push('removed'); });
    expect(e.emit(1)).toHaveLength(1); expect(seen).toEqual(['first']);
  });
  it('destroy during delivery stops remaining listeners', () => { const e = new EventEmitter<number>(); let called = false; e.subscribe(() => e.destroy()); e.subscribe(() => { called = true; }); e.emit(1); expect(called).toBe(false); e.destroy(); expect(() => e.subscribe(() => {})).toThrow(); });
  it('preserves historical authoritative bars and reconciles provisional history', () => {
    const e = new ChartEngine('BTC/USD'); e.loadHistory([bar()]); expect(e.push({ time: 1, price: 999 }).status).toBe('reconcile');
    e.push({ time: 60001, price: 110 }); e.reconcile([bar(60000, 105)]); expect(e.visible().find(c => c.time === 60000)).toMatchObject({ open: 105, source: 'history', provisional: false });
    e.push({ time: 120001, price: 120 }); e.reconcile([bar()]); expect(e.visible().find(c => c.time === 120000)?.close).toBe(120);
  });
  it('keeps historical inspection stable under live append and prepend', () => {
    const e = new ChartEngine('A'); e.loadHistory([bar(60000)]); e.setViewport({ from: 0, to: 120000 }); e.push({ time: 120001, price: 5 }); e.reconcile([bar()]); expect(e.state().viewport.time).toEqual({ from: 0, to: 120000 });
  });
  it('isolates engines and immutable chart state', () => { const a = new ChartEngine('A'), b = new ChartEngine('B'); a.push({ time: 1, price: 1 }); expect(b.state().size).toBe(0); expect(Object.isFrozen(a.state().viewport.time)).toBe(true); expect(b.state().symbol).toBe('B'); });
  it('evicts bounded data with an explicit signal', () => { const e = new ChartEngine('A', '1min', { capacity: 2 }); const changes: boolean[] = []; e.subscribe(c => changes.push(c.anchorEvicted)); e.loadHistory([bar(), bar(60000)]); e.setViewport({ from: 0, to: 60000 }); e.push({ time: 120000, price: 1 }); expect(e.state().size).toBe(2); expect(changes.at(-1)).toBe(true); expect(e.state().viewport.followLive).toBe(false); });
  it('rejects reentrant mutation while keeping committed state', () => { const e = new ChartEngine('A'); let rejected = false; e.subscribe(() => { try { e.pan(1); } catch { rejected = true; } }); e.push({ time: 1, price: 1 }); expect(rejected).toBe(true); expect(e.state().size).toBe(1); });
  it('resets symbol and timeframe without leaking series', () => { const e = new ChartEngine('A'); e.push({ time: 1, price: 1 }); e.reset('B', '5min'); expect(e.state()).toMatchObject({ symbol: 'B', timeframe: '5min', size: 0 }); });
  it('cleans up data listeners and rejects operations after repeated destroy', () => { const e = new ChartEngine('A'); let calls = 0; const off = e.subscribe(() => { calls++; }); e.push({ time: 1, price: 1 }); e.destroy(); e.destroy(); off(); expect(e.visible()).toEqual([]); expect(e.state().size).toBe(0); expect(() => e.push({ time: 2, price: 2 })).toThrow(); expect(calls).toBe(1); });
  it('rejects invalid historical loads before mutation', () => { const e = new ChartEngine('A'); e.loadHistory([bar()]); expect(() => e.reconcile([bar(60000), bar(1)])).toThrow(); expect(e.state().size).toBe(1); });
  it('validates malformed ticks even when their bucket is authoritative', () => { const e = new ChartEngine('A'); e.loadHistory([bar()]); expect(() => e.push({ time: 1, price: NaN })).toThrow(); expect(e.visible()[0]?.open).toBe(100); });
  it('bounds retained series under sustained tick input', () => { const e = new ChartEngine('A', '1min', { capacity: 8, correctionBuckets: 2, ticksPerBucket: 2 }); for (let i = 0; i < 1000; i++) e.push({ time: i * 60000, price: i }); expect(e.state().size).toBe(8); expect(e.visible()).toHaveLength(8); expect(e.visible()[0]?.time).toBe(992 * 60000); });
  it('compacts SeriesStore accurately across >512 evictions and out-of-order inserts', () => {
    const store = new SeriesStore(300);
    for (let i = 0; i < 1000; i++) store.upsert(bar(i * 60000, i));
    expect(store.size).toBe(300);
    expect(store.first?.time).toBe(700 * 60000);
    expect(store.last?.time).toBe(999 * 60000);
    expect(store.at(750 * 60000)?.open).toBe(750);
    expect(store.at(699 * 60000)).toBeUndefined();
    expect(store.visible({ from: 700 * 60000, to: 703 * 60000 }).map(c => c.time)).toEqual([700 * 60000, 701 * 60000, 702 * 60000]);
  });
  it('prunes retained tick IDs when buckets age out or are forgotten', () => {
    const a = new CandleAggregator('1min', 2, 10);
    expect(a.apply({ time: 1000, price: 10, id: 'recycled' }).status).toBe('updated');
    expect(a.apply({ time: 180000, price: 20 }).status).toBe('updated');
    expect(a.apply({ time: 181000, price: 21, id: 'recycled' }).status).toBe('updated');
    a.forget(180000);
    expect(a.apply({ time: 240000, price: 22, id: 'recycled' }).status).toBe('updated');
  });
});
