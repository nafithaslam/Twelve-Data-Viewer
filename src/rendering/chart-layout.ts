import type { Candle, Range } from '../core/types';

export interface ChartLayout {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly plotWidth: number;
  readonly plotHeight: number;
  readonly mainPlotHeight: number;
  readonly oscTop: number | null;
  readonly oscHeight: number;
}

export function chartLayout(width: number, height: number, hasOscillator = false): Readonly<ChartLayout> {
  if (![width, height].every(n => Number.isFinite(n) && n >= 0)) throw new RangeError('Invalid layout');
  const left = Math.min(16, width);
  const top = Math.min(42, height);
  const plotWidth = Math.max(0, width - left - 94);
  const plotHeight = Math.max(0, height - top - 34);
  const oscActive = hasOscillator && plotHeight >= 150;
  const oscHeight = oscActive ? Math.round(Math.min(116, Math.max(68, plotHeight * 0.25))) : 0;
  const gap = oscActive ? 14 : 0;
  const mainPlotHeight = Math.max(0, plotHeight - oscHeight - gap);
  const oscTop = oscActive ? top + mainPlotHeight + gap : null;
  return Object.freeze({ width, height, left, top, plotWidth, plotHeight, mainPlotHeight, oscTop, oscHeight });
}

export function alignStroke(position: number, ratio: number): number { return (Math.floor(position * ratio) + 0.5) / ratio; }

export function priceLabel(price: number): string {
  if (price !== 0 && (Math.abs(price) >= 1e9 || Math.abs(price) < 0.0001)) return price.toExponential(3);
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(price) < 1 ? 6 : 2 }).format(price);
}

export function utcLabel(time: number, full = false): string {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return 'Time unavailable';
  return full ? date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : date.toISOString().slice(11, 16);
}

export function priceTicks(bounds: Range, count: number): readonly number[] {
  const span = bounds.to - bounds.from;
  if (!Number.isFinite(span) || span <= 0 || count < 2) return [];
  const raw = span / count, magnitude = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / magnitude;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * magnitude;
  if (!Number.isFinite(step) || step <= 0) return [];
  const result: number[] = [];
  const first = Math.ceil(bounds.from / step) * step;
  for (let i = 0; i < 64; i++) { const value = first + i * step; if (value > bounds.to || !Number.isFinite(value)) break; result.push(value); }
  return result;
}

export function timeTicks(bounds: Range, count: number): readonly { readonly time: number; readonly label: string }[] {
  const span = bounds.to - bounds.from;
  if (!Number.isFinite(span) || span <= 0 || count < 1) return [];
  const steps = [1000, 5000, 15000, 30000, 60000, 300000, 900000, 1800000, 3600000, 10800000, 21600000, 43200000, 86400000];
  const step = steps.find(value => value >= span / count) ?? Math.ceil(span / count / 86400000) * 86400000;
  const first = Math.ceil(bounds.from / step) * step;
  const result: { readonly time: number; readonly label: string }[] = [];
  for (let i = 0; i < 32; i++) {
    const time = first + i * step;
    if (time > bounds.to || !Number.isFinite(time)) break;
    const date = new Date(time);
    if (!Number.isFinite(date.getTime())) { result.push({ time, label: 'Time unavailable' }); continue; }
    const iso = date.toISOString();
    result.push({ time, label: span >= 86400000 ? iso.slice(5, 10) + ' ' + iso.slice(11, 16) : iso.slice(11, step < 60000 ? 19 : 16) });
  }
  return result;
}

/** Nearest slot center. Never invent a candle in a gap. */
export function nearestCandle(bars: readonly Candle[], time: number, duration: number): Candle | undefined {
  let lo = 0, hi = bars.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (bars[mid]!.time + duration / 2 < time) lo = mid + 1; else hi = mid; }
  const a = bars[lo - 1], b = bars[lo];
  const nearest = a && b ? (Math.abs(time - a.time - duration / 2) <= Math.abs(time - b.time - duration / 2) ? a : b) : a ?? b;
  return nearest && Math.abs(time - nearest.time - duration / 2) <= duration / 2 ? nearest : undefined;
}
