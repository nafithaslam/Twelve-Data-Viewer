import type { Candle } from '../core/types';

export type ChartType =
  | 'candlestick'
  | 'hollow'
  | 'ohlc'
  | 'line'
  | 'area'
  | 'baseline'
  | 'heikin-ashi';

export interface ChartTypeDescriptor {
  readonly id: ChartType;
  readonly label: string;
  readonly shortLabel: string;
  readonly synthetic: boolean;
}

const CHART_TYPE_LIST: readonly ChartTypeDescriptor[] = Object.freeze([
  Object.freeze({ id: 'candlestick', label: 'Candles', shortLabel: 'Candles', synthetic: false }),
  Object.freeze({ id: 'hollow', label: 'Hollow candles', shortLabel: 'Hollow', synthetic: false }),
  Object.freeze({ id: 'ohlc', label: 'OHLC bars', shortLabel: 'OHLC', synthetic: false }),
  Object.freeze({ id: 'line', label: 'Line', shortLabel: 'Line', synthetic: false }),
  Object.freeze({ id: 'area', label: 'Area', shortLabel: 'Area', synthetic: false }),
  Object.freeze({ id: 'baseline', label: 'Baseline', shortLabel: 'Baseline', synthetic: false }),
  Object.freeze({ id: 'heikin-ashi', label: 'Heikin-Ashi (Synthetic OHLC)', shortLabel: 'Heikin-Ashi', synthetic: true }),
]);

export function listChartTypes(): readonly ChartTypeDescriptor[] {
  return CHART_TYPE_LIST;
}

export const VALID_CHART_TYPES: ReadonlySet<ChartType> = new Set(CHART_TYPE_LIST.map(item => item.id));

export function isValidChartType(value: string): value is ChartType {
  return VALID_CHART_TYPES.has(value as ChartType);
}

export function isSyntheticChartType(type: ChartType): boolean {
  return type === 'heikin-ashi';
}

export interface TransformedSeries {
  readonly bars: readonly Candle[];
  readonly synthetic: boolean;
}

/**
 * Computes derived candle presentations without mutating underlying market storage.
 * Heikin-Ashi values are flagged synthetic so consumers distinguish smoothed OHLC from raw market bars.
 */
export function transformBars(bars: readonly Candle[], chartType: ChartType): TransformedSeries {
  if (chartType !== 'heikin-ashi' || bars.length === 0) {
    return Object.freeze({ bars, synthetic: false });
  }
  const derived: Candle[] = new Array(bars.length);
  let prevOpen = (bars[0]!.open + bars[0]!.close) / 2;
  let prevClose = (bars[0]!.open + bars[0]!.high + bars[0]!.low + bars[0]!.close) / 4;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    const haClose = (bar.open + bar.high + bar.low + bar.close) / 4;
    const haOpen = i === 0 ? prevOpen : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(bar.high, haOpen, haClose);
    const haLow = Math.min(bar.low, haOpen, haClose);
    derived[i] = Object.freeze({
      time: bar.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
      ...(bar.volume === undefined ? {} : { volume: bar.volume }),
      provisional: bar.provisional,
      source: bar.source,
      ...(bar.incomplete === undefined ? {} : { incomplete: bar.incomplete }),
    });
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return Object.freeze({ bars: Object.freeze(derived), synthetic: true });
}
