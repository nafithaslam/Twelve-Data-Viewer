import { ChartState, type CoreConfig } from './chart-state';
import { CandleAggregator, type TickResult } from './candle-aggregator';
import { EventEmitter } from './event-emitter';
import { PriceScale } from './scales';
import { SeriesStore } from './series-store';
import { TimeframeEngine } from './timeframe-engine';
import { type Candle, type PriceEvent, type Range, type Timeframe, positiveInteger, validateCandle, validateTick } from './types';

export interface EngineChange { readonly kind: 'history' | 'tick' | 'viewport' | 'reset'; readonly evicted: number; readonly anchorEvicted: boolean; readonly needsReconciliation: boolean }
export class ChartEngine {
  #state: ChartState;
  #store: SeriesStore;
  #aggregator: CandleAggregator;
  #events = new EventEmitter<Readonly<EngineChange>>();
  #destroyed = false;
  #busy = false;
  constructor(symbol: string, timeframe: Timeframe = '1min', options: Partial<CoreConfig> = {}) {
    const config = { capacity: 10000, correctionBuckets: 32, ticksPerBucket: 4096, pricePadding: 0.05, ...options };
    positiveInteger(config.capacity); positiveInteger(config.correctionBuckets); positiveInteger(config.ticksPerBucket);
    if (!Number.isFinite(config.pricePadding) || config.pricePadding < 0 || config.pricePadding > 1) throw new RangeError('Invalid padding');
    this.#state = new ChartState(symbol, timeframe, config);
    this.#store = new SeriesStore(config.capacity);
    this.#aggregator = new CandleAggregator(timeframe, config.correctionBuckets, config.ticksPerBucket);
  }
  #assert(): void { if (this.#destroyed) throw new Error('Engine destroyed'); if (this.#busy) throw new Error('Reentrant mutation'); }
  #commit(kind: EngineChange['kind'], evicted = 0, needsReconciliation = false): void {
    const frame = this.#state.snapshot().timeframe;
    const anchorEvicted = this.#store.first && this.#store.last ? this.#state.viewport.updateBounds(this.#store.first.time, this.#store.last.time + TimeframeEngine.duration(frame), evicted > 0) : false;
    const view = this.#state.viewport.snapshot();
    this.#state.viewport.setPrice(PriceScale.auto(this.#store.visible(view.time), view.height, this.#state.config.pricePadding).domain);
    this.#busy = true;
    try { this.#events.emit(Object.freeze({ kind, evicted, anchorEvicted, needsReconciliation })); } finally { this.#busy = false; }
  }
  subscribe(listener: (event: Readonly<EngineChange>) => void): () => void { this.#assert(); return this.#events.subscribe(listener); }
  state() { return Object.freeze({ ...this.#state.snapshot(), size: this.#store.size }); }
  visible(): readonly Readonly<Candle>[] { if (this.#destroyed) return Object.freeze([]); return this.#store.visible(this.#state.viewport.snapshot().time); }
  candlesInRange(bounds: Range): readonly Readonly<Candle>[] { return this.#destroyed ? Object.freeze([]) : this.#store.visible(bounds); }
  seriesBounds(): Readonly<Range> | null {
    return this.#store.first && this.#store.last ? Object.freeze({ from: this.#store.first.time, to: this.#store.last.time + TimeframeEngine.duration(this.#state.snapshot().timeframe) }) : null;
  }
  loadHistory(bars: readonly Candle[]): void {
    this.#assert(); this.#validateHistory(bars);
    const evicted = this.#store.load(bars).length;
    this.#aggregator.clear(); this.#commit('history', evicted);
  }
  #validateHistory(bars: readonly Candle[], frame = this.#state.snapshot().timeframe): void {
    const times = new Set<number>();
    for (const bar of bars) {
      validateCandle(bar);
      if (bar.source !== 'history' || bar.provisional || bar.time !== TimeframeEngine.bucket(bar.time, frame) || times.has(bar.time)) throw new RangeError('Expected unique aligned authoritative closed history');
      times.add(bar.time);
    }
  }
  reconcile(bars: readonly Candle[]): void {
    this.#assert(); this.#validateHistory(bars);
    let evicted = 0;
    for (const bar of [...bars].sort((a, b) => a.time - b.time)) {
      evicted += this.#store.upsert(bar).length; this.#aggregator.forget(bar.time);
    }
    this.#commit('history', evicted);
  }
  push(tick: PriceEvent): TickResult {
    this.#assert();
    validateTick(tick);
    const start = TimeframeEngine.bucket(tick.time, this.#state.snapshot().timeframe);
    if (this.#store.at(start)?.source === 'history') { this.#commit('tick', 0, true); return Object.freeze({ status: 'reconcile' }); }
    const result = this.#aggregator.apply(tick);
    const evicted = result.candle ? this.#store.upsert(result.candle).length : 0;
    if (result.status !== 'duplicate') this.#commit('tick', evicted, result.status !== 'updated');
    return result;
  }
  setViewport(value: Range): void { this.#assert(); this.#state.viewport.setTime(value); this.#commit('viewport'); }
  seedProvisional(candle: Candle, observedAt: number): void {
    this.#assert(); validateCandle(candle);
    if (this.#store.at(candle.time)?.source === 'history') return;
    const result = this.#aggregator.seed(candle, observedAt);
    if (result) this.#commit('history', this.#store.upsert(result).length);
  }
  pan(delta: number): void { this.#assert(); this.#state.viewport.pan(delta); this.#commit('viewport'); }
  zoom(x: number, factor: number): void { this.#assert(); this.#state.viewport.zoom(x, factor); this.#commit('viewport'); }
  resize(width: number, height: number): void { this.#assert(); this.#state.viewport.resize(width, height); this.#commit('viewport'); }
  followLive(enabled: boolean): void { this.#assert(); this.#state.viewport.follow(enabled); this.#commit('viewport'); }
  setTimeframe(timeframe: Timeframe, bars: readonly Candle[]): void {
    this.#assert(); TimeframeEngine.duration(timeframe); this.#validateHistory(bars, timeframe);
    const previous = this.#state.snapshot(), next = new ChartState(previous.symbol, timeframe, previous.config);
    next.viewport.resize(previous.viewport.width, previous.viewport.height);
    next.viewport.setTime(previous.viewport.time); next.viewport.follow(previous.viewport.followLive);
    const evicted = this.#store.load(bars).length;
    this.#state = next; this.#aggregator = new CandleAggregator(timeframe, next.config.correctionBuckets, next.config.ticksPerBucket);
    this.#commit('reset', evicted);
  }
  reset(symbol: string, timeframe: Timeframe): void {
    this.#assert(); const state = new ChartState(symbol, timeframe, this.#state.config);
    const size = this.#state.snapshot().viewport; state.viewport.resize(size.width, size.height);
    this.#state = state; this.#store.clear(); this.#aggregator = new CandleAggregator(timeframe, state.config.correctionBuckets, state.config.ticksPerBucket); this.#commit('reset');
  }
  destroy(): void { if (this.#destroyed) return; this.#destroyed = true; this.#events.destroy(); this.#store.clear(); this.#aggregator.clear(); }
}
