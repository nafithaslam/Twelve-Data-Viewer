import { timestamp, type Candle, type Range, type Timeframe } from '../core/types';
import type { ViewportSnapshot } from '../core/viewport';
import type { ChartType } from './chart-types';
import type { CandleProvenance, IntegritySnapshot, MarketSchedule } from './integrity-lens';
import type { RangeAnalysis, RangeMetric } from './range-intelligence';

export interface InstrumentMetadata {
  readonly name?: string;
  readonly assetCategory?: string;
  readonly exchange?: string;
  readonly currency?: string;
}

export interface MarketContextMetadata {
  readonly schemaVersion: 1;
  readonly generatedAt: number;
  readonly symbol: string;
  readonly instrumentName: string | null;
  readonly assetCategory: string | null;
  readonly exchange: string | null;
  readonly currency: string | null;
  readonly timeframe: Timeframe;
  readonly timezone: 'UTC';
  readonly provider: string | null;
}

export interface MarketContextCandle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
  readonly provisional: boolean;
  readonly incomplete: boolean;
  readonly source: Candle['source'];
}

export type DataFreshness = 'live' | 'recent' | 'stale' | 'simulated' | 'unknown';
export type MarketStatus = 'open' | 'closed' | 'unknown';
export type MarketDataSource = 'synthetic' | 'rest' | 'websocket' | 'manual' | 'derived' | 'mixed' | 'none';

export interface MarketContextMarketState {
  readonly latestPrice: number | null;
  readonly latestCandle: MarketContextCandle | null;
  readonly latestUpdateAt: number | null;
  readonly freshness: DataFreshness;
  readonly connectionStatus: string;
  readonly marketStatus: MarketStatus;
  readonly dataSource: MarketDataSource;
}

export interface MarketContextChartState {
  readonly visibleRange: Range;
  readonly selectedRange: Range | null;
  readonly visibleCandleCount: number;
  readonly storedCandleCount: number;
  readonly retainedBounds: Range | null;
  readonly visiblePriceRange: Range | null;
  readonly timeframe: Timeframe;
  readonly followLive: boolean;
  readonly interactionMode: 'pan' | 'inspect' | 'range';
  readonly inspectedTime: number | null;
  readonly chartType: ChartType;
  readonly syntheticOhlc: boolean;
  readonly activeIndicators: readonly Readonly<{ id: string; label: string; latestValue: number | null; available: boolean }>[];
  readonly drawingsCount: number;
}

export interface MarketContextRangeSummary {
  readonly selectedRange: Range;
  readonly sampledWindow: Range | null;
  readonly revision: number;
  readonly return: RangeMetric;
  readonly absolutePriceChange: RangeMetric;
  readonly volatility: RangeMetric;
  readonly maximumDrawdown: RangeMetric;
  readonly highestPrice: RangeMetric;
  readonly lowestPrice: RangeMetric;
  readonly meanClose: RangeMetric;
  readonly candleCount: Readonly<{ total: number; used: number; excluded: number }>;
  readonly completeness: Readonly<{
    schedule: IntegritySnapshot['schedule'];
    eligibleSlots: number | null;
    observedSlots: number;
    authoritativeSlots: number;
    suspectedSlots: number;
    unexplainedSlots: number;
  }>;
  readonly definitions: Readonly<{
    return: string;
    absolutePriceChange: string;
    volatility: string;
    maximumDrawdown: string;
    completeness: string;
  }>;
  readonly warnings: readonly string[];
  readonly analysis: RangeAnalysis;
}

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
  readonly lastCheckedAt: number | null;
  readonly warnings: readonly string[];
}

export interface MarketContext {
  readonly schemaVersion: 1;
  readonly generatedAt: number;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly metadata: MarketContextMetadata;
  readonly marketState: MarketContextMarketState;
  readonly chartContext: MarketContextChartState;
  readonly rangeIntelligence: MarketContextRangeSummary | null;
  readonly series: AgentSeriesSummary;
  readonly integrity: AgentIntegritySummary;
  readonly range: RangeAnalysis | null;
  readonly recentProvenance: readonly CandleProvenance[];
  readonly actions: readonly string[];
}

export type AgentChartSnapshot = MarketContext;

export interface MarketContextInput {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly size: number;
  readonly retainedBounds: Range | null;
  readonly viewport: ViewportSnapshot;
  readonly visibleBars: readonly Candle[];
  readonly integrity: IntegritySnapshot;
  readonly range: RangeAnalysis | null;
  readonly asOf: number;
  readonly instrument?: InstrumentMetadata | null;
  readonly schedule?: MarketSchedule;
  readonly selectedRange?: Range | null;
  readonly interactionMode?: 'pan' | 'inspect' | 'range';
  readonly inspectedTime?: number | null;
  readonly chartType?: ChartType;
  readonly syntheticOhlc?: boolean;
  readonly activeIndicators?: readonly Readonly<{ id: string; label: string; latestValue: number | null; available: boolean }>[];
  readonly drawingsCount?: number;
}

export type AgentSnapshotInput = MarketContextInput;

function resolveMarketStatus(schedule: MarketSchedule | undefined, integrity: IntegritySnapshot, asOf: number): MarketStatus {
  if (!schedule) {
    if (integrity.schedule === 'continuous') return 'open';
    return 'unknown';
  }
  if (schedule.kind === 'continuous') return 'open';
  if (schedule.kind === 'unknown') return 'unknown';
  if (asOf < schedule.coverage.from || asOf >= schedule.coverage.to) return 'unknown';
  return schedule.sessions.some(session => asOf >= session.from && asOf < session.to) ? 'open' : 'closed';
}

function resolveDataSource(provenance: readonly CandleProvenance[], latestProvider: string | null): MarketDataSource {
  if (provenance.length === 0) return 'none';
  if (latestProvider === 'synthetic' || latestProvider === 'fixture') return 'synthetic';
  const transports = new Set(provenance.map(p => p.transport));
  if (transports.size > 1) return 'mixed';
  const only = transports.values().next().value;
  return only ?? 'none';
}

function resolveFreshness(latestUpdateAt: number | null, asOf: number, dataSource: MarketDataSource, connection: string): DataFreshness {
  if (dataSource === 'synthetic') return 'simulated';
  if (latestUpdateAt === null) return 'unknown';
  const ageMs = Math.max(0, asOf - latestUpdateAt);
  if (connection === 'live' && ageMs <= 15000) return 'live';
  if (ageMs <= 120000) return 'recent';
  return 'stale';
}

function resolveProvider(provenance: readonly CandleProvenance[]): string | null {
  if (provenance.length === 0) return null;
  const latest = provenance.at(-1)!;
  return latest.provider;
}

function buildRangeIntelligenceSection(range: RangeAnalysis | null): MarketContextRangeSummary | null {
  if (!range) return null;
  const first = range.metrics.firstClose;
  const last = range.metrics.lastClose;
  let absolutePriceChange: RangeMetric;
  if (first.value !== null && last.value !== null) {
    const delta = last.value - first.value;
    absolutePriceChange = Object.freeze({
      value: Number.isFinite(delta) ? delta : null,
      reason: Number.isFinite(delta) ? null : 'numerical-overflow',
    });
  } else {
    absolutePriceChange = Object.freeze({
      value: null,
      reason: range.metrics.return.reason ?? first.reason ?? last.reason ?? 'no-observations',
    });
  }

  return Object.freeze({
    selectedRange: Object.freeze({ ...range.selection }),
    sampledWindow: range.sampledWindow ? Object.freeze({ ...range.sampledWindow }) : null,
    revision: range.revision,
    return: range.metrics.return,
    absolutePriceChange,
    volatility: range.metrics.volatility,
    maximumDrawdown: range.metrics.maximumDrawdown,
    highestPrice: range.metrics.maxHigh,
    lowestPrice: range.metrics.minLow,
    meanClose: range.metrics.meanClose,
    candleCount: Object.freeze({
      total: range.sampling.total,
      used: range.sampling.used,
      excluded: range.sampling.total - range.sampling.used,
    }),
    completeness: Object.freeze({
      schedule: range.quality.schedule,
      eligibleSlots: range.quality.eligibleSlots,
      observedSlots: range.quality.observedSlots,
      authoritativeSlots: range.quality.authoritativeSlots,
      suspectedSlots: range.quality.suspectedSlots,
      unexplainedSlots: range.quality.unexplainedSlots,
    }),
    definitions: Object.freeze({
      return: 'Endpoint return (last eligible closed close / first eligible closed close - 1).',
      absolutePriceChange: 'Endpoint close delta (last eligible closed close - first eligible closed close).',
      volatility: 'Unannualized sample standard deviation of consecutive eligible log-close returns.',
      maximumDrawdown: 'Maximum close-to-running-peak drawdown (1 - close / running peak close).',
      completeness: 'Slot occupancy over eligible elapsed schedule intervals, excluding the forming slot.',
    }),
    warnings: range.warnings,
    analysis: range,
  });
}

/** Builds a bounded, read-only, JSON-safe MarketContext snapshot without exposing raw full-series arrays or credentials. */
export function buildMarketContext(input: MarketContextInput): MarketContext {
  timestamp(input.asOf);
  const latest = input.visibleBars.at(-1) ?? null;
  const openAnnotations = input.integrity.annotations.filter(a => a.kind === 'suspected-gap' || a.kind === 'unexplained-interval').length;
  const recoveredAnnotations = input.integrity.annotations.filter(a => a.kind === 'recovered').length;
  const actions: string[] = [];
  if (input.size === 0) actions.push('load-history');
  if (openAnnotations > 0) actions.push('recover-integrity-gap');
  if (!input.range && input.visibleBars.length > 0) actions.push('select-range');
  if (input.range && (input.range.metrics.volatility.value === null || input.range.metrics.maximumDrawdown.value === null)) actions.push('resolve-range-uncertainty');
  if (!input.viewport.followLive && input.size > 0) actions.push('follow-live');

  const provider = resolveProvider(input.integrity.provenance);
  const latestProvenance = latest ? input.integrity.provenance.find(p => p.time === latest.time) ?? null : null;
  const latestUpdateAt = latestProvenance?.observedAt ?? input.integrity.provenance.at(-1)?.observedAt ?? null;
  const dataSource = resolveDataSource(input.integrity.provenance, provider);
  const freshness = resolveFreshness(latestUpdateAt, input.asOf, dataSource, input.integrity.connection);
  const marketStatus = resolveMarketStatus(input.schedule, input.integrity, input.asOf);
  const selectedRange = input.selectedRange ?? input.range?.selection ?? null;

  return Object.freeze({
    schemaVersion: 1,
    generatedAt: input.asOf,
    symbol: input.symbol,
    timeframe: input.timeframe,
    metadata: Object.freeze({
      schemaVersion: 1,
      generatedAt: input.asOf,
      symbol: input.symbol,
      instrumentName: input.instrument?.name ?? null,
      assetCategory: input.instrument?.assetCategory ?? null,
      exchange: input.instrument?.exchange ?? null,
      currency: input.instrument?.currency ?? null,
      timeframe: input.timeframe,
      timezone: 'UTC',
      provider,
    }),
    marketState: Object.freeze({
      latestPrice: latest ? latest.close : null,
      latestCandle: latest ? Object.freeze({
        time: latest.time,
        open: latest.open,
        high: latest.high,
        low: latest.low,
        close: latest.close,
        volume: latest.volume ?? null,
        provisional: latest.provisional,
        incomplete: latest.incomplete === true,
        source: latest.source,
      }) : null,
      latestUpdateAt,
      freshness,
      connectionStatus: input.integrity.connection,
      marketStatus,
      dataSource,
    }),
    chartContext: Object.freeze({
      visibleRange: Object.freeze({ ...input.viewport.time }),
      selectedRange: selectedRange ? Object.freeze({ ...selectedRange }) : null,
      visibleCandleCount: input.visibleBars.length,
      storedCandleCount: input.size,
      retainedBounds: input.retainedBounds ? Object.freeze({ ...input.retainedBounds }) : null,
      visiblePriceRange: input.viewport.price ? Object.freeze({ ...input.viewport.price }) : null,
      timeframe: input.timeframe,
      followLive: input.viewport.followLive,
      interactionMode: input.interactionMode ?? 'pan',
      inspectedTime: input.inspectedTime ?? null,
      chartType: input.chartType ?? 'candlestick',
      syntheticOhlc: input.syntheticOhlc ?? false,
      activeIndicators: Object.freeze((input.activeIndicators ?? []).map(ind => Object.freeze({ ...ind }))),
      drawingsCount: input.drawingsCount ?? 0,
    }),
    rangeIntelligence: buildRangeIntelligenceSection(input.range),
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
      lastCheckedAt: input.integrity.lastCheckedAt,
      warnings: input.integrity.warnings,
    }),
    range: input.range,
    recentProvenance: Object.freeze(input.integrity.provenance.slice(-5)),
    actions: Object.freeze(actions),
  });
}

export const buildAgentSnapshot = buildMarketContext;
