import { describe, expect, it } from 'vitest';
import { buildMarketContext, buildAgentSnapshot, ChartEngine, IntegrityLens, RangeIntelligence, type Candle, type MarketSchedule } from '../src/index';

const d = 60000;
const bar = (slot: number, close: number, volume?: number): Candle => ({
  time: slot * d,
  open: close,
  high: close + 2,
  low: close - 2,
  close,
  ...(volume === undefined ? {} : { volume }),
  provisional: false,
  source: 'history',
});

describe('AI Agent-Ready MarketContext API', () => {
  it('builds a strongly typed, immutable MarketContext across metadata, marketState, chartContext, and rangeIntelligence', () => {
    const engine = new ChartEngine('BTC/USD', '1min', { capacity: 100 });
    const lens = new IntegrityLens(100);
    const schedule: MarketSchedule = { kind: 'continuous' };
    lens.setSchedule(schedule);
    lens.setConnection('live', 'none');
    const bars = [bar(0, 100, 5), bar(2, 110, 7)];
    engine.loadHistory(bars);
    engine.setViewport({ from: 0, to: 3 * d });
    lens.record(bars, { observedAt: 3 * d + 5000, provider: 'Twelve Data', transport: 'rest' }, engine.seriesBounds());
    const integrity = lens.snapshot(engine.visible(), engine.state().viewport.time, engine.seriesBounds(), '1min', 3 * d + 5000);
    const rangeModel = new RangeIntelligence();
    rangeModel.select({ from: 0, to: 3 * d });
    const range = rangeModel.update(engine.candlesInRange({ from: 0, to: 3 * d }), {
      symbol: 'BTC/USD',
      timeframe: '1min',
      asOf: 3 * d + 5000,
      integrity,
    });

    const ctx = buildMarketContext({
      symbol: 'BTC/USD',
      timeframe: '1min',
      size: engine.state().size,
      retainedBounds: engine.seriesBounds(),
      viewport: engine.state().viewport,
      visibleBars: engine.visible(),
      integrity,
      range,
      asOf: 3 * d + 5000,
      instrument: { name: 'Bitcoin / US Dollar', assetCategory: 'Cryptocurrency', exchange: 'Twelve Data', currency: 'USD' },
      schedule,
      selectedRange: rangeModel.selection(),
      interactionMode: 'range',
      inspectedTime: 2 * d,
    });

    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(ctx.metadata)).toBe(true);
    expect(Object.isFrozen(ctx.marketState)).toBe(true);
    expect(Object.isFrozen(ctx.marketState.latestCandle)).toBe(true);
    expect(Object.isFrozen(ctx.chartContext)).toBe(true);
    expect(Object.isFrozen(ctx.rangeIntelligence)).toBe(true);
    expect(Object.isFrozen(ctx.integrity)).toBe(true);
    expect(Object.isFrozen(ctx.actions)).toBe(true);

    expect(ctx.metadata).toMatchObject({
      schemaVersion: 1,
      symbol: 'BTC/USD',
      instrumentName: 'Bitcoin / US Dollar',
      assetCategory: 'Cryptocurrency',
      exchange: 'Twelve Data',
      currency: 'USD',
      timeframe: '1min',
      timezone: 'UTC',
      provider: 'Twelve Data',
    });
    expect(ctx.marketState).toMatchObject({
      latestPrice: 110,
      latestCandle: { time: 2 * d, close: 110, volume: 7, provisional: false, incomplete: false, source: 'history' },
      latestUpdateAt: 3 * d + 5000,
      freshness: 'live',
      connectionStatus: 'live',
      marketStatus: 'open',
      dataSource: 'rest',
    });
    expect(ctx.chartContext).toMatchObject({
      visibleRange: { from: 0, to: 3 * d },
      selectedRange: { from: 0, to: 3 * d },
      visibleCandleCount: 2,
      storedCandleCount: 2,
      timeframe: '1min',
      followLive: false,
      interactionMode: 'range',
      inspectedTime: 2 * d,
    });
    expect(ctx.rangeIntelligence).toMatchObject({
      return: { value: expect.closeTo(0.1, 10), reason: null },
      absolutePriceChange: { value: 10, reason: null },
      volatility: { value: null, reason: 'insufficient-observations' },
      maximumDrawdown: { value: null, reason: 'incomplete-range' },
      highestPrice: { value: 112, reason: null },
      lowestPrice: { value: 98, reason: null },
      candleCount: { total: 2, used: 2, excluded: 0 },
      completeness: { eligibleSlots: 3, observedSlots: 2, suspectedSlots: 1 },
    });
    expect(ctx.rangeIntelligence?.definitions.return).toContain('Endpoint return');
    expect(ctx.actions).toContain('recover-integrity-gap');
    expect(ctx.actions).toContain('resolve-range-uncertainty');
    expect('bars' in ctx.series).toBe(false);
    expect(JSON.parse(JSON.stringify(ctx)).schemaVersion).toBe(1);

    rangeModel.destroy();
    lens.destroy();
    engine.destroy();
  });

  it('derives closed and unknown marketStatus honestly and keeps buildAgentSnapshot alias working', () => {
    const engine = new ChartEngine('TEST', '1min');
    const lens = new IntegrityLens();
    const schedule: MarketSchedule = {
      kind: 'sessions',
      coverage: { from: 0, to: 20 * d },
      sessions: [{ from: 0, to: 5 * d }],
    };
    lens.setSchedule(schedule);
    const bars = Array.from({ length: 5 }, (_, i) => bar(i, 100 + i));
    engine.loadHistory(bars);
    engine.setViewport({ from: 0, to: 12 * d });
    lens.record(bars, { observedAt: 6 * d, provider: 'synthetic', transport: 'manual' }, engine.seriesBounds());
    const integrity = lens.snapshot(engine.visible(), engine.state().viewport.time, engine.seriesBounds(), '1min', 10 * d);
    const ctx = buildAgentSnapshot({
      symbol: 'TEST',
      timeframe: '1min',
      size: engine.state().size,
      retainedBounds: engine.seriesBounds(),
      viewport: engine.state().viewport,
      visibleBars: engine.visible(),
      integrity,
      range: null,
      asOf: 10 * d,
      schedule,
    });

    expect(ctx.marketState.marketStatus).toBe('closed');
    expect(ctx.marketState.freshness).toBe('simulated');
    expect(ctx.marketState.dataSource).toBe('synthetic');
    expect(ctx.metadata.instrumentName).toBeNull();
    expect(ctx.rangeIntelligence).toBeNull();
    expect(ctx.recentProvenance).toHaveLength(5);
    expect(ctx.actions).toContain('select-range');

    lens.destroy();
    engine.destroy();
  });
});
