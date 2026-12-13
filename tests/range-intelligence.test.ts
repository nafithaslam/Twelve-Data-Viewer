import { describe, expect, it } from 'vitest';
import { analyzeRange, RangeIntelligence, IntegrityLens, snapRangeSelection, type Candle, type Range, type MarketSchedule } from '../src/index';

const d = 60000, selection = { from: 0, to: 3 * d };
const bar = (slot: number, close: number, extra: Partial<Candle> = {}): Candle => ({ time: slot * d, open: close, high: close + 10, low: close - 10, close, source: 'history', provisional: false, ...extra });
const path = [bar(0, 100), bar(1, 80), bar(2, 110)];
function context(bars: readonly Candle[], bounds: Range = selection, schedule: MarketSchedule = { kind: 'continuous' }, asOf = 4 * d, retained: Range | null = bounds) {
  const lens = new IntegrityLens(); lens.setSchedule(schedule); lens.record(bars, { observedAt: asOf, provider: 'fixture', transport: 'manual' }, retained);
  return { symbol: 'TEST', timeframe: '1min' as const, asOf, integrity: lens.snapshot(bars, bounds, retained, '1min', asOf) };
}
describe('range financial calculations', () => {
  it('calculates return, close drawdown, sample log volatility and price statistics', () => {
    const result = analyzeRange(path, selection, context(path));
    expect(result.metrics.return.value).toBeCloseTo(0.1); expect(result.metrics.maximumDrawdown.value).toBeCloseTo(0.2);
    expect(result.metrics.volatility.value).toBeCloseTo(Math.abs(Math.log(1.375) - Math.log(0.8)) / Math.SQRT2, 12);
    expect(result.metrics).toMatchObject({ minLow: { value: 70 }, maxHigh: { value: 120 }, meanClose: { value: 290 / 3 }, firstClose: { value: 100 }, lastClose: { value: 110 } });
    expect(result.units.annualized).toBe(false); expect(result.sources).toEqual([{ provider: 'fixture', transport: 'manual', count: 3 }]);
  });
  it('keeps endpoint return available across a gap but suppresses path risk', () => {
    const bars = [path[0]!, path[2]!], result = analyzeRange(bars, selection, context(bars));
    expect(result.metrics.return.value).toBeCloseTo(0.1); expect(result.metrics.maximumDrawdown).toEqual({ value: null, reason: 'incomplete-range' }); expect(result.metrics.volatility.value).toBeNull(); expect(result.warnings).toContain('suspected-gaps');
  });
  it('does not create a risk estimate from an unknown schedule', () => { const result = analyzeRange(path, selection, context(path, selection, { kind: 'unknown' })); expect(result.metrics.return.value).toBeCloseTo(0.1); expect(result.metrics.volatility.reason).toBe('schedule-unknown'); expect(result.metrics.maximumDrawdown.reason).toBe('schedule-unknown'); });
  it('permits consecutive eligible closes across known session closures', () => {
    const bars = [bar(0, 100), bar(3, 80), bar(4, 110)], bounds = { from: 0, to: 5 * d };
    const schedule: MarketSchedule = { kind: 'sessions', coverage: bounds, sessions: [{ from: 0, to: d }, { from: 3 * d, to: 5 * d }] };
    const result = analyzeRange(bars, bounds, context(bars, bounds, schedule, 6 * d)); expect(result.metrics.maximumDrawdown.value).toBeCloseTo(0.2); expect(result.metrics.volatility.value).not.toBeNull();
  });
  it('returns zero volatility and drawdown for a flat path', () => { const bars = [bar(0, 100), bar(1, 100), bar(2, 100)], result = analyzeRange(bars, selection, context(bars)); expect(result.metrics.return.value).toBe(0); expect(result.metrics.volatility.value).toBe(0); expect(result.metrics.maximumDrawdown.value).toBe(0); });
  it('uses running close peaks, not intrabar lows, for drawdown', () => { const bars = [bar(0, 100, { low: 1 }), bar(1, 120), bar(2, 90)]; expect(analyzeRange(bars, selection, context(bars)).metrics.maximumDrawdown.value).toBeCloseTo(0.25); });
  it('reports empty and single-observation results with explicit reasons', () => {
    const empty = analyzeRange([], selection, context([])); expect(empty.metrics.return).toEqual({ value: null, reason: 'no-observations' }); expect(empty.sampledWindow).toBeNull();
    const single = analyzeRange([path[0]!], { from: 0, to: d }, context([path[0]!], { from: 0, to: d })); expect(single.metrics.return.reason).toBe('insufficient-observations'); expect(single.metrics.maximumDrawdown.reason).toBe('insufficient-observations'); expect(single.metrics.meanClose.value).toBe(100);
  });
  it('excludes the forming slot and discloses the effective sample window', () => {
    const result = analyzeRange(path, selection, context(path, selection, { kind: 'continuous' }, 2 * d + 30000));
    expect(result.sampling).toMatchObject({ total: 3, used: 2, excludedForming: 1 }); expect(result.sampledWindow).toEqual({ from: 0, to: 2 * d }); expect(result.metrics.return.value).toBeCloseTo(-0.2); expect(result.warnings).toContain('observations-excluded');
  });
  it('excludes incomplete interiors and withholds path-dependent metrics', () => {
    const bars = [bar(0, 100), bar(1, 50, { incomplete: true }), bar(2, 105), bar(3, 110)], bounds = { from: 0, to: 4 * d };
    const result = analyzeRange(bars, bounds, context(bars, bounds, { kind: 'continuous' }, 5 * d)); expect(result.sampling.excludedIncomplete).toBe(1); expect(result.metrics.return.value).toBeCloseTo(0.1); expect(result.metrics.volatility.reason).toBe('incomplete-range'); expect(result.metrics.minLow.value).toBe(90);
  });
  it('does not silently move an excluded endpoint to a different candle', () => { const bars = [bar(0, 100), bar(1, 105), bar(2, 110, { provisional: true, source: 'live' })], result = analyzeRange(bars, selection, context(bars)); expect(result.metrics.return.reason).toBe('endpoints-excluded'); expect(result.sampling.excludedProvisional).toBe(1); });
  it('withholds metrics that rely on an evicted endpoint', () => { const bars = [path[1]!, path[2]!], result = analyzeRange(bars, selection, context(bars, selection, { kind: 'continuous' }, 4 * d, { from: d, to: 3 * d })); expect(result.metrics.return.reason).toBe('incomplete-range'); expect(result.warnings).toContain('history-unloaded'); });
  it('rejects nonpositive log-return inputs without coercing values', () => { const bars = [bar(0, 100), bar(1, 0), bar(2, 110)], result = analyzeRange(bars, selection, context(bars)); expect(result.metrics.return.value).toBeCloseTo(0.1); expect(result.metrics.volatility.reason).toBe('non-positive-close'); expect(result.metrics.maximumDrawdown.reason).toBe('non-positive-close'); });
  it('keeps the mean finite for extreme finite prices and signals return overflow', () => {
    const flat = [0, 1, 2].map(i => bar(i, Number.MAX_VALUE, { high: Number.MAX_VALUE, low: Number.MAX_VALUE })); expect(analyzeRange(flat, selection, context(flat)).metrics.meanClose.value).toBe(Number.MAX_VALUE);
    const bars = [bar(0, 1e-300), bar(1, 1), bar(2, 1e300)], result = analyzeRange(bars, selection, context(bars)); expect(result.metrics.return.reason).toBe('numerical-overflow'); expect(Number.isFinite(result.metrics.volatility.value)).toBe(true);
  });
  it('avoids overflowing subtraction when averaging opposite extreme closes', () => {
    const value = Number.MAX_VALUE, bounds = { from: 0, to: 2 * d };
    const bars = [bar(0, value, { high: value, low: value }), bar(1, -value, { high: -value, low: -value })];
    expect(analyzeRange(bars, bounds, context(bars, bounds)).metrics.meanClose.value).toBe(0);
  });
  it('validates duplicate, misaligned and invalid candle data', () => { expect(() => analyzeRange([path[0]!, path[0]!], selection, context([]))).toThrow(); expect(() => analyzeRange(path, { from: 1, to: 3 * d }, context(path))).toThrow(); expect(() => analyzeRange([{ ...path[0]!, close: Infinity }], selection, context([]))).toThrow(); });
});

describe('selection, revisions and export', () => {
  it('snaps outward to actual available candle boundaries', () => { expect(snapRangeSelection(path, { from: d / 2, to: 2 * d + 1000 }, '1min')).toEqual(selection); expect(snapRangeSelection(path, { from: d, to: 2 * d }, '1min')).toEqual({ from: d, to: 2 * d }); expect(snapRangeSelection([], selection, '1min')).toBeNull(); });
  it('preserves the original export and one prior summary when recovery changes risk', () => {
    const model = new RangeIntelligence(), gapped = [path[0]!, path[2]!]; model.select(selection);
    const before = model.update(gapped, context(gapped))!, exported = model.exportJSON();
    const after = model.update(path, context(path, selection, { kind: 'continuous' }, 5 * d))!;
    expect(after.revision).toBe(2); expect(after.comparison?.previous.metrics.maximumDrawdown.value).toBeNull(); expect(after.metrics.maximumDrawdown.value).toBeCloseTo(0.2); expect(after.comparison?.changedMetrics).toContain('maximumDrawdown'); expect(after.comparison?.changedMetrics).not.toContain('return'); expect(after.comparison?.qualityChanged).toBe(true);
    expect(JSON.parse(exported).metrics.maximumDrawdown.value).toBeNull(); expect(before.revision).toBe(1); expect('comparison' in after.comparison!.previous).toBe(false);
  });
  it('does not create revisions for identical replies, reordering or repeated reads', () => { const model = new RangeIntelligence(); model.select(selection); const first = model.update(path, context(path))!; expect(model.update([...path].reverse(), context(path, selection, { kind: 'continuous' }, 5 * d))).toBe(first); expect(model.current()?.revision).toBe(1); });
  it('ignores unrelated observations outside the selected window', () => { const model = new RangeIntelligence(); model.select(selection); const before = model.update(path, context(path)); const outside = [...path, bar(10, 1000)]; expect(model.update(outside, context(path))).toBe(before); });
  it('does not revise closed-only analysis when only the forming price changes', () => {
    const model = new RangeIntelligence(); model.select(selection); const asOf = 2 * d + 30000;
    const bars = [path[0]!, path[1]!, bar(2, 110, { provisional: true, source: 'live' })]; const first = model.update(bars, context(bars, selection, { kind: 'continuous' }, asOf)); const changed = [bars[0]!, bars[1]!, bar(2, 150, { provisional: true, source: 'live' })]; expect(model.update(changed, context(changed, selection, { kind: 'continuous' }, asOf))).toBe(first);
  });
  it('exports versioned JSON with units, quality, exclusions and source counts', () => { const model = new RangeIntelligence(); model.select(selection); model.update(path, context(path)); const value = JSON.parse(model.exportJSON()); expect(value).toMatchObject({ schemaVersion: 1, symbol: 'TEST', timeframe: '1min', selection, units: { annualized: false }, sampling: { policy: 'closed-complete', used: 3 }, quality: { eligibleSlots: 3 }, comparison: null }); expect(JSON.stringify(value)).not.toContain('NaN'); expect(JSON.stringify(value)).not.toContain('Infinity'); expect(Object.isFrozen(model.current()?.metrics)).toBe(true); });
  it('resets comparison on a new selection and destroys all retained summaries', () => { const a = new RangeIntelligence(), b = new RangeIntelligence(); a.select(selection); a.update(path, context(path)); expect(b.current()).toBeNull(); a.select({ from: d, to: 3 * d }); expect(a.current()).toBeNull(); a.destroy(); expect(a.selection()).toBeNull(); expect(() => a.exportJSON()).toThrow(); });
  it('clears a standalone model instead of comparing different instruments', () => { const model = new RangeIntelligence(); model.select(selection); model.update(path, context(path)); expect(model.update(path, { ...context(path), symbol: 'OTHER' })).toBeNull(); expect(model.selection()).toBeNull(); });
  it('retains only the immediate previous summary after several corrections', () => { const model = new RangeIntelligence(); model.select(selection); model.update(path, context(path)); const revised = [path[0]!, bar(1, 70), path[2]!]; model.update(revised, context(revised)); const revisedAgain = [path[0]!, bar(1, 60), path[2]!]; const third = model.update(revisedAgain, context(revisedAgain))!; expect(third.revision).toBe(3); expect(third.comparison?.previous.revision).toBe(2); expect('comparison' in third.comparison!.previous).toBe(false); });
});
