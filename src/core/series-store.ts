import { type Candle, type Range, positiveInteger, validateCandle, range } from './types';

export class SeriesStore {
  #bars: Readonly<Candle>[] = [];
  #head = 0;
  constructor(readonly capacity = 10000) { positiveInteger(capacity); }
  get size(): number { return this.#bars.length - this.#head; }
  get first(): Readonly<Candle> | undefined { return this.#head < this.#bars.length ? this.#bars[this.#head] : undefined; }
  get last(): Readonly<Candle> | undefined { return this.#head < this.#bars.length ? this.#bars.at(-1) : undefined; }
  #index(time: number): number {
    let lo = this.#head, hi = this.#bars.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.#bars[mid]!.time < time) lo = mid + 1; else hi = mid; }
    return lo;
  }
  #compact(): void {
    if (this.#head > 0 && this.#head >= 256 && this.#head * 2 >= this.#bars.length) {
      this.#bars = this.#bars.slice(this.#head);
      this.#head = 0;
    }
  }
  load(candles: readonly Candle[]): readonly Candle[] {
    candles.forEach(validateCandle);
    const sorted = [...candles].sort((a, b) => a.time - b.time);
    for (let i = 1; i < sorted.length; i++) if (sorted[i]!.time === sorted[i - 1]!.time) throw new RangeError('Duplicate historical bucket');
    const evicted = sorted.slice(0, Math.max(0, sorted.length - this.capacity));
    this.#bars = sorted.slice(-this.capacity).map(c => Object.freeze({ ...c }));
    this.#head = 0;
    return Object.freeze(evicted.map(c => Object.freeze({ ...c })));
  }
  upsert(candle: Candle): readonly Candle[] {
    validateCandle(candle);
    const copy = Object.freeze({ ...candle });
    const last = this.last;
    if (!last || candle.time > last.time) {
      this.#bars.push(copy);
    } else if (candle.time === last.time) {
      this.#bars[this.#bars.length - 1] = copy;
      return Object.freeze([]);
    } else {
      const i = this.#index(candle.time);
      if (this.#bars[i]?.time === candle.time) {
        this.#bars[i] = copy;
        return Object.freeze([]);
      }
      this.#bars.splice(i, 0, copy);
    }
    if (this.size > this.capacity) {
      const evicted = this.#bars[this.#head++]!;
      this.#compact();
      return Object.freeze([evicted]);
    }
    return Object.freeze([]);
  }
  at(time: number): Readonly<Candle> | undefined {
    const i = this.#index(time);
    return this.#bars[i]?.time === time ? this.#bars[i] : undefined;
  }
  visible(bounds: Range): readonly Readonly<Candle>[] {
    range(bounds);
    return Object.freeze(this.#bars.slice(this.#index(bounds.from), this.#index(bounds.to)));
  }
  snapshot(): readonly Readonly<Candle>[] { return Object.freeze(this.#bars.slice(this.#head)); }
  clear(): void { this.#bars = []; this.#head = 0; }
}
