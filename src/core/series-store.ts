import { type Candle, type Range, positiveInteger, validateCandle, range } from './types';

export class SeriesStore {
  #bars: Readonly<Candle>[] = [];
  constructor(readonly capacity = 10000) { positiveInteger(capacity); }
  get size(): number { return this.#bars.length; }
  get first(): Readonly<Candle> | undefined { return this.#bars[0]; }
  get last(): Readonly<Candle> | undefined { return this.#bars.at(-1); }
  #index(time: number): number {
    let lo = 0, hi = this.#bars.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.#bars[mid]!.time < time) lo = mid + 1; else hi = mid; }
    return lo;
  }
  load(candles: readonly Candle[]): readonly Candle[] {
    candles.forEach(validateCandle);
    const sorted = [...candles].sort((a, b) => a.time - b.time);
    for (let i = 1; i < sorted.length; i++) if (sorted[i]!.time === sorted[i - 1]!.time) throw new RangeError('Duplicate historical bucket');
    const evicted = sorted.slice(0, Math.max(0, sorted.length - this.capacity));
    this.#bars = sorted.slice(-this.capacity).map(c => Object.freeze({ ...c }));
    return Object.freeze(evicted.map(c => Object.freeze({ ...c })));
  }
  upsert(candle: Candle): readonly Candle[] {
    validateCandle(candle);
    const i = this.#index(candle.time), copy = Object.freeze({ ...candle });
    if (this.#bars[i]?.time === candle.time) this.#bars[i] = copy;
    else this.#bars.splice(i, 0, copy);
    return Object.freeze(this.#bars.length > this.capacity ? [this.#bars.shift()!] : []);
  }
  at(time: number): Readonly<Candle> | undefined { return this.#bars[this.#index(time)]?.time === time ? this.#bars[this.#index(time)] : undefined; }
  visible(bounds: Range): readonly Readonly<Candle>[] {
    range(bounds);
    return Object.freeze(this.#bars.slice(this.#index(bounds.from), this.#index(bounds.to)));
  }
  snapshot(): readonly Readonly<Candle>[] { return Object.freeze([...this.#bars]); }
  clear(): void { this.#bars = []; }
}
