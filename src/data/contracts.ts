import type { Candle, PriceEvent, Timeframe } from '../core/types';

export interface HistoryRequest { readonly symbol: string; readonly timeframe: Timeframe; readonly outputsize: number; readonly from?: number; readonly to?: number }
export interface HistoryBatch {
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly closed: readonly Candle[];
  readonly forming: Candle | null;
  readonly observedAt: number;
  readonly windowLimited: boolean;
}
export type StreamState = 'connecting' | 'subscribed' | 'live' | 'reconnecting' | 'error';
export type GatewayMessage =
  | Readonly<{ type: 'tick'; symbol: string; tick: PriceEvent }>
  | Readonly<{ type: 'status'; symbol: string; state: StreamState; reason?: string }>
  | Readonly<{ type: 'heartbeat' }>;
export class DataError extends Error {
  constructor(readonly code: number, readonly retryAfter = 0) { super(`Market data request failed (${code})`); this.name = 'DataError'; }
}
