import { describe, expect, it } from 'vitest';
import { normalizeHistory, normalizePrice, utcTimestamp, validateBatch } from '../src/data/normalization';
import { CandleAggregator, ChartEngine, type Candle } from '../src/index';
import type { HistoryRequest } from '../src/data/contracts';

const request: HistoryRequest = { symbol: 'BTC/USD', timeframe: '1min', outputsize: 300 };
const row = (datetime = '2026-12-13 10:00:00') => ({ datetime, open: '100', high: '105', low: '99', close: '103', volume: '4' });
const now = Date.UTC(2026, 11, 13, 10, 2, 30);

describe('Twelve Data normalization', () => {
  it('sorts descending UTC history and separates the forming bar', () => {
    const batch = normalizeHistory({ status: 'ok', meta: { symbol: 'BTC/USD', interval: '1min' }, values: [row('2026-12-13 10:02:00'), row(), row('2026-12-13 10:01:00')] }, request, now);
    expect(batch.closed.map(c => c.time)).toEqual([now - 150000, now - 90000]); expect(batch.forming?.provisional).toBe(true); expect(batch.forming?.time).toBe(now - 30000);
    expect(validateBatch(JSON.parse(JSON.stringify(batch)), request)).toEqual(batch);
  });
  it('deduplicates exact repeated bars but rejects conflicts', () => { expect(normalizeHistory({ status: 'ok', values: [row(), row()] }, request, now).closed).toHaveLength(1); expect(() => normalizeHistory({ status: 'ok', values: [row(), { ...row(), close: '104' }] }, request, now)).toThrow(); });
  it.each([{ open: null }, { high: '90' }, { low: '110' }, { volume: '-1' }, { close: '' }, { datetime: '2026-02-30 10:00:00' }, { datetime: '2026-12-13 10:00:01' }])('rejects malformed records %j', patch => { expect(() => normalizeHistory({ status: 'ok', values: [{ ...row(), ...patch }] }, request, now)).toThrow(); });
  it('rejects error payloads, wrong metadata and future bars', () => { expect(() => normalizeHistory({ status: 'error', code: 401 }, request, now)).toThrow(); expect(() => normalizeHistory({ status: 'ok', meta: { symbol: 'ETH/USD' }, values: [] }, request, now)).toThrow(); expect(() => normalizeHistory({ status: 'ok', values: [row('2026-12-13 11:00:00')] }, request, now)).toThrow(); });
  it('does not claim a bar closed during an in-flight REST request', () => {
    const beforeBoundary = Date.UTC(2026, 11, 13, 10, 1, 59);
    const batch = normalizeHistory({ status: 'ok', values: [row('2026-12-13 10:01:00'), row()] }, request, now, beforeBoundary);
    expect(batch.closed).toHaveLength(1); expect(batch.windowLimited).toBe(true);
  });
  it('reports bounded recovery windows without synthesizing missing bars', () => { const batch = normalizeHistory({ status: 'ok', values: [] }, { ...request, from: 0 }, now); expect(batch.windowLimited).toBe(true); expect(batch.closed).toEqual([]); });
  it('normalizes seconds exactly and ignores cumulative day volume', () => { const result = normalizePrice({ event: 'price', symbol: 'BTC/USD', timestamp: 1700000000, price: '100', day_volume: 123 }); expect(result.tick).toEqual({ time: 1700000000000, price: 100 }); });
  it('preserves unavailable provider volume as unknown and rejects hexadecimal prices', () => { expect(normalizeHistory({ status: 'ok', values: [{ ...row(), volume: null }] }, request, now).closed[0]?.volume).toBeUndefined(); expect(() => normalizePrice({ event: 'price', symbol: 'BTC/USD', timestamp: 1700000000, price: '0xff' })).toThrow(); });
  it.each([null, '', 1700000000000, 1.5])('rejects invalid or millisecond provider timestamps %j', timestamp => { expect(() => normalizePrice({ event: 'price', symbol: 'BTC/USD', timestamp, price: 100 })).toThrow(); });
  it('strictly parses UTC dates independent of local timezone', () => { expect(utcTimestamp('1970-01-01 00:00:00')).toBe(0); expect(() => utcTimestamp('2026-12-13T10:00:00Z')).toThrow(); });
  it('rejects forged gateway history before reaching the core', () => { const batch = normalizeHistory({ status: 'ok', values: [row()] }, request, now); expect(() => validateBatch({ ...batch, symbol: 'X' }, request)).toThrow(); expect(() => validateBatch({ ...batch, closed: [{ ...batch.closed[0], provisional: true }] }, request)).toThrow(); });
});

describe('forming REST and live overlap', () => {
  const seed: Candle = { time: 0, open: 10, high: 15, low: 8, close: 12, provisional: true, source: 'history' };
  it('preserves REST open and extrema and newer live closes', () => { const a = new CandleAggregator('1min'); a.apply({ time: 20000, price: 18 }); expect(a.seed(seed, 10000)).toMatchObject({ open: 10, high: 18, low: 8, close: 18, provisional: true, incomplete: true }); });
  it('keeps the snapshot close for older overlapping ticks', () => { const a = new CandleAggregator('1min'); a.seed(seed, 10000); expect(a.apply({ time: 5000, price: 14 }).candle).toMatchObject({ open: 10, high: 15, close: 12 }); expect(a.apply({ time: 11000, price: 13 }).candle?.close).toBe(13); });
  it('closed authoritative history replaces forming evidence and stays protected', () => { const e = new ChartEngine('BTC/USD'); e.seedProvisional(seed, 10000); e.reconcile([{ ...seed, source: 'history', provisional: false, close: 14 }]); e.seedProvisional(seed, 10000); expect(e.push({ time: 20000, price: 999 }).status).toBe('reconcile'); expect(e.visible()[0]).toMatchObject({ close: 14, provisional: false }); });
  it('bounds seed retention with tick retention', () => { const a = new CandleAggregator('1min', 2); for (let i = 0; i < 100; i++) a.seed({ ...seed, time: i * 60000 }, i * 60000 + 10000); expect(a.seed(seed, 10000)).toBeNull(); expect(a.retainedTicks).toBe(0); a.clear(); expect(a.seed(seed, 10000)?.open).toBe(10); });
});
