import { describe, expect, it } from 'vitest';
import {
  computeIndicator,
  defaultIndicatorConfig,
  DrawingManager,
  fibonacciLevels,
  hitTestDrawings,
  transformBars,
} from '../src/analytics';
import type { Candle } from '../src/core/types';
import { chartLayout } from '../src/rendering/chart-layout';

const d = 60000;
const makeBars = (closes: readonly number[], withVolume = false): Candle[] => {
  let prev = closes[0] ?? 100;
  return closes.map((close, idx) => {
    const c: Candle = {
      time: idx * d,
      open: prev,
      high: Math.max(prev, close) + 2,
      low: Math.min(prev, close) - 1,
      close,
      ...(withVolume ? { volume: 100 + idx * 10 } : {}),
      provisional: false,
      source: 'history',
    };
    prev = close;
    return c;
  });
};

describe('Chart Type transformations', () => {
  it('computes Heikin-Ashi deterministically and flags synthetic OHLC without mutating input', () => {
    const raw = makeBars([10, 12, 14]);
    const standard = transformBars(raw, 'candlestick');
    expect(standard.synthetic).toBe(false);
    expect(standard.bars).toBe(raw);

    const ha = transformBars(raw, 'heikin-ashi');
    expect(ha.synthetic).toBe(true);
    expect(ha.bars).toHaveLength(3);
    expect(ha.bars[0]!.open).toBeCloseTo((raw[0]!.open + raw[0]!.close) / 2);
    expect(ha.bars[0]!.close).toBeCloseTo((raw[0]!.open + raw[0]!.high + raw[0]!.low + raw[0]!.close) / 4);
    expect(ha.bars[1]!.open).toBeCloseTo((ha.bars[0]!.open + ha.bars[0]!.close) / 2);
    expect(Object.isFrozen(ha.bars[0])).toBe(true);
  });
});

describe('Technical Indicator engine', () => {
  it('computes SMA, EMA, Bollinger Bands, RSI, MACD with zero look-ahead bias and null warmup', () => {
    const bars = makeBars(Array.from({ length: 40 }, (_, i) => 100 + i * 1.5 + Math.sin(i)));
    const sma = computeIndicator(bars, defaultIndicatorConfig('sma'));
    expect(sma.available).toBe(true);
    expect(sma.points.slice(0, 19).every(p => p.value === null)).toBe(true);
    expect(sma.points[19]!.value).not.toBeNull();

    const ema = computeIndicator(bars, defaultIndicatorConfig('ema'));
    expect(ema.available).toBe(true);
    expect(ema.points.slice(0, 8).every(p => p.value === null)).toBe(true);
    expect(ema.points[8]!.value).not.toBeNull();

    const bb = computeIndicator(bars, defaultIndicatorConfig('bollinger'));
    expect(bb.available).toBe(true);
    expect(bb.points[19]!.secondary!).toBeGreaterThan(bb.points[19]!.value!);
    expect(bb.points[19]!.tertiary!).toBeLessThan(bb.points[19]!.value!);

    const rsi = computeIndicator(bars, defaultIndicatorConfig('rsi'));
    expect(rsi.available).toBe(true);
    expect(rsi.points.slice(0, 14).every(p => p.value === null)).toBe(true);
    expect(rsi.latestValue!).toBeGreaterThanOrEqual(0);
    expect(rsi.latestValue!).toBeLessThanOrEqual(100);

    const macd = computeIndicator(bars, defaultIndicatorConfig('macd'));
    expect(macd.available).toBe(true);
    expect(macd.points[20]!.value).toBeNull();
    expect(macd.points[39]!.value).not.toBeNull();
  });

  it('withholds Volume when actual volume is absent and recalculates indicators cleanly when revised', () => {
    const barsNoVol = makeBars([10, 11, 12, 13, 14]);
    const volUnavailable = computeIndicator(barsNoVol, defaultIndicatorConfig('volume'));
    expect(volUnavailable.available).toBe(false);
    expect(volUnavailable.unavailableReason).toContain('unavailable');

    const barsWithVol = makeBars([10, 11, 12, 13, 14], true);
    const volReady = computeIndicator(barsWithVol, defaultIndicatorConfig('volume'));
    expect(volReady.available).toBe(true);
    expect(volReady.latestValue).toBe(140);

    const smallSma = computeIndicator(barsNoVol, { id: 'sma-3', kind: 'sma', period: 3, color: '#2469F0', visible: true });
    expect(smallSma.latestValue).toBeCloseTo((12 + 13 + 14) / 3);
    const revised = makeBars([10, 11, 12, 13, 20]);
    const recalc = computeIndicator(revised, { id: 'sma-3', kind: 'sma', period: 3, color: '#2469F0', visible: true });
    expect(recalc.latestValue).toBeCloseTo((12 + 13 + 20) / 3);
  });
});

describe('Domain-coordinate DrawingManager & layout split', () => {
  it('stores domain coordinates, supports undo/redo, lock/hide, hit-testing, and fibonacci levels', () => {
    const mgr = new DrawingManager();
    const added = mgr.add({
      tool: 'trendline',
      symbol: 'SAMPLE',
      timeframe: '1min',
      points: [{ time: 0, price: 100 }, { time: 5 * d, price: 110 }],
    });
    expect(mgr.state('SAMPLE').count).toBe(1);
    expect(mgr.state('BTC/USD').count).toBe(0);

    const hit = hitTestDrawings(
      mgr.visibleFor('SAMPLE'),
      50,
      50,
      t => (t === 0 ? 0 : 100),
      p => (p === 100 ? 100 : 0),
    );
    expect(hit?.id).toBe(added.id);

    mgr.setLockedAll(true);
    expect(mgr.remove(added.id)).toBe(false);
    mgr.setLockedAll(false);

    mgr.setHiddenAll(true);
    expect(mgr.visibleFor('SAMPLE')).toHaveLength(0);
    mgr.setHiddenAll(false);
    expect(mgr.visibleFor('SAMPLE')).toHaveLength(1);

    expect(mgr.undo()).toBe(true);
    expect(mgr.state('SAMPLE').count).toBe(0);
    expect(mgr.redo()).toBe(true);
    expect(mgr.state('SAMPLE').count).toBe(1);

    const fib = fibonacciLevels({ time: 0, price: 100 }, { time: 5 * d, price: 200 });
    expect(fib[3]!.ratio).toBe(0.5);
    expect(fib[3]!.price).toBeCloseTo(150);
  });

  it('preserves default mainPlotHeight without oscillator and reserves synchronized lower pane when active', () => {
    const plain = chartLayout(800, 500, false);
    expect(plain.mainPlotHeight).toBe(plain.plotHeight);
    expect(plain.oscTop).toBeNull();
    expect(plain.oscHeight).toBe(0);

    const split = chartLayout(800, 500, true);
    expect(split.oscTop).not.toBeNull();
    expect(split.oscHeight).toBeGreaterThan(60);
    expect(split.mainPlotHeight + split.oscHeight + 14).toBe(split.plotHeight);
  });
});
