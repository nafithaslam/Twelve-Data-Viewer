import { describe, expect, it } from 'vitest';
import { ChartEngine, type Candle } from '../src/index';
import { dragRange, pinchRange, zoomRange } from '../src/interaction/navigation';

describe('navigation math', () => {
  it('maps a rightward drag to an earlier historical window', () => { expect(dragRange({ from: 1000, to: 2000 }, 100, 500)).toEqual({ from: 800, to: 1800 }); });
  it('keeps the cursor anchor invariant at zoom limits', () => {
    const initial = { from: 1000, to: 2000 };
    for (const factor of [0.00001, 0.5, 2, 100000]) {
      const result = zoomRange(initial, 0.25, factor, 100, 10000);
      expect(result.from + (result.to - result.from) * 0.25).toBeCloseTo(1250);
      expect(result.to - result.from).toBeGreaterThanOrEqual(100); expect(result.to - result.from).toBeLessThanOrEqual(10000);
    }
  });
  it('preserves pinch midpoint time while fingers spread and translate', () => {
    const next = pinchRange({ from: 0, to: 1000 }, 250, 300, 100, 200, 500, 10, 10000);
    expect(next.to - next.from).toBe(500); expect(next.from + 300 / 500 * 500).toBe(500);
  });
  it('rejects invalid drag and pinch input', () => { expect(() => dragRange({ from: 0, to: 1 }, 1, 0)).toThrow(); expect(() => pinchRange({ from: 0, to: 1 }, 1, 1, 0, 10, 500, 1, 100)).toThrow(); });
});

describe('timeframe transitions', () => {
  const bar: Candle = { time: 0, open: 10, high: 11, low: 9, close: 10, provisional: false, source: 'history' };
  it('preserves historical temporal context and logical size', () => {
    const e = new ChartEngine('A'); e.loadHistory([bar]); e.resize(800, 300); e.setViewport({ from: 60000, to: 600000 });
    e.setTimeframe('5min', [{ ...bar, time: 300000 }]);
    expect(e.state()).toMatchObject({ symbol: 'A', timeframe: '5min', viewport: { time: { from: 60000, to: 600000 }, width: 800, height: 300, followLive: false } });
  });
  it('retains follow mode and realigns latest end for the new interval', () => { const e = new ChartEngine('A'); e.setTimeframe('5min', [bar]); expect(e.state().viewport.followLive).toBe(true); expect(e.state().viewport.time.to).toBe(300000); });
  it('rejects invalid target history without replacing the prior series', () => { const e = new ChartEngine('A'); e.loadHistory([bar]); expect(() => e.setTimeframe('5min', [{ ...bar, time: 60000 }])).toThrow(); expect(e.state().timeframe).toBe('1min'); expect(e.state().size).toBe(1); });
});
