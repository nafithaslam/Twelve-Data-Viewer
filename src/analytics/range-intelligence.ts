import { range, timestamp, validateCandle, type Candle, type Range, type Timeframe } from '../core/types';
import { TimeframeEngine } from '../core/timeframe-engine';
import type { IntegritySnapshot } from './integrity-lens';

export type MetricReason = 'no-observations' | 'insufficient-observations' | 'non-positive-close' | 'incomplete-range' | 'schedule-unknown' | 'endpoints-excluded' | 'numerical-overflow';
export interface RangeMetric { readonly value: number | null; readonly reason: MetricReason | null }
export interface RangeMetrics {
  readonly return: RangeMetric;
  readonly volatility: RangeMetric;
  readonly maximumDrawdown: RangeMetric;
  readonly minLow: RangeMetric;
  readonly maxHigh: RangeMetric;
  readonly meanClose: RangeMetric;
  readonly firstClose: RangeMetric;
  readonly lastClose: RangeMetric;
}
export type RangeMetricName = keyof RangeMetrics;
export interface RangeSummary {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly generatedAt: number;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly selection: Range;
  readonly sampledWindow: Range | null;
  readonly sampling: Readonly<{ policy: 'closed-complete'; total: number; used: number; excludedProvisional: number; excludedIncomplete: number; excludedForming: number; excludedBySchedule: number }>;
  readonly units: Readonly<{ return: 'fraction'; volatility: 'sample-standard-deviation-of-consecutive-log-returns'; maximumDrawdown: 'fraction-of-running-close-peak'; prices: 'instrument-price'; annualized: false }>;
  readonly metrics: Readonly<RangeMetrics>;
  readonly quality: Readonly<{ schedule: IntegritySnapshot['schedule']; eligibleSlots: number | null; observedSlots: number; authoritativeSlots: number; suspectedSlots: number; unexplainedSlots: number }>;
  readonly sources: readonly Readonly<{ provider: string; transport: string; count: number }>[];
  readonly warnings: readonly string[];
}
export interface RangeAnalysis extends RangeSummary {
  readonly comparison: Readonly<{ previous: RangeSummary; changedMetrics: readonly RangeMetricName[]; qualityChanged: boolean; observationsChanged: true }> | null;
}
export interface RangeContext { readonly symbol: string; readonly timeframe: Timeframe; readonly asOf: number; readonly integrity: IntegritySnapshot }

function metric(value: number): RangeMetric { return Number.isFinite(value) ? Object.freeze({ value, reason: null }) : unavailable('numerical-overflow'); }
function unavailable(reason: MetricReason): RangeMetric { return Object.freeze({ value: null, reason }); }
function sourceCounts(bars: readonly Candle[], integrity: IntegritySnapshot): RangeSummary['sources'] {
  const used = new Set(bars.map(bar => bar.time)), counts = new Map<string, { provider: string; transport: string; count: number }>();
  for (const item of integrity.provenance) {
    if (!used.has(item.time)) continue;
    const key = JSON.stringify([item.provider, item.transport]); const previous = counts.get(key);
    if (previous) previous.count++; else counts.set(key, { provider: item.provider, transport: item.transport, count: 1 });
  }
  return Object.freeze([...counts.values()].sort((a, b) => a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : a.transport < b.transport ? -1 : a.transport > b.transport ? 1 : 0).map(item => Object.freeze(item)));
}

/** Time selection is half-open, with candle starts aligned to supported UTC intervals. */
export function snapRangeSelection(bars: readonly Candle[], requested: Range, timeframe: Timeframe): Range | null {
  range(requested);
  const duration = TimeframeEngine.duration(timeframe);
  const from = TimeframeEngine.bucket(Math.floor(requested.from), timeframe), to = TimeframeEngine.bucket(Math.ceil(requested.to) - 1, timeframe) + duration;
  const inside = bars.filter(bar => bar.time >= from && bar.time < to).sort((a, b) => a.time - b.time);
  return inside.length ? Object.freeze({ from: inside[0]!.time, to: inside.at(-1)!.time + duration }) : null;
}

export function analyzeRange(input: readonly Candle[], selection: Range, context: RangeContext): RangeSummary {
  const selected = range(selection), duration = TimeframeEngine.duration(context.timeframe);
  timestamp(selected.from); timestamp(selected.to); timestamp(context.asOf);
  if (selected.from % duration !== 0 || selected.to % duration !== 0) throw new RangeError('Range endpoints must be interval boundaries');
  if (context.integrity.asOf !== context.asOf) throw new RangeError('Integrity and analysis clocks must match');
  const bars = input.filter(bar => bar.time >= selected.from && bar.time < selected.to).sort((a, b) => a.time - b.time);
  bars.forEach((bar, index) => { validateCandle(bar); if (bar.time % duration !== 0 || bars[index - 1]?.time === bar.time) throw new RangeError('Invalid analysis candles'); });
  const cutoff = Math.min(selected.to, TimeframeEngine.bucket(context.asOf, context.timeframe));
  const elapsed = bars.filter(bar => bar.time < cutoff);
  const closedBySchedule = (bar: Candle): boolean => context.integrity.annotations.some(item => item.kind === 'known-closure' && bar.time >= item.from && bar.time < item.to);
  const used = elapsed.filter(bar => !bar.provisional && bar.incomplete !== true && !closedBySchedule(bar));
  const warnings = new Set(context.integrity.warnings);
  if (used.length < bars.length) warnings.add('observations-excluded');
  if (used.length === 0) warnings.add('no-analysis-observations');
  const nonPositive = used.some(bar => bar.close <= 0); if (nonPositive) warnings.add('non-positive-closes');
  const pathIncomplete = context.integrity.suspectedSlots > 0 || context.integrity.unexplainedSlots > 0 || warnings.has('history-unloaded') || warnings.has('observations-outside-schedule') || elapsed.some(bar => bar.provisional || bar.incomplete === true);
  let low = Infinity, high = -Infinity, mean = 0;
  used.forEach((bar, i) => { low = Math.min(low, bar.low); high = Math.max(high, bar.high); const n = i + 1, delta = bar.close - mean; mean = Number.isFinite(delta) ? mean + delta / n : mean * ((n - 1) / n) + bar.close / n; });
  const first = used[0], last = used.at(-1);
  let endpointReturn: RangeMetric;
  if (!first || !last) endpointReturn = unavailable('no-observations');
  else if (used.length < 2) endpointReturn = unavailable('insufficient-observations');
  else if (warnings.has('history-unloaded')) endpointReturn = unavailable('incomplete-range');
  else if (first.time !== elapsed[0]?.time || last.time !== elapsed.at(-1)?.time) endpointReturn = unavailable('endpoints-excluded');
  else if (first.close <= 0 || last.close <= 0) endpointReturn = unavailable('non-positive-close');
  else endpointReturn = metric(last.close / first.close - 1);
  const riskReason = (minimum: number): MetricReason | null => used.length === 0 ? 'no-observations' : used.length < minimum ? 'insufficient-observations' : nonPositive ? 'non-positive-close' : pathIncomplete ? 'incomplete-range' : context.integrity.eligibleSlots === null ? 'schedule-unknown' : null;
  let volatility: RangeMetric, drawdown: RangeMetric;
  const volReason = riskReason(3), ddReason = riskReason(2);
  if (volReason) volatility = unavailable(volReason);
  else {
    let count = 0, meanReturn = 0, m2 = 0;
    for (let i = 1; i < used.length; i++) { const value = Math.log(used[i]!.close) - Math.log(used[i - 1]!.close); count++; const delta = value - meanReturn; meanReturn += delta / count; m2 += delta * (value - meanReturn); }
    volatility = metric(Math.sqrt(Math.max(0, m2 / (count - 1))));
  }
  if (ddReason) drawdown = unavailable(ddReason);
  else { let peak = used[0]!.close, maximum = 0; for (const bar of used) { peak = Math.max(peak, bar.close); maximum = Math.max(maximum, 1 - bar.close / peak); } drawdown = metric(maximum); }
  const metrics: RangeMetrics = Object.freeze({ return: endpointReturn, volatility, maximumDrawdown: drawdown, minLow: used.length ? metric(low) : unavailable('no-observations'), maxHigh: used.length ? metric(high) : unavailable('no-observations'), meanClose: used.length ? metric(mean) : unavailable('no-observations'), firstClose: first ? metric(first.close) : unavailable('no-observations'), lastClose: last ? metric(last.close) : unavailable('no-observations') });
  if (volatility.reason !== null || drawdown.reason !== null) warnings.add('risk-unavailable');
  return Object.freeze({ schemaVersion: 1, revision: 1, generatedAt: context.asOf, symbol: context.symbol, timeframe: context.timeframe, selection: selected, sampledWindow: first && last ? Object.freeze({ from: first.time, to: last.time + duration }) : null,
    sampling: Object.freeze({ policy: 'closed-complete', total: bars.length, used: used.length, excludedProvisional: elapsed.filter(bar => bar.provisional).length, excludedIncomplete: elapsed.filter(bar => !bar.provisional && bar.incomplete === true).length, excludedForming: bars.length - elapsed.length, excludedBySchedule: elapsed.filter(bar => !bar.provisional && bar.incomplete !== true && closedBySchedule(bar)).length }),
    units: Object.freeze({ return: 'fraction', volatility: 'sample-standard-deviation-of-consecutive-log-returns', maximumDrawdown: 'fraction-of-running-close-peak', prices: 'instrument-price', annualized: false }), metrics,
    quality: Object.freeze({ schedule: context.integrity.schedule, eligibleSlots: context.integrity.eligibleSlots, observedSlots: context.integrity.observedSlots, authoritativeSlots: context.integrity.authoritativeSlots, suspectedSlots: context.integrity.suspectedSlots, unexplainedSlots: context.integrity.unexplainedSlots }),
    sources: sourceCounts(used, context.integrity), warnings: Object.freeze([...warnings].sort()),
  });
}

/** Keeps one prior summary. Old exports remain independent immutable snapshots. */
export class RangeIntelligence {
  #selection: Range | null = null;
  #current: RangeAnalysis | null = null;
  #signature = '';
  select(selection: Range): void {
    const next = range(selection);
    if (next.from === this.#selection?.from && next.to === this.#selection?.to) return;
    this.#selection = next; this.#current = null; this.#signature = '';
  }
  selection(): Range | null { return this.#selection; }
  current(): RangeAnalysis | null { return this.#current; }
  update(bars: readonly Candle[], context: RangeContext): RangeAnalysis | null {
    if (!this.#selection) return null;
    if (this.#current && (this.#current.symbol !== context.symbol || this.#current.timeframe !== context.timeframe)) { this.clear(); return null; }
    const summary = analyzeRange(bars, this.#selection, context);
    const signature = JSON.stringify([context.symbol, context.timeframe, bars.filter(bar => bar.time >= this.#selection!.from && bar.time < this.#selection!.to && bar.time + TimeframeEngine.duration(context.timeframe) <= context.asOf).sort((a, b) => a.time - b.time).map(bar => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.source, bar.provisional, bar.incomplete]), summary.metrics, summary.quality, summary.sampling, summary.sources, summary.warnings]);
    if (signature === this.#signature) return this.#current;
    const previous = this.#current;
    const { comparison: _comparison, ...prior } = previous ?? { comparison: null };
    const changed = previous ? (Object.keys(summary.metrics) as RangeMetricName[]).filter(key => JSON.stringify(summary.metrics[key]) !== JSON.stringify(previous.metrics[key])) : [];
    this.#current = Object.freeze({ ...summary, revision: (previous?.revision ?? 0) + 1, comparison: previous ? Object.freeze({ previous: Object.freeze(prior) as RangeSummary, changedMetrics: Object.freeze(changed), qualityChanged: JSON.stringify([summary.quality, summary.warnings, summary.sampling]) !== JSON.stringify([previous.quality, previous.warnings, previous.sampling]), observationsChanged: true }) : null });
    this.#signature = signature; return this.#current;
  }
  exportJSON(): string { if (!this.#current) throw new Error('Select a range before exporting'); return JSON.stringify(this.#current, null, 2); }
  clear(): void { this.#selection = null; this.#current = null; this.#signature = ''; }
  destroy(): void { this.clear(); }
}
