import { timestamp, type Candle, type Range, type Timeframe } from '../core/types';
import type { ViewportSnapshot } from '../core/viewport';
import type { CandleProvenance, IntegritySnapshot } from './integrity-lens';
import type { RangeAnalysis } from './range-intelligence';

export interface AgentSeriesSummary {
  readonly size: number;
  readonly retainedBounds: Range | null;
  readonly visibleCount: number;
  readonly visibleTime: Range;
  readonly visiblePrice: Range | null;
  readonly followLive: boolean;
  readonly latestVisible: Readonly<Candle> | null;
}

export interface AgentIntegritySummary {
  readonly schedule: IntegritySnapshot['schedule'];
  readonly observedCoverage: number | null;
  readonly authoritativeCoverage: number | null;
  readonly eligibleSlots: number | null;
  readonly suspectedSlots: number;
  readonly unexplainedSlots: number;
  readonly provisionalCandles: number;
  readonly incompleteCandles: number;
  readonly openAnnotations: number;
  readonly recoveredAnnotations: number;
  readonly connection: string;
  readonly recovery: string;
  readonly warnings: readonly string[];
}

export interface AgentChartSnapshot {
  readonly schemaVersion: 1;
  readonly generatedAt: number;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly series: AgentSeriesSummary;
  readonly integrity: AgentIntegritySummary;
  readonly range: RangeAnalysis | null;
  readonly recentProvenance: readonly CandleProvenance[];
  readonly actions: readonly string[];
}

export interface AgentSnapshotInput {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly size: number;
  readonly retainedBounds: Range | null;
  readonly viewport: ViewportSnapshot;
  readonly visibleBars: readonly Candle[];
  readonly integrity: IntegritySnapshot;
  readonly range: RangeAnalysis | null;
  readonly asOf: number;
}

/** Builds a bounded, read-only, JSON-safe summary for AI agents without exposing raw full-series arrays or credentials. */
export function buildAgentSnapshot(input: AgentSnapshotInput): AgentChartSnapshot {
  timestamp(input.asOf);
  const latest = input.visibleBars.at(-1);
  const openAnnotations = input.integrity.annotations.filter(a => a.kind === 'suspected-gap' || a.kind === 'unexplained-interval').length;
  const recoveredAnnotations = input.integrity.annotations.filter(a => a.kind === 'recovered').length;
  const actions: string[] = [];
  if (input.size === 0) actions.push('load-history');
  if (openAnnotations > 0) actions.push('recover-integrity-gap');
  if (!input.range && input.visibleBars.length > 0) actions.push('select-range');
  if (input.range && (input.range.metrics.volatility.value === null || input.range.metrics.maximumDrawdown.value === null)) actions.push('resolve-range-uncertainty');
  if (!input.viewport.followLive && input.size > 0) actions.push('follow-live');

  return Object.freeze({
    schemaVersion: 1,
    generatedAt: input.asOf,
    symbol: input.symbol,
    timeframe: input.timeframe,
    series: Object.freeze({
      size: input.size,
      retainedBounds: input.retainedBounds ? Object.freeze({ ...input.retainedBounds }) : null,
      visibleCount: input.visibleBars.length,
      visibleTime: Object.freeze({ ...input.viewport.time }),
      visiblePrice: input.viewport.price ? Object.freeze({ ...input.viewport.price }) : null,
      followLive: input.viewport.followLive,
      latestVisible: latest ? Object.freeze({ ...latest }) : null,
    }),
    integrity: Object.freeze({
      schedule: input.integrity.schedule,
      observedCoverage: input.integrity.observedCoverage,
      authoritativeCoverage: input.integrity.authoritativeCoverage,
      eligibleSlots: input.integrity.eligibleSlots,
      suspectedSlots: input.integrity.suspectedSlots,
      unexplainedSlots: input.integrity.unexplainedSlots,
      provisionalCandles: input.integrity.provisionalCandles,
      incompleteCandles: input.integrity.incompleteCandles,
      openAnnotations,
      recoveredAnnotations,
      connection: input.integrity.connection,
      recovery: input.integrity.recovery,
      warnings: input.integrity.warnings,
    }),
    range: input.range,
    recentProvenance: Object.freeze(input.integrity.provenance.slice(-5)),
    actions: Object.freeze(actions),
  });
}
