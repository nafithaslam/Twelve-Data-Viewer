import type { Candle } from '../core/types';

export type IndicatorKind = 'sma' | 'ema' | 'bollinger' | 'volume' | 'rsi' | 'macd';
export type IndicatorPane = 'overlay' | 'volume' | 'rsi' | 'macd';

export interface SmaIndicatorConfig {
  readonly id: string;
  readonly kind: 'sma';
  readonly period: number;
  readonly color: string;
  readonly visible: boolean;
}

export interface EmaIndicatorConfig {
  readonly id: string;
  readonly kind: 'ema';
  readonly period: number;
  readonly color: string;
  readonly visible: boolean;
}

export interface BollingerIndicatorConfig {
  readonly id: string;
  readonly kind: 'bollinger';
  readonly period: number;
  readonly stdDev: number;
  readonly color: string;
  readonly visible: boolean;
}

export interface VolumeIndicatorConfig {
  readonly id: string;
  readonly kind: 'volume';
  readonly visible: boolean;
}

export interface RsiIndicatorConfig {
  readonly id: string;
  readonly kind: 'rsi';
  readonly period: number;
  readonly color: string;
  readonly visible: boolean;
}

export interface MacdIndicatorConfig {
  readonly id: string;
  readonly kind: 'macd';
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly signalPeriod: number;
  readonly color: string;
  readonly signalColor: string;
  readonly visible: boolean;
}

export type IndicatorConfig =
  | SmaIndicatorConfig
  | EmaIndicatorConfig
  | BollingerIndicatorConfig
  | VolumeIndicatorConfig
  | RsiIndicatorConfig
  | MacdIndicatorConfig;

export interface IndicatorPoint {
  readonly time: number;
  readonly value: number | null;
  readonly secondary?: number | null;
  readonly tertiary?: number | null;
  readonly up?: boolean;
}

export interface ComputedIndicator {
  readonly config: IndicatorConfig;
  readonly label: string;
  readonly pane: IndicatorPane;
  readonly available: boolean;
  readonly unavailableReason: string | null;
  readonly latestValue: number | null;
  readonly points: readonly IndicatorPoint[];
}

export function defaultIndicatorConfig(kind: IndicatorKind, id?: string): IndicatorConfig {
  switch (kind) {
    case 'sma':
      return Object.freeze({ id: id ?? 'sma-20', kind: 'sma', period: 20, color: '#2469F0', visible: true });
    case 'ema':
      return Object.freeze({ id: id ?? 'ema-9', kind: 'ema', period: 9, color: '#D97706', visible: true });
    case 'bollinger':
      return Object.freeze({ id: id ?? 'bb-20', kind: 'bollinger', period: 20, stdDev: 2, color: '#7C3AED', visible: true });
    case 'volume':
      return Object.freeze({ id: id ?? 'volume', kind: 'volume', visible: true });
    case 'rsi':
      return Object.freeze({ id: id ?? 'rsi-14', kind: 'rsi', period: 14, color: '#0EA5E9', visible: true });
    case 'macd':
      return Object.freeze({ id: id ?? 'macd-12-26-9', kind: 'macd', fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, color: '#2469F0', signalColor: '#F59E0B', visible: true });
  }
}

export function indicatorLabel(config: IndicatorConfig): string {
  switch (config.kind) {
    case 'sma': return `SMA (${config.period})`;
    case 'ema': return `EMA (${config.period})`;
    case 'bollinger': return `BB (${config.period}, ${config.stdDev})`;
    case 'volume': return 'Volume';
    case 'rsi': return `RSI (${config.period})`;
    case 'macd': return `MACD (${config.fastPeriod}, ${config.slowPeriod}, ${config.signalPeriod})`;
  }
}

export function validateIndicatorConfig(config: IndicatorConfig): void {
  if (!config || typeof config.id !== 'string' || !config.id.trim()) throw new RangeError('Invalid indicator id');
  switch (config.kind) {
    case 'sma':
    case 'ema':
    case 'rsi':
      if (!Number.isInteger(config.period) || config.period < 1 || config.period > 500) {
        throw new RangeError('Indicator period must be an integer between 1 and 500');
      }
      break;
    case 'bollinger':
      if (!Number.isInteger(config.period) || config.period < 2 || config.period > 500) {
        throw new RangeError('Bollinger period must be between 2 and 500');
      }
      if (!Number.isFinite(config.stdDev) || config.stdDev <= 0 || config.stdDev > 10) {
        throw new RangeError('Bollinger stdDev must be between 0 and 10');
      }
      break;
    case 'macd':
      if (
        !Number.isInteger(config.fastPeriod) || config.fastPeriod < 1 ||
        !Number.isInteger(config.slowPeriod) || config.slowPeriod <= config.fastPeriod || config.slowPeriod > 500 ||
        !Number.isInteger(config.signalPeriod) || config.signalPeriod < 1 || config.signalPeriod > 200
      ) {
        throw new RangeError('Invalid MACD periods');
      }
      break;
    case 'volume':
      break;
    default:
      throw new RangeError('Unsupported indicator kind');
  }
}

function computeSmaPoints(bars: readonly Candle[], period: number): IndicatorPoint[] {
  const out: IndicatorPoint[] = new Array(bars.length);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i]!.close;
    sum += close;
    if (i >= period) sum -= bars[i - period]!.close;
    const value = i >= period - 1 ? sum / period : null;
    out[i] = Object.freeze({ time: bars[i]!.time, value });
  }
  return out;
}

function computeEmaValues(values: readonly (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let ema: number | null = null;
  let seedSum = 0;
  let validCount = 0;

  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v === null || !Number.isFinite(v)) continue;
    if (ema === null) {
      seedSum += v;
      validCount++;
      if (validCount === period) {
        ema = seedSum / period;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

function computeBollingerPoints(bars: readonly Candle[], period: number, stdDev: number): IndicatorPoint[] {
  const out: IndicatorPoint[] = new Array(bars.length);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i]!.close;
    sum += close;
    if (i >= period) sum -= bars[i - period]!.close;
    if (i < period - 1) {
      out[i] = Object.freeze({ time: bars[i]!.time, value: null, secondary: null, tertiary: null });
      continue;
    }
    const mid = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = bars[j]!.close - mid;
      sq += diff * diff;
    }
    const sd = Math.sqrt(sq / period);
    out[i] = Object.freeze({
      time: bars[i]!.time,
      value: mid,
      secondary: mid + stdDev * sd,
      tertiary: mid - stdDev * sd,
    });
  }
  return out;
}

function computeRsiPoints(bars: readonly Candle[], period: number): IndicatorPoint[] {
  const out: IndicatorPoint[] = new Array(bars.length);
  if (bars.length === 0) return out;
  out[0] = Object.freeze({ time: bars[0]!.time, value: null });
  let gainSum = 0;
  let lossSum = 0;
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i < bars.length; i++) {
    const change = bars[i]!.close - bars[i - 1]!.close;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    if (i <= period) {
      gainSum += gain;
      lossSum += loss;
      if (i < period) {
        out[i] = Object.freeze({ time: bars[i]!.time, value: null });
      } else {
        avgGain = gainSum / period;
        avgLoss = lossSum / period;
        const rsi = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
        out[i] = Object.freeze({ time: bars[i]!.time, value: rsi });
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rsi = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
      out[i] = Object.freeze({ time: bars[i]!.time, value: rsi });
    }
  }
  return out;
}

function computeMacdPoints(bars: readonly Candle[], fastPeriod: number, slowPeriod: number, signalPeriod: number): IndicatorPoint[] {
  const closes = bars.map(b => b.close);
  const fast = computeEmaValues(closes, fastPeriod);
  const slow = computeEmaValues(closes, slowPeriod);
  const macdLine = closes.map((_, i) => (fast[i] !== null && slow[i] !== null ? fast[i]! - slow[i]! : null));
  const signalLine = computeEmaValues(macdLine, signalPeriod);

  return bars.map((bar, i) => {
    const macd = macdLine[i] ?? null;
    const signal = signalLine[i] ?? null;
    const histogram = macd !== null && signal !== null ? macd - signal : null;
    return Object.freeze({ time: bar.time, value: macd, secondary: signal, tertiary: histogram });
  });
}

function latestNonNull(points: readonly IndicatorPoint[]): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i]!.value !== null) return points[i]!.value;
  }
  return null;
}

/**
 * Computes deterministic technical indicators chronologically with zero look-ahead bias.
 * Insufficient history yields null values rather than fabricated early series points.
 */
export function computeIndicator(bars: readonly Candle[], config: IndicatorConfig): ComputedIndicator {
  validateIndicatorConfig(config);
  const label = indicatorLabel(config);

  if (config.kind === 'volume') {
    let hasVolume = false;
    const points = bars.map(bar => {
      const valid = typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume >= 0;
      if (valid) hasVolume = true;
      return Object.freeze({ time: bar.time, value: valid ? bar.volume! : null, up: bar.close >= bar.open });
    });
    return Object.freeze({
      config,
      label,
      pane: 'volume',
      available: hasVolume,
      unavailableReason: hasVolume ? null : 'Volume unavailable for current feed',
      latestValue: hasVolume ? latestNonNull(points) : null,
      points: Object.freeze(points),
    });
  }

  let points: IndicatorPoint[];
  let pane: IndicatorPane = 'overlay';
  let minRequired = 1;

  if (config.kind === 'sma') {
    minRequired = config.period;
    points = computeSmaPoints(bars, config.period);
  } else if (config.kind === 'ema') {
    minRequired = config.period;
    const values = computeEmaValues(bars.map(b => b.close), config.period);
    points = bars.map((b, i) => Object.freeze({ time: b.time, value: values[i] ?? null }));
  } else if (config.kind === 'bollinger') {
    minRequired = config.period;
    points = computeBollingerPoints(bars, config.period, config.stdDev);
  } else if (config.kind === 'rsi') {
    pane = 'rsi';
    minRequired = config.period + 1;
    points = computeRsiPoints(bars, config.period);
  } else {
    pane = 'macd';
    minRequired = config.slowPeriod + config.signalPeriod - 1;
    points = computeMacdPoints(bars, config.fastPeriod, config.slowPeriod, config.signalPeriod);
  }

  const latestValue = latestNonNull(points);
  const available = latestValue !== null;
  return Object.freeze({
    config,
    label,
    pane,
    available,
    unavailableReason: available ? null : `Requires at least ${minRequired} bars`,
    latestValue,
    points: Object.freeze(points),
  });
}

export function computeIndicators(bars: readonly Candle[], configs: readonly IndicatorConfig[]): readonly ComputedIndicator[] {
  return Object.freeze(configs.filter(cfg => cfg.visible).map(cfg => computeIndicator(bars, cfg)));
}
