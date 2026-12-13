import WebSocket from 'ws';
import { normalizePrice, record } from '../src/data/normalization';
import type { GatewayMessage, StreamState } from '../src/data/contracts';

export interface StreamResourceMetrics {
  readonly connected: boolean;
  readonly activeSymbols: number;
  readonly subscribedSymbols: readonly string[];
  readonly controlMessagesInWindow: number;
  readonly controlMessageBudget: number;
  readonly denied: boolean;
  readonly reconnectAttempts: number;
}
export interface ProviderOptions { readonly endpoint?: string; readonly heartbeatMs?: number; readonly retryMs?: number; readonly acknowledgementMs?: number; readonly staleMs?: number; readonly now?: () => number; readonly random?: () => number }
export class ProviderStream {
  #listeners = new Map<string, Set<(event: GatewayMessage) => void>>();
  #states = new Map<string, StreamState>();
  #socket: WebSocket | null = null;
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #ack: ReturnType<typeof setTimeout> | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #destroyed = false;
  #denied = false;
  #attempt = 0;
  #lastAlive = 0;
  #controls: number[] = [];
  #now: () => number;
  #random: () => number;
  constructor(private readonly key: string, private readonly options: ProviderOptions = {}) { this.#now = options.now ?? Date.now; this.#random = options.random ?? Math.random; }
  metrics(): StreamResourceMetrics {
    const now = this.#now();
    this.#controls = this.#controls.filter(t => now - t < 60000);
    return Object.freeze({
      connected: this.#socket?.readyState === WebSocket.OPEN,
      activeSymbols: this.#listeners.size,
      subscribedSymbols: Object.freeze([...this.#listeners.keys()]),
      controlMessagesInWindow: this.#controls.length,
      controlMessageBudget: 80,
      denied: this.#denied,
      reconnectAttempts: this.#attempt,
    });
  }
  subscribe(symbol: string, callback: (event: GatewayMessage) => void): () => void {
    if (this.#destroyed) throw new Error('Stream destroyed');
    const listeners = this.#listeners.get(symbol) ?? new Set(); const fresh = listeners.size === 0;
    listeners.add(callback); this.#listeners.set(symbol, listeners);
    try { callback({ type: 'status', symbol, state: this.#states.get(symbol) ?? 'connecting' }); } catch { /* consumer isolation */ }
    if (!this.#socket && !this.#retry && !this.#denied) this.#connect();
    else if (fresh && this.#socket?.readyState === WebSocket.OPEN) { this.#send('subscribe', [symbol]); this.#acknowledgementTimer(); }
    let removed = false;
    return () => {
      if (removed) return; removed = true; listeners.delete(callback);
      if (listeners.size === 0) { this.#listeners.delete(symbol); this.#states.delete(symbol); this.#send('unsubscribe', [symbol]); }
      if (this.#listeners.size === 0) this.#stop();
    };
  }
  #emit(symbol: string, message: GatewayMessage): void { for (const listener of [...(this.#listeners.get(symbol) ?? [])]) { try { listener(message); } catch { /* consumer isolation */ } } }
  #status(state: StreamState, reason?: string): void {
    for (const symbol of this.#listeners.keys()) { this.#states.set(symbol, state); this.#emit(symbol, { type: 'status', symbol, state, ...(reason === undefined ? {} : { reason }) }); }
  }
  #send(action: string, symbols?: readonly string[]): void {
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    const now = this.#now(); this.#controls = this.#controls.filter(t => now - t < 60000);
    if (this.#controls.length >= 80) { this.#socket.terminate(); return; }
    this.#controls.push(now);
    this.#socket.send(JSON.stringify({ action, ...(symbols ? { params: { symbols: symbols.join(',') } } : {}) }));
  }
  #connect(): void {
    if (this.#destroyed || !this.#listeners.size || this.#denied) return;
    this.#status(this.#attempt > 0 ? 'reconnecting' : 'connecting');
    if (this.#destroyed || !this.#listeners.size) return;
    const socket = new WebSocket(this.options.endpoint ?? 'wss://ws.twelvedata.com/v1/quotes/price', { headers: { 'X-TD-APIKEY': this.key }, handshakeTimeout: 15000, maxPayload: 1048576 }); this.#socket = socket;
    const current = (): boolean => this.#socket === socket && !this.#destroyed;
    socket.on('open', () => {
      if (!current()) return; this.#lastAlive = this.#now(); this.#send('subscribe', [...this.#listeners.keys()]); this.#acknowledgementTimer();
      this.#heartbeat = setInterval(() => {
        if (!current()) return;
        if (this.#now() - this.#lastAlive > (this.options.staleMs ?? 45000)) { socket.terminate(); return; }
        this.#send('heartbeat'); if (socket.readyState === WebSocket.OPEN) socket.ping();
      }, this.options.heartbeatMs ?? 10000);
    });
    socket.on('pong', () => { if (current()) this.#lastAlive = this.#now(); });
    socket.on('message', raw => {
      if (!current()) return; this.#lastAlive = this.#now();
      try {
        const message = record(JSON.parse(raw.toString()) as unknown);
        if (message.event === 'price') {
          const price = normalizePrice(message);
          if (!this.#listeners.has(price.symbol) || !['subscribed', 'live'].includes(this.#states.get(price.symbol) ?? '')) return;
          this.#states.set(price.symbol, 'live'); this.#attempt = 0;
          this.#emit(price.symbol, { type: 'tick', symbol: price.symbol, tick: price.tick });
        } else if (message.event === 'subscribe-status') {
          if (Array.isArray(message.success)) for (const rawSymbol of message.success) {
            const item = record(rawSymbol);
            if (typeof item.symbol === 'string' && this.#listeners.has(item.symbol)) { this.#states.set(item.symbol, 'subscribed'); this.#emit(item.symbol, { type: 'status', symbol: item.symbol, state: 'subscribed' }); }
          }
          if ((Array.isArray(message.fails) && message.fails.length > 0) || message.status === 'error') { this.#denied = true; this.#status('error', 'subscription-denied'); this.#closeSocket(); }
          else if ([...this.#listeners.keys()].every(symbol => ['subscribed', 'live'].includes(this.#states.get(symbol) ?? ''))) { if (this.#ack) clearTimeout(this.#ack); this.#ack = null; }
        } else if (message.status === 'error' || message.event === 'error') {
          if (message.code === 429 || (typeof message.code === 'number' && message.code >= 500)) { this.#status('reconnecting', 'provider-transient-error'); socket.terminate(); }
          else { this.#denied = true; this.#status('error', 'provider-error'); this.#closeSocket(); }
        }
      } catch { this.#status('error', 'invalid-provider-message'); socket.terminate(); }
    });
    socket.on('unexpected-response', (_request, response) => {
      response.resume(); if (!current()) return;
      if (response.statusCode === 401 || response.statusCode === 403) { this.#denied = true; this.#status('error', 'authentication-denied'); }
      socket.terminate();
    });
    socket.on('error', () => { /* close handles sanitized retry notification */ });
    socket.on('close', () => {
      if (!current()) return; this.#closeSocket();
      if (this.#denied || !this.#listeners.size) return;
      this.#status('reconnecting', 'connection-lost');
      const delay = Math.min(30000, (this.options.retryMs ?? 1000) * 2 ** Math.min(this.#attempt++, 5)) * (0.8 + this.#random() * 0.4);
      this.#retry = setTimeout(() => { this.#retry = null; this.#connect(); }, delay);
    });
  }
  #acknowledgementTimer(): void {
    if (this.#ack) clearTimeout(this.#ack);
    this.#ack = setTimeout(() => { this.#ack = null; this.#socket?.terminate(); }, this.options.acknowledgementMs ?? 15000);
  }
  #closeSocket(): void {
    const socket = this.#socket; this.#socket = null;
    if (this.#heartbeat) clearInterval(this.#heartbeat); this.#heartbeat = null;
    if (this.#ack) clearTimeout(this.#ack); this.#ack = null;
    if (socket && socket.readyState !== WebSocket.CLOSED) socket.terminate();
  }
  #stop(): void { if (this.#retry) clearTimeout(this.#retry); this.#retry = null; this.#closeSocket(); this.#states.clear(); this.#denied = false; this.#attempt = 0; }
  destroy(): void { if (this.#destroyed) return; this.#destroyed = true; this.#stop(); this.#listeners.clear(); }
}
