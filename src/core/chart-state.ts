import { type Timeframe, positiveInteger } from './types';
import { TimeframeEngine } from './timeframe-engine';
import { ViewportManager, type ViewportSnapshot } from './viewport';
export interface CoreConfig { readonly capacity: number; readonly correctionBuckets: number; readonly ticksPerBucket: number; readonly pricePadding: number }
export class ChartState {
  #symbol: string;
  #timeframe: Timeframe;
  readonly config: Readonly<CoreConfig>;
  readonly viewport = new ViewportManager();
  constructor(symbol: string, timeframe: Timeframe, config: CoreConfig) {
    if (symbol.trim().length === 0 || symbol.length > 128) throw new RangeError('Invalid symbol');
    TimeframeEngine.duration(timeframe);
    positiveInteger(config.capacity); positiveInteger(config.correctionBuckets); positiveInteger(config.ticksPerBucket);
    if (!Number.isFinite(config.pricePadding) || config.pricePadding < 0 || config.pricePadding > 1) throw new RangeError('Invalid padding');
    this.#symbol = symbol; this.#timeframe = timeframe; this.config = Object.freeze({ ...config });
  }
  snapshot(): Readonly<{ symbol: string; timeframe: Timeframe; config: Readonly<CoreConfig>; viewport: ViewportSnapshot }> { return Object.freeze({ symbol: this.#symbol, timeframe: this.#timeframe, config: this.config, viewport: this.viewport.snapshot() }); }
}
