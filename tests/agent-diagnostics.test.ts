import { describe, expect, it } from 'vitest';
import { buildAgentSnapshot, ChartEngine, IntegrityLens, RangeIntelligence, type Candle } from '../src/index';

const d = 60000;
const bar = (slot: number, close: number): Candle => ({
  time: slot * d,
  open: close,
  high: close + 2,
  low: close - 2,
  close,
  provisional: false,
  source: 'history',
});

describe('AI Agent-Ready API', () => {
  it('builds a bounded, frozen, JSON-safe snapshot without raw series arrays', () => {
    const engine = new ChartEngine('BTC/USD', '1min', { capacity: 100 });
    const lens = new IntegrityLens(100);
    lens.setSchedule({ kind: 'continuous' });
    const bars = [bar(0, 100), bar(2, 110)];
    engine.loadHistory(bars);
    engine.setViewport({ from: 0, to: 3 * d });
    lens.record(bars, { observedAt: 4 * d, provider: 'fixture', transport: 'manual' }, engine.seriesBounds());
    const integrity = lens.snapshot(engine.visible(), engine.state().viewport.time, engine.seriesBounds(), '1min', 4 * d);
    const rangeModel = new RangeIntelligence();
    rangeModel.select({ from: 0, to: 3 * d });
    const range = rangeModel.update(engine.candlesInRange({ from: 0, to: 3 * d }), {
      symbol: 'BTC/USD',
      timeframe: '1min',
      asOf: 4 * d,
      integrity,
    });

    const snapshot = buildAgentSnapshot({
      symbol: 'BTC/USD',
      timeframe: '1min',
      size: engine.state().size,
      retainedBounds: engine.seriesBounds(),
      viewport: engine.state().viewport,
      visibleBars: engine.visible(),
      integrity,
      range,
      asOf: 4 * d,
    });

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.series)).toBe(true);
    expect(Object.isFrozen(snapshot.integrity)).toBe(true);
    expect(Object.isFrozen(snapshot.actions)).toBe(true);
    expect(snapshot.series).toMatchObject({ size: 2, visibleCount: 2, latestVisible: { time: 2 * d, close: 110 } });
    expect(snapshot.integrity).toMatchObject({ suspectedSlots: 1, openAnnotations: 1 });
    expect(snapshot.actions).toContain('recover-integrity-gap');
    expect(snapshot.actions).toContain('resolve-range-uncertainty');
    expect('bars' in snapshot.series).toBe(false);
    expect(JSON.parse(JSON.stringify(snapshot)).schemaVersion).toBe(1);

    rangeModel.destroy();
    lens.destroy();
    engine.destroy();
  });

  it('bounds recentProvenance to at most 5 entries', () => {
    const engine = new ChartEngine('TEST', '1min');
    const lens = new IntegrityLens();
    lens.setSchedule({ kind: 'continuous' });
    const bars = Array.from({ length: 12 }, (_, i) => bar(i, 100 + i));
    engine.loadHistory(bars);
    engine.setViewport({ from: 0, to: 12 * d });
    lens.record(bars, { observedAt: 13 * d, provider: 'fixture', transport: 'manual' }, engine.seriesBounds());
    const integrity = lens.snapshot(engine.visible(), engine.state().viewport.time, engine.seriesBounds(), '1min', 13 * d);
    const snapshot = buildAgentSnapshot({
      symbol: 'TEST',
      timeframe: '1min',
      size: engine.state().size,
      retainedBounds: engine.seriesBounds(),
      viewport: engine.state().viewport,
      visibleBars: engine.visible(),
      integrity,
      range: null,
      asOf: 13 * d,
    });
    expect(snapshot.recentProvenance).toHaveLength(5);
    expect(snapshot.recentProvenance[0]?.time).toBe(7 * d);
    expect(snapshot.actions).toContain('select-range');
    lens.destroy();
    engine.destroy();
  });
});
