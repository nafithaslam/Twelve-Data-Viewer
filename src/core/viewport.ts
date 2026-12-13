import { type Range, range } from './types';
import { TimeScale } from './scales';

export interface ViewportSnapshot {
  readonly time: Readonly<Range>;
  readonly price: Readonly<Range> | null;
  readonly width: number;
  readonly height: number;
  readonly followLive: boolean;
}
export class ViewportManager {
  #time: Readonly<Range>;
  #price: Readonly<Range> | null = null;
  #width = 0;
  #height = 0;
  #follow = true;
  constructor(initial: Range = { from: 0, to: 600000 }) { this.#time = range(initial); }
  snapshot(): ViewportSnapshot { return Object.freeze({ time: this.#time, price: this.#price, width: this.#width, height: this.#height, followLive: this.#follow }); }
  setTime(value: Range): void { this.#time = range(value); this.#follow = false; }
  setPrice(value: Range | null): void { this.#price = value === null ? null : range(value); }
  resize(width: number, height: number): void {
    if (![width, height].every(n => Number.isFinite(n) && n >= 0)) throw new RangeError('Invalid size');
    this.#width = width; this.#height = height;
  }
  pan(delta: number): void {
    if (!Number.isFinite(delta)) throw new RangeError('Invalid pan');
    this.setTime({ from: this.#time.from + delta, to: this.#time.to + delta });
  }
  zoom(x: number, factor: number): void {
    const result = new TimeScale(this.#time, this.#width).zoom(x, factor);
    if (result) this.setTime(result);
  }
  follow(enabled: boolean): void { this.#follow = enabled; }
  updateBounds(first: number, end: number, evicted: boolean): boolean {
    const span = this.#time.to - this.#time.from;
    if (this.#follow) this.#time = range({ from: end - span, to: end });
    else if (evicted && this.#time.from < first) { this.#time = range({ from: first, to: first + span }); return true; }
    return false;
  }
}
