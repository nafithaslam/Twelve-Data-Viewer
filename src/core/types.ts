/** All timestamps are safe integer Unix milliseconds. Ranges are half-open. */
export type Timeframe = '1min' | '5min' | '15min' | '1h';
export interface Range { readonly from: number; readonly to: number }
export interface Candle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly provisional: boolean;
  readonly source: 'history' | 'live' | 'aggregate';
  readonly incomplete?: boolean;
}
export interface PriceEvent {
  readonly time: number;
  readonly price: number;
  readonly id?: string;
  readonly sequence?: number;
}
export function validateTick(tick: PriceEvent): void {
  timestamp(tick.time);
  if (!Number.isFinite(tick.price) || (tick.sequence !== undefined && !Number.isSafeInteger(tick.sequence)) || (tick.id !== undefined && (tick.id.length === 0 || tick.id.length > 256))) throw new RangeError('Invalid tick');
}
export function timestamp(value: number): void {
  if (!Number.isSafeInteger(value)) throw new RangeError('Expected safe integer Unix milliseconds');
}
export function positiveInteger(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError('Expected positive integer');
}
export function range(value: Range): Readonly<Range> {
  if (!Number.isFinite(value.from) || !Number.isFinite(value.to) || value.to <= value.from || !Number.isFinite(value.to - value.from)) throw new RangeError('Invalid range');
  return Object.freeze({ from: value.from, to: value.to });
}
export function validateCandle(c: Candle): void {
  timestamp(c.time);
  if (![c.open, c.high, c.low, c.close].every(Number.isFinite) || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) || c.low > c.high) throw new RangeError('Invalid OHLC');
  if (c.volume !== undefined && (!Number.isFinite(c.volume) || c.volume < 0)) throw new RangeError('Invalid volume');
  if (typeof c.provisional !== 'boolean' || !['history', 'live', 'aggregate'].includes(c.source)) throw new RangeError('Invalid candle metadata');
  if (c.incomplete !== undefined && typeof c.incomplete !== 'boolean') throw new RangeError('Invalid incomplete flag');
}
