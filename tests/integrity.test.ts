import { describe, expect, it } from 'vitest';
import { IntegrityLens, type Candle, type MarketSchedule } from '../src/index';
import { readFileSync, readdirSync } from 'node:fs';

const d = 60000;
const bar = (slot: number, extra: Partial<Candle> = {}): Candle => ({ time: slot * d, open: 100, high: 110, low: 90, close: 105, provisional: false, source: 'history', ...extra });
const context = { observedAt: 4 * d, provider: 'test-provider', transport: 'rest' as const };
function setup(bars: readonly Candle[] = [bar(0), bar(2)], schedule: MarketSchedule = { kind: 'continuous' }) {
  const lens = new IntegrityLens(); lens.setSchedule(schedule);
  const retained = { from: 0, to: 3 * d }; lens.record(bars, context, retained);
  const view = () => lens.snapshot(bars, retained, retained, '1min', 4 * d);
  return { lens, retained, view };
}

describe('Market Data Integrity Lens', () => {
  it('measures observed slots without inventing a missing candle', () => {
    const { view } = setup(), result = view();
    expect(result).toMatchObject({ eligibleSlots: 3, observedSlots: 2, authoritativeSlots: 2, suspectedSlots: 1 });
    expect(result.observedCoverage).toBeCloseTo(2 / 3); expect(result.authoritativeCoverage).toBeCloseTo(2 / 3);
    expect(result.annotations).toEqual([{ from: d, to: 2 * d, kind: 'suspected-gap', slots: 1, firstDetectedAt: 4 * d, lastCheckedAt: null, recovery: 'unresolved' }]);
  });
  it('uses unexplained intervals and no percentage for an unknown schedule', () => {
    const { view } = setup([bar(0), bar(2)], { kind: 'unknown' }); const result = view();
    expect(result.eligibleSlots).toBeNull(); expect(result.observedCoverage).toBeNull(); expect(result.authoritativeCoverage).toBeNull();
    expect(result.suspectedSlots).toBe(0); expect(result.unexplainedSlots).toBe(1); expect(result.annotations[0]?.kind).toBe('unexplained-interval');
  });
  it('excludes known closures from the denominator and suspected gaps', () => {
    const lens = new IntegrityLens(), bounds = { from: 0, to: 5 * d };
    lens.setSchedule({ kind: 'sessions', coverage: bounds, sessions: [{ from: 0, to: d }, { from: 3 * d, to: 5 * d }] });
    const result = lens.snapshot([bar(0), bar(3), bar(4)], bounds, bounds, '1min', 6 * d);
    expect(result).toMatchObject({ eligibleSlots: 3, observedSlots: 3, observedCoverage: 1, suspectedSlots: 0 });
    expect(result.annotations[0]).toMatchObject({ kind: 'known-closure', from: d, to: 3 * d, slots: 2 });
  });
  it('does not extend a supplied session calendar beyond its coverage', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'sessions', coverage: { from: 0, to: 2 * d }, sessions: [{ from: 0, to: d }] });
    const result = lens.snapshot([bar(0), bar(3)], { from: 0, to: 4 * d }, { from: 0, to: 4 * d }, '1min', 5 * d);
    expect(result.eligibleSlots).toBeNull(); expect(result.observedCoverage).toBeNull(); expect(result.unexplainedSlots).toBe(1); expect(result.warnings).toContain('schedule-unknown');
  });
  it('warns about records outside supplied sessions without a ratio above one', () => {
    const lens = new IntegrityLens(), bounds = { from: 0, to: 3 * d };
    lens.setSchedule({ kind: 'sessions', coverage: bounds, sessions: [{ from: 0, to: d }, { from: 2 * d, to: 3 * d }] });
    const result = lens.snapshot([bar(0), bar(1), bar(2)], bounds, bounds, '1min', 4 * d);
    expect(result.observedCoverage).toBe(1); expect(result.observedSlots).toBe(2); expect(result.warnings).toContain('observations-outside-schedule');
  });
  it('excludes the forming time slot and distinguishes older provisional records', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' });
    const bars = [bar(0), bar(1, { provisional: true, source: 'live' }), bar(2, { provisional: true, source: 'live' })];
    const result = lens.snapshot(bars, { from: 0, to: 3 * d }, { from: 0, to: 3 * d }, '1min', 2 * d + 30000);
    expect(result).toMatchObject({ eligibleSlots: 2, observedSlots: 2, authoritativeSlots: 1, provisionalCandles: 2, suspectedSlots: 0 }); expect(result.authoritativeCoverage).toBe(0.5);
  });
  it('does not equate an incomplete observed candle with authoritative completeness', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' });
    const result = lens.snapshot([bar(0, { incomplete: true })], { from: 0, to: d }, { from: 0, to: d }, '1min', 2 * d);
    expect(result.observedCoverage).toBe(1); expect(result.authoritativeCoverage).toBe(0); expect(result.warnings).toContain('incomplete-candles');
  });
  it('keeps an empty retry unresolved and records when it was checked', () => {
    const { lens, view } = setup(); view(); lens.recordCheck({ from: d, to: 2 * d }, 5 * d, 'empty');
    const result = view(); expect(result.suspectedSlots).toBe(1); expect(result.observedCoverage).toBeCloseTo(2 / 3); expect(result.annotations[0]).toMatchObject({ recovery: 'empty', lastCheckedAt: 5 * d });
  });
  it('keeps prior check evidence visible while a new recovery is pending', () => {
    const { lens, view } = setup(); view(); const gap = { from: d, to: 2 * d };
    lens.recordCheck(gap, 5 * d, 'empty'); lens.recordCheck(gap, 6 * d, 'pending');
    expect(view().annotations[0]).toMatchObject({ recovery: 'pending', lastCheckedAt: 5 * d });
  });
  it('marks recovery only after a real authoritative observation arrives', () => {
    const { lens, view, retained } = setup(); view();
    lens.record([bar(1)], { ...context, observedAt: 5 * d }, retained);
    const result = lens.snapshot([bar(0), bar(1), bar(2)], retained, retained, '1min', 6 * d);
    expect(result).toMatchObject({ observedCoverage: 1, authoritativeCoverage: 1, suspectedSlots: 0 });
    expect(result.annotations).toContainEqual({ from: d, to: 2 * d, kind: 'recovered', slots: 1, firstDetectedAt: null, lastCheckedAt: 5 * d, recovery: 'recovered' });
    expect(lens.provenanceAt(d)).toMatchObject({ provider: 'test-provider', transport: 'rest', revision: 1, recoveredAt: 5 * d });
  });
  it('does not mark a provisional tick as authoritative recovery', () => {
    const { lens, view, retained } = setup(); view(); lens.record([bar(1, { provisional: true, source: 'live' })], { ...context, transport: 'websocket' }, retained);
    expect(lens.provenanceAt(d)?.recoveredAt).toBeNull(); expect(lens.provenanceAt(d)?.authoritative).toBe(false);
  });
  it('splits a partially healed gap and keeps the remaining slot unresolved', () => {
    const lens = new IntegrityLens(), bounds = { from: 0, to: 4 * d }; lens.setSchedule({ kind: 'continuous' });
    lens.snapshot([bar(0), bar(3)], bounds, bounds, '1min', 5 * d);
    lens.record([bar(1)], context, bounds);
    const result = lens.snapshot([bar(0), bar(1), bar(3)], bounds, bounds, '1min', 6 * d);
    expect(result.suspectedSlots).toBe(1); expect(result.annotations.find(a => a.kind === 'suspected-gap')).toMatchObject({ from: 2 * d, to: 3 * d, firstDetectedAt: 5 * d });
  });
  it('is idempotent for duplicate history and revises only changed candle contents', () => {
    const { lens, retained } = setup(); lens.record([bar(0)], { ...context, observedAt: 5 * d }, retained); expect(lens.provenanceAt(0)?.revision).toBe(1);
    lens.record([bar(0, { close: 104 })], { ...context, observedAt: 6 * d }, retained); expect(lens.provenanceAt(0)).toMatchObject({ revision: 2, firstObservedAt: 4 * d, observedAt: 6 * d });
  });
  it('ignores an older metadata observation and never exposes mutable provenance', () => {
    const { lens, retained, view } = setup(); lens.record([bar(0, { close: 104 })], { ...context, observedAt: 3 * d }, retained);
    expect(lens.provenanceAt(0)?.revision).toBe(1); expect(Object.isFrozen(lens.provenanceAt(0))).toBe(true); const snapshot = view(); expect(Object.isFrozen(snapshot.annotations)).toBe(true); expect(Object.isFrozen(snapshot)).toBe(true); expect('open' in lens.provenanceAt(0)!).toBe(false);
  });
  it('returns no percentage or fabricated gap for unloaded empty data', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); const result = lens.snapshot([], { from: 0, to: d }, null, '1min', 2 * d);
    expect(result.observedCoverage).toBeNull(); expect(result.annotations).toEqual([]); expect(result.warnings).toContain('history-unloaded');
  });
  it('can show an explicitly checked empty window without pretending it recovered', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); lens.recordCheck({ from: 0, to: 3 * d }, 4 * d, 'empty');
    const result = lens.snapshot([], { from: 0, to: 3 * d }, null, '1min', 4 * d);
    expect(result).toMatchObject({ eligibleSlots: 3, observedSlots: 0, suspectedSlots: 3, observedCoverage: 0 }); expect(result.annotations[0]?.recovery).toBe('empty');
  });
  it('bounds metadata and prunes evicted observations', () => {
    const lens = new IntegrityLens(2), bounds = { from: 0, to: 3 * d }; lens.record([bar(0), bar(1), bar(2)], context, bounds);
    expect(lens.provenanceAt(0)).toBeNull(); lens.prune({ from: 2 * d, to: 3 * d }); expect(lens.provenanceAt(d)).toBeNull(); expect(lens.provenanceAt(2 * d)).not.toBeNull(); lens.destroy(); expect(lens.provenanceAt(2 * d)).toBeNull();
  });
  it('represents a multi-million-slot absence as one interval rather than synthetic records', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); const bounds = { from: 0, to: 10000001 * d };
    const result = lens.snapshot([bar(0), bar(10000000)], bounds, bounds, '1min', bounds.to + d);
    expect(result.suspectedSlots).toBe(9999999); expect(result.annotations).toHaveLength(1);
  });
  it('bounds remembered gap history and reports truncation', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); const bounds = { from: 0, to: 601 * d };
    const result = lens.snapshot(Array.from({ length: 301 }, (_, i) => bar(i * 2)), bounds, bounds, '1min', 602 * d); expect(result.warnings).toContain('annotation-history-truncated');
  });
  it('copies schedules and rejects overlapping sessions before changing state', () => {
    const lens = new IntegrityLens(), sessions = [{ from: 0, to: d }], bounds = { from: 0, to: 3 * d };
    lens.setSchedule({ kind: 'sessions', coverage: bounds, sessions }); sessions.push({ from: d, to: 3 * d });
    expect(lens.snapshot([bar(0)], bounds, bounds, '1min', 4 * d).eligibleSlots).toBe(1);
    expect(() => lens.setSchedule({ kind: 'sessions', coverage: bounds, sessions: [{ from: 0, to: 2 * d }, { from: d, to: 3 * d }] })).toThrow();
  });
  it('resets series-specific evidence without retaining previous recovery marks', () => { const { lens, retained, view } = setup(); view(); lens.record([bar(1)], context, retained); lens.reset(); expect(lens.provenanceAt(d)).toBeNull(); expect(lens.snapshot([bar(0), bar(1)], { from: 0, to: 2 * d }, { from: 0, to: 2 * d }, '1min', 3 * d).annotations).toEqual([]); });
  it('rejects duplicate and misaligned input timestamps', () => { const { lens, retained } = setup(); expect(() => lens.snapshot([bar(0), bar(0)], retained, retained, '1min', 4 * d)).toThrow(); expect(() => lens.snapshot([{ ...bar(0), time: 1 }], retained, retained, '1min', 4 * d)).toThrow(); });
  it('does not count the unloaded space between separate checked windows', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); lens.recordCheck({ from: 0, to: d }, 5 * d, 'empty'); lens.recordCheck({ from: 4 * d, to: 5 * d }, 6 * d, 'empty');
    const result = lens.snapshot([], { from: 0, to: 5 * d }, null, '1min', 6 * d); expect(result.eligibleSlots).toBe(2); expect(result.suspectedSlots).toBe(2); expect(result.warnings).toContain('history-unloaded');
  });
  it('does not treat a failed request as evidence that an unloaded interval was checked', () => {
    const lens = new IntegrityLens(); lens.setSchedule({ kind: 'continuous' }); lens.recordCheck({ from: 0, to: d }, 2 * d, 'failed'); expect(lens.snapshot([], { from: 0, to: d }, null, '1min', 2 * d).annotations).toEqual([]);
  });
  it('does not report a percentage when calendar coverage ends inside an interval', () => { const lens = new IntegrityLens(); lens.setSchedule({ kind: 'sessions', coverage: { from: 0, to: 90000 }, sessions: [{ from: 0, to: 90000 }] }); const result = lens.snapshot([bar(0), bar(1)], { from: 0, to: 120000 }, { from: 0, to: 120000 }, '1min', 180000); expect(result.observedCoverage).toBeNull(); expect(result.warnings).toContain('schedule-unknown'); });
  it('keeps integrity math independent of browser, clock and network APIs', () => { for (const name of readdirSync('src/analytics').filter(name => name.endsWith('.ts'))) { const source = readFileSync(`src/analytics/${name}`, 'utf8'); expect(source).not.toMatch(/\b(document|fetch|WebSocket|setTimeout|setInterval)\s*[.(]|\bwindow\.(document|addEventListener)|\bDate\.now\(/); } });
  it('prunes both monotonic and out-of-order observations cleanly when retained bounds shrink', () => {
    const lens = new IntegrityLens(100);
    lens.record([bar(5), bar(2), bar(8)], context, { from: 0, to: 10 * d });
    expect(lens.provenanceAt(2 * d)).not.toBeNull();
    lens.prune({ from: 4 * d, to: 7 * d });
    expect(lens.provenanceAt(2 * d)).toBeNull();
    expect(lens.provenanceAt(5 * d)).not.toBeNull();
    expect(lens.provenanceAt(8 * d)).toBeNull();
    lens.prune(null);
    expect(lens.provenanceAt(5 * d)).toBeNull();
  });
});
