import { describe, expect, it, vi } from 'vitest';
import { ChartEngine, PriceScale, IntegrityLens, type Candle } from '../src/index';
import { chartLayout, alignStroke, nearestCandle, priceTicks, timeTicks, utcLabel } from '../src/rendering/chart-layout';
import { paintBase, paintOverlay, paintIntegrity, resolveTheme, LIGHT_THEME, DARK_THEME, type RenderSnapshot } from '../src/rendering/canvas-painter';
import { FrameScheduler, type FrameClock } from '../src/rendering/frame-scheduler';

function manualClock() {
  const pending = new Map<number, () => void>(); let serial = 0;
  const clock: FrameClock = { request: callback => { pending.set(++serial, callback); return serial; }, cancel: id => { pending.delete(id); } };
  return { clock, pending, flush: () => { const jobs = [...pending.values()]; pending.clear(); jobs.forEach(job => job()); } };
}
function context() {
  const calls: { name: string; args: unknown[] }[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, { get: (object, name: string) => {
    if (name === 'measureText') return (text: string) => ({ width: text.length * 7 });
    if (name in object) return object[name];
    return (...args: unknown[]) => { calls.push({ name, args }); };
  }, set: (object, name: string, value: unknown) => { object[name] = value; return true; } }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}
const candles: readonly Candle[] = [
  { time: 0, open: 10, high: 14, low: 8, close: 12, provisional: false, source: 'history' },
  { time: 60000, open: 12, high: 13, low: 9, close: 10, provisional: true, source: 'live' },
];
const snapshot: RenderSnapshot = { bars: candles, time: { from: 0, to: 120000 }, price: { from: 7, to: 15 }, duration: 60000, symbol: 'TEST', timeframe: '1min' };

describe('frame scheduler', () => {
  it('coalesces repeated dirty events into one frame and stays idle afterward', () => {
    const m = manualClock(), draw = vi.fn(); const scheduler = new FrameScheduler(m.clock, draw);
    scheduler.invalidate('base'); scheduler.invalidate('base'); scheduler.invalidate('overlay');
    expect(m.pending.size).toBe(1); m.flush(); expect(draw).toHaveBeenCalledTimes(1); expect([...draw.mock.calls[0]![0]]).toEqual(['base', 'overlay']); expect(m.pending.size).toBe(0);
  });
  it('permits invalidation during draw for the next frame', () => { const m = manualClock(); let frames = 0; const scheduler = new FrameScheduler(m.clock, () => { if (++frames === 1) scheduler.invalidate('overlay'); }); scheduler.invalidate('base'); m.flush(); expect(m.pending.size).toBe(1); m.flush(); expect(frames).toBe(2); });
  it('cancels pending work and ignores invalidation after destroy', () => { const m = manualClock(), draw = vi.fn(); const scheduler = new FrameScheduler(m.clock, draw); scheduler.invalidate('base'); scheduler.destroy(); scheduler.destroy(); scheduler.invalidate('overlay'); m.flush(); expect(draw).not.toHaveBeenCalled(); expect(m.pending.size).toBe(0); });
});

describe('render geometry', () => {
  it('keeps plot dimensions nonnegative for small layouts', () => { expect(chartLayout(40, 20)).toMatchObject({ plotWidth: 0, plotHeight: 0 }); expect(() => chartLayout(NaN, 10)).toThrow(); });
  it.each([1, 1.25, 2, 3])('aligns a one-device-pixel line at DPR %s', ratio => { const value = alignStroke(16.3, ratio) * ratio; expect(value - Math.floor(value)).toBeCloseTo(0.5); });
  it('makes bounded sorted price ticks', () => { const ticks = priceTicks({ from: 98, to: 112 }, 5); expect(ticks.length).toBeLessThan(10); expect(ticks.every(value => value >= 98 && value <= 112)).toBe(true); expect(ticks).toEqual([...ticks].sort((a, b) => a - b)); });
  it('formats UTC with a date and handles unrepresentable dates', () => { expect(utcLabel(0, true)).toBe('1970-01-01 00:00:00 UTC'); expect(utcLabel(Number.MAX_VALUE)).toBe('Time unavailable'); });
  it('aligns time ticks to useful UTC intervals and includes seconds for short spans', () => { expect(timeTicks({ from: 1, to: 600000 }, 2).map(tick => tick.time)).toEqual([300000, 600000]); expect(timeTicks({ from: 0, to: 10000 }, 2)[0]?.label).toBe('00:00:00'); });
  it('does not crash on safe timestamps outside the native date range', () => { expect(timeTicks({ from: 9000000000000000, to: 9000000000600000 }, 2).every(tick => tick.label === 'Time unavailable')).toBe(true); });
  it('does not attach an inspection candle to an absent interval', () => { expect(nearestCandle(candles, 90000, 60000)?.time).toBe(60000); expect(nearestCandle(candles, 180000, 60000)).toBeUndefined(); });
});

describe('Canvas painting', () => {
  it('draws historical bodies and outlined provisional bodies with wicks', () => {
    const { ctx, calls } = context(); expect(paintBase(ctx, chartLayout(800, 400), snapshot, 2)).toBe(2);
    expect(calls.some(c => c.name === 'strokeRect')).toBe(true); expect(calls.some(c => c.name === 'setLineDash' && JSON.stringify(c.args) === '[[2,2]]')).toBe(true);
    const body = calls.filter(c => c.name === 'fillRect' && c.args[2] === 18 && c.args[3] !== 22);
    expect(body).toHaveLength(1);
  });
  it('draws the expected candle body geometry', () => {
    const { ctx, calls } = context(), layout = chartLayout(800, 400);
    paintBase(ctx, layout, snapshot, 1);
    const scale = new PriceScale(snapshot.price, layout.plotHeight);
    expect(calls).toContainEqual({ name: 'fillRect', args: [layout.left + layout.plotWidth / 4 - 9, layout.top + scale.toY(12)!, 18, Math.abs(scale.toY(12)! - scale.toY(10)!)] });
  });
  it('clips series to the plot and balances Canvas state', () => { const { ctx, calls } = context(); paintBase(ctx, chartLayout(800, 400), snapshot, 1); expect(calls.filter(c => c.name === 'clip')).toHaveLength(1); expect(calls.filter(c => c.name === 'save').length).toBe(calls.filter(c => c.name === 'restore').length); });
  it('renders an honest empty state and no candle bodies', () => { const { ctx, calls } = context(); expect(paintBase(ctx, chartLayout(800, 400), { ...snapshot, bars: [], price: null }, 1)).toBe(0); expect(calls.some(c => c.name === 'fillText' && c.args[0] === 'No candles in this view')).toBe(true); });
  it('handles tiny layouts without painting candles', () => { const { ctx } = context(); expect(paintBase(ctx, chartLayout(50, 20), snapshot, 1)).toBe(0); });
  it('draws a minimum-height doji', () => { const { ctx, calls } = context(); paintBase(ctx, chartLayout(800, 400), { ...snapshot, bars: [{ ...candles[0]!, close: 10 }] }, 2); expect(calls.some(c => c.name === 'fillRect' && c.args[2] === 18 && c.args[3] === 0.5)).toBe(true); });
  it('paints a crosshair with OHLC, UTC and a price label', () => { const { ctx, calls } = context(); paintOverlay(ctx, chartLayout(800, 400), snapshot, { x: 200, y: 150 }, 2); const texts = calls.filter(c => c.name === 'fillText').map(c => String(c.args[0])); expect(texts.some(text => text.startsWith('O 10.00'))).toBe(true); expect(texts.some(text => text.includes('UTC'))).toBe(true); });
  it('clears the overlay on pointer leave without redrawing the base', () => { const { ctx, calls } = context(); paintOverlay(ctx, chartLayout(800, 400), snapshot, null, 1); expect(calls.map(c => c.name)).toEqual(['clearRect']); });
  it('reports a missing candle under the crosshair', () => { const { ctx, calls } = context(); paintOverlay(ctx, chartLayout(800, 400), { ...snapshot, bars: [candles[0]!] }, { x: 600, y: 150 }, 1); expect(calls.some(c => c.name === 'fillText' && c.args[0] === 'No candle in this interval')).toBe(true); });
  it('performs painting work only for the visible engine slice', () => {
    const engine = new ChartEngine('TEST'); engine.loadHistory(Array.from({ length: 1000 }, (_, i) => ({ ...candles[0]!, time: i * 60000 })));
    engine.setViewport({ from: 600000, to: 780000 }); const state = engine.state(), { ctx } = context();
    expect(paintBase(ctx, chartLayout(800, 400), { ...snapshot, bars: engine.visible(), time: state.viewport.time, price: state.viewport.price }, 1)).toBe(3);
    engine.destroy();
  });
  it('clips gap bands and draws the actual missing interval bounds', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' });
    const bars = [candles[0]!, { ...candles[0]!, time: 120000 }], l = chartLayout(800, 400), { ctx, calls } = context();
    const time = { from: 0, to: 180000 }, integrity = lens.snapshot(bars, time, time, '1min', 240000);
    paintIntegrity(ctx, l, { ...snapshot, bars, time, integrity }, 2);
    expect(calls).toContainEqual({ name: 'fillRect', args: [l.left + l.plotWidth / 3, l.top, l.plotWidth / 3, l.plotHeight] }); expect(calls.some(call => call.name === 'clip')).toBe(true);
  });
  it('explains a suspected interval even when no price scale is available', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); lens.recordCheck({ from: 0, to: 120000 }, 180000, 'empty');
    const integrity = lens.snapshot([], snapshot.time, null, '1min', 180000), { ctx, calls } = context();
    paintOverlay(ctx, chartLayout(800, 400), { ...snapshot, bars: [], price: null, integrity }, { x: 200, y: 150 }, 1);
    expect(calls.some(call => call.name === 'fillText' && String(call.args[0]).startsWith('Suspected gap'))).toBe(true);
  });
  it('coalesces ultra-dense zoomed-out candles per device pixel without losing bar counts', () => {
    const dense = Array.from({ length: 2000 }, (_, i) => ({ time: i * 60000, open: 100 + (i % 5), high: 106, low: 98, close: 101 + (i % 4), provisional: false, source: 'history' as const }));
    const { ctx, calls } = context();
    const drawn = paintBase(ctx, chartLayout(800, 400), { ...snapshot, bars: dense, time: { from: 0, to: 2000 * 60000 }, price: { from: 95, to: 110 } }, 1);
    expect(drawn).toBe(2000);
    const rects = calls.filter(c => c.name === 'fillRect').length;
    expect(rects).toBeLessThan(800);
  });
  it('resolves Twelve Data light and dark chart themes and rejects unsupported modes', () => {
    expect(resolveTheme('light')).toBe(LIGHT_THEME);
    expect(resolveTheme('dark')).toBe(DARK_THEME);
    expect(LIGHT_THEME.background).toBe('#ffffff');
    expect(LIGHT_THEME.up).toBe('#16a34a');
    expect(() => resolveTheme('neon' as 'light')).toThrow(RangeError);
  });
});
