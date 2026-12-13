import type { ChartEngine } from '../core/chart-engine';
import { EventEmitter } from '../core/event-emitter';
import { TimeframeEngine } from '../core/timeframe-engine';
import { range, validateTick, type Candle, type PriceEvent, type Range, type Timeframe } from '../core/types';
import { DataError, type HistoryBatch, type HistoryRequest } from './contracts';
import { record, validateBatch } from './normalization';

type DataTarget = Pick<ChartEngine, 'state' | 'setTimeframe' | 'reconcile' | 'seedProvisional' | 'push' | 'subscribe'>;
export interface DataSessionState {
  readonly phase: 'idle' | 'loading' | 'connecting' | 'subscribed' | 'live' | 'reconnecting' | 'recovering' | 'error' | 'stopped';
  readonly recovery: 'none' | 'pending' | 'recovered' | 'partial' | 'failed';
  readonly code: number | null;
  readonly reason: string | null;
  readonly lastRepair: number | null;
  readonly droppedTicks: number;
}
export interface DataSessionOptions {
  readonly baseUrl?: string;
  readonly outputsize?: number;
  readonly fetcher?: typeof fetch;
  readonly socketFactory?: (url: string) => WebSocket;
  readonly now?: () => number;
  readonly retryBaseMs?: number;
  readonly reconcileDelayMs?: number;
  readonly maxBufferedTicks?: number;
}
export interface DataSessionHooks {
  readonly historyRequested?: (request: HistoryRequest, at: number) => void;
  readonly historyApplied?: (batch: HistoryBatch, request: HistoryRequest, initial: boolean) => void;
  readonly historyFailed?: (request: HistoryRequest, at: number) => void;
  readonly tickApplied?: (candle: Candle, at: number) => void;
  readonly stateChanged?: (state: Readonly<DataSessionState>) => void;
}
/** Browser transport client. Provider credentials are accepted only by the Node gateway. */
export class DataSession {
  #status: DataSessionState = Object.freeze({ phase: 'idle', recovery: 'none', code: null, reason: null, lastRepair: null, droppedTicks: 0 });
  #events = new EventEmitter<Readonly<DataSessionState>>();
  #socket: WebSocket | null = null;
  #abort: AbortController | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #repair: ReturnType<typeof setTimeout> | null = null;
  #watchdog: ReturnType<typeof setInterval> | null = null;
  #timeouts = new Set<ReturnType<typeof setTimeout>>();
  #queue: PriceEvent[] = [];
  #generation = 0;
  #socketAttempt = 0;
  #historyAttempt = 0;
  #nextRecovery = 0;
  #loading = false;
  #needsRepair = false;
  #streamPhase: 'connecting' | 'subscribed' | 'live' | 'reconnecting' | 'error' = 'connecting';
  #initialized = false;
  #started = false;
  #destroyed = false;
  #lastMessage = 0;
  #lastTick: number | null = null;
  #pendingFrom: number | null = null;
  #repairWindow: Range | null = null;
  #bucket: number | null = null;
  #frame: Timeframe;
  #symbol: string;
  #base: URL;
  #fetcher: typeof fetch;
  #now: () => number;
  #unsubscribe: () => void;
  constructor(private readonly target: DataTarget, private readonly options: DataSessionOptions = {}, private readonly hooks: DataSessionHooks = {}) {
    this.#base = new URL(options.baseUrl ?? '/api/', typeof location === 'undefined' ? 'http://127.0.0.1:8787/' : location.href);
    if (!this.#base.pathname.endsWith('/')) this.#base.pathname += '/';
    if (!['http:', 'https:'].includes(this.#base.protocol) || this.#base.username || this.#base.password || this.#base.search) throw new RangeError('Invalid gateway URL');
    const outputsize = options.outputsize ?? 300, limit = options.maxBufferedTicks ?? 10000;
    if (!Number.isInteger(outputsize) || outputsize < 1 || outputsize > 5000 || !Number.isInteger(limit) || limit < 1 || limit > 100000) throw new RangeError('Invalid data limits');
    this.#frame = target.state().timeframe; this.#symbol = target.state().symbol;
    this.#fetcher = options.fetcher ?? fetch.bind(globalThis); this.#now = options.now ?? Date.now;
    this.#unsubscribe = target.subscribe(event => { if (event.needsReconciliation && this.#initialized) this.#scheduleRepair(); });
  }
  state(): Readonly<DataSessionState> { return this.#status; }
  subscribe(listener: (state: Readonly<DataSessionState>) => void): () => void { return this.#events.subscribe(listener); }
  #statusUpdate(next: Partial<DataSessionState>): void { if (this.#destroyed) return; this.#status = Object.freeze({ ...this.#status, ...next }); this.hooks.stateChanged?.(this.#status); this.#events.emit(this.#status); }
  start(): void {
    if (this.#destroyed) throw new Error('Data session destroyed');
    if (this.#started) return; this.#started = true;
    this.#connect(); if (!this.#destroyed) void this.#history(true);
  }
  async setTimeframe(frame: Timeframe): Promise<void> {
    if (this.#destroyed) throw new Error('Data session destroyed'); TimeframeEngine.duration(frame);
    this.#frame = frame; this.#initialized = false; this.#queue = []; this.#bucket = null; this.#pendingFrom = null; this.#repairWindow = null;
    if (this.#repair) clearTimeout(this.#repair); this.#repair = null;
    this.#historyAttempt = 0; await this.#history(true);
  }
  async retryHistory(): Promise<void> {
    if (this.#destroyed) throw new Error('Data session destroyed');
    this.#historyAttempt = 0; if (this.#repair) clearTimeout(this.#repair); this.#repair = null;
    await this.#history(!this.#initialized);
  }
  async recoverRange(bounds: Range): Promise<void> {
    if (this.#destroyed) throw new Error('Data session destroyed');
    const valid = range(bounds), duration = TimeframeEngine.duration(this.#frame);
    const from = Math.max(0, TimeframeEngine.bucket(Math.floor(valid.from), this.#frame));
    const to = Math.min(TimeframeEngine.bucket(this.#now(), this.#frame), Math.ceil(valid.to / duration) * duration);
    if (to <= from) throw new RangeError('Recovery needs an elapsed closed interval');
    this.#repairWindow = Object.freeze({ from, to }); await this.retryHistory();
  }
  #connect(): void {
    if (this.#destroyed || !this.#started) return;
    this.#statusUpdate({ phase: this.#socketAttempt > 0 ? 'reconnecting' : 'connecting' });
    if (this.#destroyed) return;
    const url = new URL('stream', this.#base); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'; url.searchParams.set('symbol', this.#symbol);
    const socket = (this.options.socketFactory ?? (address => new WebSocket(address)))(url.href); this.#socket = socket; this.#lastMessage = this.#now();
    const current = (): boolean => !this.#destroyed && this.#socket === socket;
    socket.onopen = () => { if (current()) this.#lastMessage = this.#now(); };
    socket.onmessage = event => {
      if (!current()) return; this.#lastMessage = this.#now();
      try {
        if (typeof event.data !== 'string' || event.data.length > 1048576) throw new DataError(502);
        const message = record(JSON.parse(event.data) as unknown);
        if (message.type === 'heartbeat') return;
        if (message.symbol !== this.#symbol) throw new DataError(502);
        if (message.type === 'tick') {
          const raw = record(message.tick);
          if (typeof raw.time !== 'number' || typeof raw.price !== 'number') throw new DataError(502);
          const tick = Object.freeze({ time: raw.time, price: raw.price }); validateTick(tick);
          if (tick.time > this.#now() + 60000) throw new DataError(502);
          this.#streamPhase = 'live'; this.#socketAttempt = 0; this.#lastTick = Math.max(this.#lastTick ?? tick.time, tick.time);
          if (this.#loading || !this.#initialized) {
            if (this.#queue.length >= (this.options.maxBufferedTicks ?? 10000)) { this.#queue.shift(); this.#needsRepair = true; this.#statusUpdate({ droppedTicks: this.#status.droppedTicks + 1, recovery: 'partial' }); }
            this.#queue.push(tick);
          } else { this.#applyTick(tick); this.#statusUpdate({ phase: 'live', code: null, reason: null }); }
        } else if (message.type === 'status') {
          if (message.state === 'subscribed' || message.state === 'live') { this.#streamPhase = 'subscribed'; this.#socketAttempt = 0; this.#statusUpdate({ phase: this.#loading ? 'loading' : this.#status.code !== null && !this.#initialized ? 'error' : 'subscribed' }); if (this.#initialized) this.#scheduleRepair(0); }
          else if (message.state === 'reconnecting' || message.state === 'connecting') { this.#streamPhase = message.state; if (this.#lastTick !== null) this.#pendingFrom = Math.min(this.#pendingFrom ?? this.#lastTick, this.#lastTick); this.#statusUpdate({ phase: message.state, recovery: this.#initialized ? 'pending' : this.#status.recovery }); }
          else if (message.state === 'error') { this.#streamPhase = 'error'; this.#statusUpdate({ phase: 'error', reason: typeof message.reason === 'string' && /^[a-z-]{1,64}$/.test(message.reason) ? message.reason : 'provider-error' }); }
          else throw new DataError(502);
        } else throw new DataError(502);
      } catch { this.#statusUpdate({ phase: 'error', code: 502, reason: 'invalid-gateway-message', recovery: 'failed' }); socket.close(); }
    };
    socket.onerror = () => { /* close handles retry, never log transport objects */ };
    socket.onclose = () => {
      if (!current()) return; this.#socket = null;
      if (this.#watchdog) clearInterval(this.#watchdog); this.#watchdog = null;
      this.#streamPhase = 'reconnecting'; if (this.#lastTick !== null) this.#pendingFrom = Math.min(this.#pendingFrom ?? this.#lastTick, this.#lastTick);
      this.#statusUpdate({ phase: 'reconnecting', recovery: 'pending' });
      if (this.#destroyed) return;
      const delay = Math.min(30000, (this.options.retryBaseMs ?? 1000) * 2 ** Math.min(this.#socketAttempt++, 5)) * (0.8 + Math.random() * 0.4);
      this.#retry = setTimeout(() => { this.#retry = null; this.#connect(); }, delay);
    };
    this.#watchdog = setInterval(() => { if (current() && this.#now() - this.#lastMessage > 60000) socket.close(); }, 15000);
  }
  #applyTick(tick: PriceEvent): void {
    const bucket = TimeframeEngine.bucket(tick.time, this.#frame);
    if (this.#bucket !== null && bucket > this.#bucket) this.#scheduleRepair();
    this.#bucket = Math.max(this.#bucket ?? bucket, bucket);
    const result = this.target.push(tick);
    if (result.status === 'updated' && result.candle) this.hooks.tickApplied?.(result.candle, this.#now());
    if (result.status === 'ambiguous' || result.status === 'reconcile') {
      this.#pendingFrom = Math.min(this.#pendingFrom ?? tick.time, tick.time); this.#scheduleRepair();
    }
  }
  #scheduleRepair(delay = this.options.reconcileDelayMs ?? 15000): void {
    if (this.#destroyed || this.#repair) return;
    if (this.#loading) { this.#needsRepair = true; return; }
    this.#statusUpdate({ recovery: this.#status.recovery === 'partial' || this.#status.droppedTicks > 0 ? 'partial' : 'pending' });
    if (this.#destroyed) return;
    this.#repair = setTimeout(() => { this.#repair = null; void this.#history(!this.#initialized); }, Math.max(delay, this.#nextRecovery - this.#now(), 0));
  }
  async #history(initial: boolean): Promise<void> {
    const generation = ++this.#generation; this.#abort?.abort();
    for (const timer of this.#timeouts) clearTimeout(timer); this.#timeouts.clear();
    const controller = new AbortController(); this.#abort = controller;
    this.#loading = true; this.#nextRecovery = this.#now() + (this.options.reconcileDelayMs ?? 15000);
    this.#statusUpdate({ phase: initial ? 'loading' : 'recovering', recovery: initial ? this.#status.recovery : 'pending', code: null });
    if (this.#destroyed || generation !== this.#generation) return;
    const frame = this.#frame, duration = TimeframeEngine.duration(frame);
    const repairWindow = this.#repairWindow;
    const from = !initial && repairWindow ? repairWindow.from : !initial && (this.#pendingFrom ?? this.#lastTick) !== null ? Math.max(0, TimeframeEngine.bucket((this.#pendingFrom ?? this.#lastTick)!, frame) - 2 * duration) : undefined;
    const to = !initial && repairWindow ? repairWindow.to : undefined;
    const outputsize = from === undefined ? (this.options.outputsize ?? 300) : Math.max(this.options.outputsize ?? 300, Math.min(5000, Math.ceil(((to ?? this.#now()) - from) / duration) + 2));
    const query: HistoryRequest = { symbol: this.#symbol, timeframe: frame, outputsize, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
    const url = new URL('history', this.#base); url.search = new URLSearchParams({ symbol: query.symbol, interval: frame, outputsize: String(outputsize), ...(from === undefined ? {} : { from: String(from) }), ...(to === undefined ? {} : { to: String(to) }) }).toString();
    const timeout = setTimeout(() => controller.abort(), 18000);
    this.#timeouts.add(timeout);
    let retryDelay: number | null = null;
    try {
      this.hooks.historyRequested?.(query, this.#now());
      const response = await this.#fetcher(url, { signal: controller.signal });
      if (!response.ok) throw new DataError(response.status, Math.max(0, Number(response.headers.get('retry-after')) || 0));
      const batch = validateBatch(await response.json() as unknown, query);
      if (this.#destroyed || generation !== this.#generation) return;
      if (initial) this.target.setTimeframe(frame, batch.closed); else this.target.reconcile(batch.closed);
      if (batch.forming) this.target.seedProvisional(batch.forming, batch.observedAt);
      this.hooks.historyApplied?.(batch, query, initial);
      if (repairWindow === this.#repairWindow) this.#repairWindow = null;
      this.#initialized = true; this.#historyAttempt = 0; this.#pendingFrom = null;
      const queue = this.#queue; this.#queue = [];
      const closedTimes = new Set(batch.closed.map(c => c.time));
      for (const tick of queue.sort((a, b) => a.time - b.time)) if (!closedTimes.has(TimeframeEngine.bucket(tick.time, frame))) this.#applyTick(tick);
      const gaps = batch.closed.some((c, i) => i > 0 && c.time - batch.closed[i - 1]!.time !== duration);
      const partial = batch.windowLimited || gaps || batch.closed.length === 0 || (from !== undefined && (batch.closed[0]!.time > from || batch.closed.at(-1)!.time + duration < (to ?? TimeframeEngine.bucket(batch.observedAt, frame)))) || this.#pendingFrom !== null || this.#status.droppedTicks > 0;
      this.#statusUpdate({ phase: this.#streamPhase, recovery: partial ? 'partial' : 'recovered', lastRepair: batch.observedAt, code: null, reason: partial ? 'coverage-unresolved' : null });
    } catch (error) {
      if (this.#destroyed || generation !== this.#generation) return;
      const code = error instanceof DataError ? error.code : controller.signal.aborted ? 504 : 502;
      this.hooks.historyFailed?.(query, this.#now());
      this.#statusUpdate({ phase: 'error', code, reason: 'history-unavailable', recovery: 'failed' });
      if (![400, 401, 403, 404].includes(code) && ++this.#historyAttempt <= 3) retryDelay = Math.max(error instanceof DataError ? error.retryAfter * 1000 : 0, Math.min(30000, 1000 * 2 ** this.#historyAttempt));
    } finally {
      clearTimeout(timeout);
      this.#timeouts.delete(timeout);
      if (generation === this.#generation) { this.#loading = false; this.#abort = null; if (retryDelay !== null) this.#scheduleRepair(retryDelay); else if (this.#needsRepair) { this.#needsRepair = false; this.#scheduleRepair(); } }
    }
  }
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true; ++this.#generation; this.#abort?.abort(); this.#abort = null;
    for (const timer of this.#timeouts) clearTimeout(timer); this.#timeouts.clear();
    if (this.#retry) clearTimeout(this.#retry); if (this.#repair) clearTimeout(this.#repair); if (this.#watchdog) clearInterval(this.#watchdog);
    this.#retry = this.#repair = this.#watchdog = null;
    const socket = this.#socket; this.#socket = null;
    if (socket) { socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null; socket.close(); }
    this.#unsubscribe(); this.#queue = []; this.#events.destroy(); this.#status = Object.freeze({ ...this.#status, phase: 'stopped' });
  }
}
