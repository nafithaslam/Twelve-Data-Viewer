import { TimeframeEngine } from '../core/timeframe-engine';
import { range, timestamp, validateCandle, type Candle, type Range, type Timeframe } from '../core/types';

export type MarketSchedule = Readonly<{ kind: 'unknown' }> | Readonly<{ kind: 'continuous' }> | Readonly<{ kind: 'sessions'; coverage: Range; sessions: readonly Range[] }>;
export type ProvenanceTransport = 'manual' | 'rest' | 'websocket' | 'derived';
export interface ObservationContext { readonly observedAt: number; readonly provider: string; readonly transport: ProvenanceTransport }
export interface CandleProvenance extends ObservationContext {
  readonly time: number;
  readonly firstObservedAt: number;
  readonly revision: number;
  readonly provisional: boolean;
  readonly authoritative: boolean;
  readonly recoveredAt: number | null;
}
export interface IntegrityAnnotation extends Range {
  readonly kind: 'suspected-gap' | 'unexplained-interval' | 'known-closure' | 'recovered';
  readonly slots: number;
  readonly firstDetectedAt: number | null;
  readonly lastCheckedAt: number | null;
  readonly recovery: 'unresolved' | 'pending' | 'checked' | 'empty' | 'failed' | 'recovered';
}
export interface IntegritySnapshot {
  readonly window: Range | null;
  readonly asOf: number;
  readonly schedule: MarketSchedule['kind'];
  readonly eligibleSlots: number | null;
  readonly observedSlots: number;
  readonly authoritativeSlots: number;
  readonly observedCoverage: number | null;
  readonly authoritativeCoverage: number | null;
  readonly provisionalCandles: number;
  readonly incompleteCandles: number;
  readonly suspectedSlots: number;
  readonly unexplainedSlots: number;
  readonly annotations: readonly IntegrityAnnotation[];
  readonly provenance: readonly CandleProvenance[];
  readonly warnings: readonly string[];
  readonly connection: string;
  readonly recovery: string;
  readonly lastCheckedAt: number | null;
}
interface Check { readonly scope: Range | null; readonly at: number; readonly outcome: 'pending' | 'checked' | 'empty' | 'failed' }
interface Gap extends Range { readonly firstDetectedAt: number }
interface Observation { readonly signature: string; readonly provenance: CandleProvenance }
interface Segment extends Range { readonly known: boolean }

function intersection(a: Range, b: Range): Range | null { const from = Math.max(a.from, b.from), to = Math.min(a.to, b.to); return to > from ? { from, to } : null; }
function scheduleCopy(schedule: MarketSchedule): MarketSchedule {
  if (schedule.kind === 'unknown' || schedule.kind === 'continuous') return Object.freeze({ kind: schedule.kind });
  if (schedule.kind !== 'sessions' || schedule.sessions.length > 256) throw new RangeError('Invalid schedule');
  const coverage = range(schedule.coverage); timestamp(coverage.from); timestamp(coverage.to);
  const sessions = schedule.sessions.map(session => { const r = range(session); timestamp(r.from); timestamp(r.to); return r; }).sort((a, b) => a.from - b.from);
  sessions.forEach((session, i) => { if (session.from < coverage.from || session.to > coverage.to || (i > 0 && sessions[i - 1]!.to > session.from)) throw new RangeError('Invalid session coverage'); });
  return Object.freeze({ kind: 'sessions', coverage, sessions: Object.freeze(sessions) });
}

/** Portable observations and annotations, independent of clocks, networking and rendering. */
export class IntegrityLens {
  #schedule: MarketSchedule = Object.freeze({ kind: 'unknown' });
  #observations = new Map<number, Observation>();
  #gaps: Gap[] = [];
  #checks: Check[] = [];
  #truncated = false;
  #connection = 'manual';
  #recovery = 'none';
  #monotonic = true;
  #newestRecorded = -Infinity;
  constructor(private readonly capacity = 10000) { if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError('Invalid integrity capacity'); }
  setSchedule(schedule: MarketSchedule): void { this.#schedule = scheduleCopy(schedule); this.#gaps = []; }
  setConnection(connection: string, recovery: string): boolean { if (connection.length > 64 || recovery.length > 64) throw new RangeError('Invalid feed metadata'); if (connection === this.#connection && recovery === this.#recovery) return false; this.#connection = connection; this.#recovery = recovery; return true; }
  record(candles: readonly Candle[], context: ObservationContext, retained: Range | null): void {
    timestamp(context.observedAt);
    if (context.provider.length === 0 || context.provider.length > 64 || !['manual', 'rest', 'websocket', 'derived'].includes(context.transport)) throw new RangeError('Invalid observation context');
    candles.forEach(validateCandle);
    for (const candle of candles) {
      if (!retained || candle.time < retained.from || candle.time >= retained.to) continue;
      const previous = this.#observations.get(candle.time);
      if (previous && previous.provenance.observedAt > context.observedAt) continue;
      const authoritative = !candle.provisional && candle.incomplete !== true && candle.source !== 'live';
      const signature = JSON.stringify([candle.open, candle.high, candle.low, candle.close, candle.volume, candle.provisional, candle.incomplete, candle.source]);
      const recoveredAt = previous?.provenance.recoveredAt ?? (authoritative && this.#gaps.some(gap => candle.time >= gap.from && candle.time < gap.to) ? context.observedAt : null);
      const provenance: CandleProvenance = Object.freeze({ ...context, time: candle.time, firstObservedAt: previous?.provenance.firstObservedAt ?? context.observedAt, revision: (previous?.provenance.revision ?? 0) + (previous?.signature === signature ? 0 : 1), provisional: candle.provisional, authoritative, recoveredAt });
      if (!previous) {
        if (candle.time < this.#newestRecorded) this.#monotonic = false;
        else this.#newestRecorded = candle.time;
      }
      this.#observations.set(candle.time, { signature, provenance });
      if (this.#observations.size > this.capacity) {
        if (this.#monotonic) {
          const oldest = this.#observations.keys().next().value;
          if (oldest !== undefined) this.#observations.delete(oldest);
        } else {
          let oldest = Infinity;
          for (const time of this.#observations.keys()) oldest = Math.min(oldest, time);
          this.#observations.delete(oldest);
        }
      }
    }
    this.prune(retained);
  }
  prune(retained: Range | null, evicted = false): void {
    if (!retained) {
      this.#observations.clear();
      this.#monotonic = true;
      this.#newestRecorded = -Infinity;
    } else if (this.#monotonic) {
      for (const time of this.#observations.keys()) {
        if (time < retained.from) this.#observations.delete(time);
        else break;
      }
      if (this.#newestRecorded >= retained.to) {
        for (const time of this.#observations.keys()) if (time >= retained.to) this.#observations.delete(time);
        this.#newestRecorded = -Infinity;
        for (const time of this.#observations.keys()) this.#newestRecorded = Math.max(this.#newestRecorded, time);
      }
    } else {
      for (const time of this.#observations.keys()) if (time < retained.from || time >= retained.to) this.#observations.delete(time);
    }
    if (retained) this.#gaps = this.#gaps.filter(gap => gap.to > retained.from && gap.from < retained.to);
    if (evicted && retained) this.#checks = this.#checks.flatMap(check => { const scope = check.scope ? intersection(check.scope, retained) : null; return check.scope && !scope ? [] : [{ ...check, scope }]; });
  }
  provenanceAt(time: number): CandleProvenance | null { return this.#observations.get(time)?.provenance ?? null; }
  recordCheck(scope: Range | null, at: number, outcome: Check['outcome']): void {
    timestamp(at); const copy = scope === null ? null : range(scope);
    if (copy) { timestamp(copy.from); timestamp(copy.to); }
    this.#checks.push(Object.freeze({ scope: copy, at, outcome })); if (this.#checks.length > 32) this.#checks.shift();
  }
  snapshot(candles: readonly Candle[], viewport: Range, retained: Range | null, timeframe: Timeframe, asOf: number): IntegritySnapshot {
    range(viewport); timestamp(asOf);
    const duration = TimeframeEngine.duration(timeframe), cutoff = TimeframeEngine.bucket(asOf, timeframe);
    const histories = [...(retained ? [retained] : []), ...this.#checks.flatMap(check => check.scope && (check.outcome === 'checked' || check.outcome === 'empty') ? [check.scope] : [])].sort((a, b) => a.from - b.from);
    const supported: Range[] = [];
    for (const history of histories) { const previous = supported.at(-1); if (previous && history.from <= previous.to) supported[supported.length - 1] = { from: previous.from, to: Math.max(previous.to, history.to) }; else supported.push(history); }
    const extent = supported.length > 0 ? { from: supported[0]!.from, to: supported.at(-1)!.to } : null;
    const scope = extent ? intersection(viewport, extent) : null;
    const from = scope ? Math.ceil(scope.from / duration) * duration : 0, to = scope ? Math.min(Math.floor(scope.to / duration) * duration, cutoff) : 0;
    const window = to > from ? Object.freeze({ from, to }) : null;
    const windows = window ? supported.flatMap(history => { const part = intersection(history, window); if (!part) return []; const from = Math.ceil(part.from / duration) * duration, to = Math.floor(part.to / duration) * duration; return to > from ? [Object.freeze({ from, to })] : []; }) : [];
    const annotations: IntegrityAnnotation[] = [], warnings: string[] = [];
    const sorted = [...candles].sort((a, b) => a.time - b.time);
    sorted.forEach((c, i) => { validateCandle(c); if (c.time !== TimeframeEngine.bucket(c.time, timeframe) || sorted[i - 1]?.time === c.time) throw new RangeError('Invalid integrity series'); });
    const visible = sorted.filter(c => c.time >= viewport.from && c.time < viewport.to);
    const closed = window ? visible.filter(c => c.time >= from && c.time < to) : [];
    const segments: Segment[] = [];
    const add = (value: Range | null, known: boolean): void => {
      if (!value) return;
      const start = Math.ceil(value.from / duration) * duration, end = Math.floor(value.to / duration) * duration;
      if (end > start) segments.push({ from: start, to: end, known });
    };
    for (const partWindow of windows) {
      if (this.#schedule.kind === 'continuous') add(partWindow, true);
      else if (this.#schedule.kind === 'unknown') add(partWindow, false);
      else {
        const coverage = intersection(partWindow, this.#schedule.coverage);
        if (!coverage) add(partWindow, false);
        else {
          add(intersection(partWindow, { from: partWindow.from, to: coverage.from }), false);
          add(intersection(partWindow, { from: coverage.to, to: partWindow.to }), false);
          let cursor = coverage.from;
          for (const session of this.#schedule.sessions) {
            const part = intersection(session, coverage); if (!part) continue;
            if (part.from > cursor) this.#closure(annotations, { from: cursor, to: part.from }, duration);
            add(part, true); cursor = part.to;
          }
          if (cursor < coverage.to) this.#closure(annotations, { from: cursor, to: coverage.to }, duration);
        }
      }
    }
    segments.sort((a, b) => a.from - b.from);
    let expected = 0, observed = 0, authoritative = 0, suspected = 0, unexplained = 0;
    for (const segment of segments) {
      expected += (segment.to - segment.from) / duration;
      const present = closed.filter(c => c.time >= segment.from && c.time < segment.to);
      observed += present.length;
      authoritative += present.filter(c => !c.provisional && c.incomplete !== true && c.source !== 'live').length;
      let cursor = segment.from;
      for (const candle of present) { if (candle.time > cursor) { const slots = (candle.time - cursor) / duration; if (segment.known) suspected += slots; else unexplained += slots; annotations.push(this.#gap({ from: cursor, to: candle.time }, duration, segment.known, asOf)); } cursor = candle.time + duration; }
      if (cursor < segment.to) { const slots = (segment.to - cursor) / duration; if (segment.known) suspected += slots; else unexplained += slots; annotations.push(this.#gap({ from: cursor, to: segment.to }, duration, segment.known, asOf)); }
    }
    for (const candle of closed) { const p = this.provenanceAt(candle.time); if (p?.recoveredAt !== null && p?.recoveredAt !== undefined) annotations.push(Object.freeze({ from: candle.time, to: candle.time + duration, kind: 'recovered', slots: 1, firstDetectedAt: null, lastCheckedAt: p.recoveredAt, recovery: 'recovered' })); }
    const schedule = this.#schedule;
    const known = schedule.kind === 'continuous' || (schedule.kind === 'sessions' && windows.length > 0 && windows.every(part => part.from >= schedule.coverage.from && part.to <= schedule.coverage.to));
    if (!known) warnings.push('schedule-unknown');
    if (!window || viewport.from < (extent?.from ?? Infinity) || Math.min(viewport.to, cutoff) > (extent?.to ?? -Infinity) || windows.reduce((sum, item) => sum + item.to - item.from, 0) < to - from) warnings.push('history-unloaded');
    if (closed.length > observed) warnings.push('observations-outside-schedule');
    if (suspected > 0) warnings.push('suspected-gaps'); if (unexplained > 0) warnings.push('unexplained-intervals');
    if (visible.some(c => c.provisional)) warnings.push('provisional-candles'); if (visible.some(c => c.incomplete)) warnings.push('incomplete-candles');
    if (this.#truncated) warnings.push('annotation-history-truncated');
    const latest = [...this.#checks].reverse().find(check => check.outcome !== 'pending');
    return Object.freeze({ window, asOf, schedule: this.#schedule.kind, eligibleSlots: known ? expected : null, observedSlots: observed, authoritativeSlots: authoritative, observedCoverage: known && expected > 0 ? observed / expected : null, authoritativeCoverage: known && expected > 0 ? authoritative / expected : null, provisionalCandles: visible.filter(c => c.provisional).length, incompleteCandles: visible.filter(c => c.incomplete).length, suspectedSlots: suspected, unexplainedSlots: unexplained, annotations: Object.freeze(annotations.sort((a, b) => a.from - b.from)), provenance: Object.freeze(visible.flatMap(c => { const p = this.provenanceAt(c.time); return p ? [p] : []; })), warnings: Object.freeze(warnings), connection: this.#connection, recovery: this.#recovery, lastCheckedAt: latest?.at ?? null });
  }
  #closure(output: IntegrityAnnotation[], bounds: Range, duration: number): void {
    const from = Math.ceil(bounds.from / duration) * duration, to = Math.floor(bounds.to / duration) * duration;
    if (to > from) output.push(Object.freeze({ from, to, kind: 'known-closure', slots: (to - from) / duration, firstDetectedAt: null, lastCheckedAt: null, recovery: 'unresolved' }));
  }
  #gap(bounds: Range, duration: number, known: boolean, at: number): IntegrityAnnotation {
    const existing = this.#gaps.find(gap => gap.from <= bounds.from && gap.to >= bounds.to);
    if (!existing) { this.#gaps.push(Object.freeze({ ...bounds, firstDetectedAt: at })); if (this.#gaps.length > 256) { this.#gaps.shift(); this.#truncated = true; } }
    const check = [...this.#checks].reverse().find(item => item.scope && item.scope.from <= bounds.from && item.scope.to >= bounds.to);
    const completed = [...this.#checks].reverse().find(item => item.outcome !== 'pending' && item.scope && item.scope.from <= bounds.from && item.scope.to >= bounds.to);
    return Object.freeze({ ...bounds, kind: known ? 'suspected-gap' : 'unexplained-interval', slots: (bounds.to - bounds.from) / duration, firstDetectedAt: existing?.firstDetectedAt ?? at, lastCheckedAt: completed?.at ?? null, recovery: check?.outcome ?? 'unresolved' });
  }
  reset(): void { this.#observations.clear(); this.#gaps = []; this.#checks = []; this.#truncated = false; this.#connection = 'manual'; this.#recovery = 'none'; this.#monotonic = true; this.#newestRecorded = -Infinity; }
  destroy(): void { this.reset(); }
}
