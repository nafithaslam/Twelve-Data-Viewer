import { type Candle, type Range, range } from './types';

export class TimeScale {
  readonly domain: Readonly<Range> | null;
  constructor(domain: Range | null, readonly width: number) {
    if (!Number.isFinite(width) || width < 0) throw new RangeError('Invalid width');
    this.domain = domain === null ? null : range(domain);
  }
  toX(time: number): number | null { return this.domain && this.width > 0 && Number.isFinite(time) ? (time - this.domain.from) / (this.domain.to - this.domain.from) * this.width : null; }
  toTime(x: number): number | null { return this.domain && this.width > 0 && Number.isFinite(x) ? this.domain.from + x / this.width * (this.domain.to - this.domain.from) : null; }
  zoom(x: number, factor: number): Readonly<Range> | null {
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Invalid zoom');
    const anchor = this.toTime(x);
    if (anchor === null || this.domain === null) return null;
    return range({ from: anchor + (this.domain.from - anchor) * factor, to: anchor + (this.domain.to - anchor) * factor });
  }
}
export class PriceScale {
  readonly domain: Readonly<Range> | null;
  constructor(domain: Range | null, readonly height: number) {
    if (!Number.isFinite(height) || height < 0) throw new RangeError('Invalid height');
    this.domain = domain === null ? null : range(domain);
  }
  static auto(bars: readonly Candle[], height: number, padding = 0.05): PriceScale {
    if (!Number.isFinite(padding) || padding < 0 || padding > 1) throw new RangeError('Invalid padding');
    if (bars.length === 0) return new PriceScale(null, height);
    let low = Infinity, high = -Infinity;
    for (const bar of bars) { low = Math.min(low, bar.low); high = Math.max(high, bar.high); }
    const span = high - low;
    if (!Number.isFinite(span)) return new PriceScale(null, height);
    const pad = span === 0 ? Math.max(Math.abs(low) * 0.01, 0.01) : span * padding;
    const from = Math.max(-Number.MAX_VALUE, low - pad), to = Math.min(Number.MAX_VALUE, high + pad);
    if (!Number.isFinite(to - from) || to <= from) return new PriceScale(null, height);
    return new PriceScale({ from, to }, height);
  }
  toY(price: number): number | null { return this.domain && this.height > 0 && Number.isFinite(price) ? (this.domain.to - price) / (this.domain.to - this.domain.from) * this.height : null; }
  toPrice(y: number): number | null { return this.domain && this.height > 0 && Number.isFinite(y) ? this.domain.to - y / this.height * (this.domain.to - this.domain.from) : null; }
}
