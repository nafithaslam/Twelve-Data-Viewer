import { type Candle, type PriceEvent, type Timeframe, positiveInteger, validateTick, validateCandle, timestamp } from './types';
import { TimeframeEngine } from './timeframe-engine';

export type TickResult = Readonly<{ status: 'updated' | 'duplicate' | 'ambiguous' | 'reconcile'; candle?: Candle }>;
/** Bounded event evidence. No volume is inferred from price ticks. */
export class CandleAggregator {
  #buckets = new Map<number, PriceEvent[]>();
  #seeds = new Map<number, Readonly<{ candle: Candle; observedAt: number }>>();
  #ids = new Map<string, PriceEvent>();
  #latest = -Infinity;
  constructor(readonly timeframe: Timeframe, readonly bucketLimit = 32, readonly ticksPerBucket = 4096) {
    TimeframeEngine.duration(timeframe); positiveInteger(bucketLimit); positiveInteger(ticksPerBucket);
  }
  apply(tick: PriceEvent): TickResult {
    validateTick(tick);
    const start = TimeframeEngine.bucket(tick.time, this.timeframe), duration = TimeframeEngine.duration(this.timeframe);
    if (start < this.#latest - (this.bucketLimit - 1) * duration) return Object.freeze({ status: 'reconcile' });
    if (tick.id !== undefined) {
      const prior = this.#ids.get(tick.id);
      if (prior) {
        if (prior.time === tick.time && prior.price === tick.price && prior.sequence === tick.sequence) return Object.freeze({ status: 'duplicate' });
        return Object.freeze({ status: 'ambiguous' });
      }
    }
    const events = this.#buckets.get(start) ?? [];
    for (const prior of events) {
      const identical = prior.time === tick.time && prior.price === tick.price && prior.sequence === tick.sequence && prior.id === tick.id;
      if (identical) return Object.freeze({ status: 'duplicate' });
      if ((tick.id !== undefined && prior.id === tick.id) || (prior.time === tick.time && (prior.sequence === undefined || tick.sequence === undefined || prior.sequence === tick.sequence))) return Object.freeze({ status: 'ambiguous' });
    }
    if (events.length >= this.ticksPerBucket) return Object.freeze({ status: 'reconcile' });
    const frozen = Object.freeze({ ...tick });
    events.push(frozen);
    events.sort((a, b) => a.time - b.time || (a.sequence ?? 0) - (b.sequence ?? 0));
    if (frozen.id !== undefined) this.#ids.set(frozen.id, frozen);
    this.#latest = Math.max(this.#latest, start);
    this.#buckets.set(start, events);
    this.#prune();
    return Object.freeze({ status: 'updated', candle: this.#candle(start, events) });
  }
  #candle(start: number, events: readonly PriceEvent[]): Candle {
    const seed = this.#seeds.get(start);
    let high = seed?.candle.high ?? -Infinity, low = seed?.candle.low ?? Infinity;
    for (const event of events) { high = Math.max(high, event.price); low = Math.min(low, event.price); }
    const last = events.at(-1);
    return Object.freeze({ time: start, open: seed?.candle.open ?? events[0]!.price, close: last && (!seed || last.time > seed.observedAt) ? last.price : seed!.candle.close, high, low, provisional: true, source: 'live', ...(seed ? { incomplete: true } : {}) });
  }
  seed(candle: Candle, observedAt: number): Candle | null {
    validateCandle(candle); timestamp(observedAt);
    const duration = TimeframeEngine.duration(this.timeframe);
    if (!candle.provisional || candle.time !== TimeframeEngine.bucket(observedAt, this.timeframe)) throw new RangeError('Invalid forming snapshot');
    if (candle.time < this.#latest - (this.bucketLimit - 1) * duration) return null;
    this.#latest = Math.max(this.#latest, candle.time);
    this.#seeds.set(candle.time, Object.freeze({ candle: Object.freeze({ ...candle }), observedAt }));
    if (!this.#buckets.has(candle.time)) this.#buckets.set(candle.time, []);
    this.#prune();
    return this.#candle(candle.time, this.#buckets.get(candle.time)!);
  }
  #prune(): void {
    const oldest = this.#latest - (this.bucketLimit - 1) * TimeframeEngine.duration(this.timeframe);
    for (const [time, events] of this.#buckets) {
      if (time < oldest) {
        for (const event of events) if (event.id !== undefined) this.#ids.delete(event.id);
        this.#buckets.delete(time);
      }
    }
    for (const time of this.#seeds.keys()) if (time < oldest) this.#seeds.delete(time);
  }
  forget(time: number): void {
    const events = this.#buckets.get(time);
    if (events) for (const event of events) if (event.id !== undefined) this.#ids.delete(event.id);
    this.#buckets.delete(time); this.#seeds.delete(time);
  }
  get retainedTicks(): number { let size = 0; for (const events of this.#buckets.values()) size += events.length; return size; }
  clear(): void { this.#buckets.clear(); this.#seeds.clear(); this.#ids.clear(); this.#latest = -Infinity; }
}
