import { TimeframeEngine } from '../core/timeframe-engine';
import { timestamp, validateCandle, type Candle, type PriceEvent } from '../core/types';
import { DataError, type HistoryBatch, type HistoryRequest } from './contracts';

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new DataError(502);
  return value as Record<string, unknown>;
}
function numeric(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && value.trim() === '')) throw new DataError(502);
  if (typeof value === 'string' && !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim())) throw new DataError(502);
  const result = Number(value);
  if (!Number.isFinite(result)) throw new DataError(502);
  return result;
}
export function utcTimestamp(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) throw new DataError(502);
  const result = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(result) || new Date(result).toISOString().slice(0, 19).replace('T', ' ') !== value) throw new DataError(502);
  return result;
}
export function normalizeHistory(value: unknown, request: HistoryRequest, observedAt: number, closedBefore = observedAt): HistoryBatch {
  timestamp(observedAt);
  const body = record(value);
  if (body.status !== 'ok') throw new DataError(typeof body.code === 'number' ? body.code : 502);
  if (!Array.isArray(body.values) || body.values.length > request.outputsize) throw new DataError(502);
  if (body.meta !== undefined) {
    const meta = record(body.meta);
    if ((meta.symbol !== undefined && meta.symbol !== request.symbol) || (meta.interval !== undefined && meta.interval !== request.timeframe)) throw new DataError(502);
  }
  const duration = TimeframeEngine.duration(request.timeframe), current = TimeframeEngine.bucket(observedAt, request.timeframe);
  const unique = new Map<number, Candle>();
  for (const raw of body.values) {
    const row = record(raw), time = utcTimestamp(row.datetime);
    if (time !== TimeframeEngine.bucket(time, request.timeframe) || time > current) throw new DataError(502);
    if ((request.from !== undefined && time < request.from) || (request.to !== undefined && time >= request.to)) throw new DataError(502);
    const candle: Candle = Object.freeze({ time, open: numeric(row.open), high: numeric(row.high), low: numeric(row.low), close: numeric(row.close), ...(row.volume === undefined || row.volume === null ? {} : { volume: numeric(row.volume) }), provisional: time === current, source: 'history' });
    try { validateCandle(candle); } catch { throw new DataError(502); }
    const previous = unique.get(time);
    if (previous && JSON.stringify(previous) !== JSON.stringify(candle)) throw new DataError(502);
    unique.set(time, candle);
  }
  const sorted = [...unique.values()].sort((a, b) => a.time - b.time);
  const closed = sorted.filter(c => c.time + duration <= closedBefore);
  return Object.freeze({ symbol: request.symbol, timeframe: request.timeframe, closed: Object.freeze(closed), forming: sorted.find(c => c.provisional) ?? null, observedAt, windowLimited: sorted.some(c => !c.provisional && c.time + duration > closedBefore) || (request.from !== undefined && ((request.to ?? current) - request.from) / duration > request.outputsize) });
}
export function normalizePrice(value: unknown): Readonly<{ symbol: string; tick: PriceEvent }> {
  const body = record(value);
  if (body.event !== 'price' || typeof body.symbol !== 'string' || body.symbol.length > 128) throw new DataError(502);
  const seconds = body.timestamp;
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 1e11) throw new DataError(502);
  const tick = Object.freeze({ time: seconds * 1000, price: numeric(body.price) });
  timestamp(tick.time);
  return Object.freeze({ symbol: body.symbol, tick });
}
/** Validate gateway data again before allowing it into a chart. */
export function validateBatch(value: unknown, request: HistoryRequest): HistoryBatch {
  const body = record(value);
  if (body.symbol !== request.symbol || body.timeframe !== request.timeframe || !Array.isArray(body.closed) || body.closed.length > 5000 || typeof body.observedAt !== 'number' || typeof body.windowLimited !== 'boolean') throw new DataError(502);
  timestamp(body.observedAt);
  const observedAt = body.observedAt;
  const duration = TimeframeEngine.duration(request.timeframe), times = new Set<number>();
  const validate = (raw: unknown, provisional: boolean): Candle => {
    const c = record(raw) as unknown as Candle;
    validateCandle(c);
    if (c.provisional !== provisional || c.source !== 'history' || c.time % duration !== 0 || times.has(c.time) || c.time > observedAt) throw new DataError(502);
    if ((request.from !== undefined && c.time < request.from) || (request.to !== undefined && c.time >= request.to)) throw new DataError(502);
    if (!provisional && c.time + duration > (body.observedAt as number)) throw new DataError(502);
    if (provisional && c.time !== TimeframeEngine.bucket(body.observedAt as number, request.timeframe)) throw new DataError(502);
    times.add(c.time); return Object.freeze({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, source: c.source, provisional: c.provisional, ...(c.volume === undefined ? {} : { volume: c.volume }) });
  };
  const closed = body.closed.map(c => validate(c, false)).sort((a, b) => a.time - b.time);
  return Object.freeze({ symbol: request.symbol, timeframe: request.timeframe, closed: Object.freeze(closed), forming: body.forming === null ? null : validate(body.forming, true), observedAt: body.observedAt, windowLimited: body.windowLimited });
}
