import { DataError, type HistoryRequest, type HistoryBatch } from '../src/data/contracts';
import { normalizeHistory } from '../src/data/normalization';

export interface RestResourceMetrics {
  readonly budget: number;
  readonly usedInWindow: number;
  readonly remainingBudget: number;
  readonly activeRequests: number;
  readonly cooldownUntil: number | null;
  readonly totalRequests: number;
  readonly totalRateLimited: number;
}
export class TwelveDataRest {
  #requests: number[] = [];
  #cooldown = 0;
  #active = new Set<AbortController>();
  #destroyed = false;
  #totalRequests = 0;
  #totalRateLimited = 0;
  constructor(private readonly key: string, private readonly budget = 8, private readonly fetcher: typeof fetch = fetch, private readonly now: () => number = Date.now) {
    if (!key || !Number.isSafeInteger(budget) || budget < 1) throw new Error('Invalid backend configuration');
  }
  metrics(): RestResourceMetrics {
    const started = this.now();
    this.#requests = this.#requests.filter(t => started - t < 60000);
    return Object.freeze({
      budget: this.budget,
      usedInWindow: this.#requests.length,
      remainingBudget: Math.max(0, this.budget - this.#requests.length),
      activeRequests: this.#active.size,
      cooldownUntil: this.#cooldown > started ? this.#cooldown : null,
      totalRequests: this.#totalRequests,
      totalRateLimited: this.#totalRateLimited,
    });
  }
  async history(request: HistoryRequest, signal?: AbortSignal): Promise<HistoryBatch> {
    if (this.#destroyed) throw new DataError(503);
    if (this.#active.size >= 8) throw new DataError(503, 2);
    const started = this.now();
    this.#requests = this.#requests.filter(t => started - t < 60000);
    const until = Math.max(this.#cooldown, this.#requests.length >= this.budget ? this.#requests[0]! + 60000 : 0);
    if (started < until) { this.#totalRateLimited++; throw new DataError(429, Math.ceil((until - started) / 1000)); }
    this.#requests.push(started);
    this.#totalRequests++;
    const controller = new AbortController(); this.#active.add(controller);
    const abort = (): void => controller.abort();
    signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timeout = setTimeout(abort, 15000);
    try {
      const url = new URL('https://api.twelvedata.com/time_series');
      url.search = new URLSearchParams({ symbol: request.symbol, interval: request.timeframe, outputsize: String(request.outputsize), timezone: 'UTC', order: 'desc' }).toString();
      if (request.from !== undefined) url.searchParams.set('start_date', new Date(request.from).toISOString().slice(0, 19));
      if (request.to !== undefined) url.searchParams.set('end_date', new Date(request.to - 1).toISOString().slice(0, 19));
      const response = await this.fetcher(url, { headers: { Authorization: `apikey ${this.key}` }, signal: controller.signal });
      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        const seconds = header && Number.isFinite(Number(header)) ? Number(header) : header ? (Date.parse(header) - this.now()) / 1000 : 60;
        const delay = Math.max(1, Math.min(3600, Number.isFinite(seconds) ? seconds : 60));
        this.#cooldown = this.now() + delay * 1000; this.#totalRateLimited++; await response.body?.cancel(); throw new DataError(429, Math.ceil(delay));
      }
      if (!response.ok) { await response.body?.cancel(); throw new DataError(response.status); }
      // Limit the decoded response rather than trusting a provider Content-Length.
      const reader = response.body?.getReader(); if (!reader) throw new DataError(502);
      const chunks: Uint8Array[] = []; let length = 0;
      while (true) { const next = await reader.read(); if (next.done) break; length += next.value.length; if (length > 4000000) { await reader.cancel(); throw new DataError(502); } chunks.push(next.value); }
      const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const batch = normalizeHistory(JSON.parse(new TextDecoder().decode(bytes)) as unknown, request, this.now(), started);
      return batch;
    } catch (error) {
      if (error instanceof DataError) { if (error.code === 429 && error.retryAfter === 0) { this.#cooldown = this.now() + 60000; throw new DataError(429, 60); } throw error; }
      throw new DataError(controller.signal.aborted ? 504 : 502);
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); this.#active.delete(controller); }
  }
  destroy(): void { this.#destroyed = true; for (const controller of this.#active) controller.abort(); this.#active.clear(); this.#requests = []; }
}
