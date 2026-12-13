import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartEngine, DataSession } from '../src/index';
import { normalizeHistory } from '../src/data/normalization';
import type { HistoryBatch, HistoryRequest } from '../src/data/contracts';

class FakeSocket {
  onopen: ((event: Event) => unknown) | null = null;
  onmessage: ((event: MessageEvent) => unknown) | null = null;
  onclose: ((event: CloseEvent) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  closed = false;
  message(value: unknown): void { this.onmessage?.({ data: JSON.stringify(value) } as MessageEvent); }
  close(): void { this.closed = true; this.onclose?.({} as CloseEvent); }
}
const now = Date.UTC(2026, 11, 13, 10, 2, 30), start = now - 150000;
const query: HistoryRequest = { symbol: 'BTC/USD', timeframe: '1min', outputsize: 300 };
const batch = (): HistoryBatch => normalizeHistory({ status: 'ok', values: ['10:00', '10:01', '10:02'].map(time => ({ datetime: `2026-12-13 ${time}:00`, open: '10', high: '12', low: '9', close: '11' })) }, query, now);
const sessions: DataSession[] = [];
function fixture(fetcher: typeof fetch = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify(batch()))), maxBufferedTicks = 10000) {
  const engine = new ChartEngine('BTC/USD'), sockets: FakeSocket[] = [];
  const session = new DataSession(engine, { baseUrl: 'http://127.0.0.1:8787/api/', fetcher, maxBufferedTicks, socketFactory: () => { const s = new FakeSocket(); sockets.push(s); return s as unknown as WebSocket; } });
  sessions.push(session); return { engine, session, sockets, fetcher };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { sessions.splice(0).forEach(session => session.destroy()); vi.useRealTimers(); vi.restoreAllMocks(); });
const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); };
describe('browser data session', () => {
  it('loads history and forming snapshots without claiming live delivery', async () => {
    const f = fixture(); f.session.start(); await settle(); expect(f.engine.state().size).toBe(3); expect(f.session.state().phase).toBe('connecting');
    f.sockets[0]!.message({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' }); expect(f.session.state().phase).toBe('subscribed');
    f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now + 1000, price: 15 } }); expect(f.session.state().phase).toBe('live'); expect(f.engine.visible().at(-1)?.close).toBe(15);
  });
  it('buffers live events during history loading and replays newer events after the snapshot', async () => {
    let resolve!: (response: Response) => void; const f = fixture(vi.fn<typeof fetch>().mockImplementation(() => new Promise(done => { resolve = done; })));
    f.session.start(); f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now + 1000, price: 20 } });
    resolve(new Response(JSON.stringify(batch()))); await settle(); expect(f.engine.visible().at(-1)).toMatchObject({ open: 10, close: 20, high: 20, provisional: true });
  });
  it('caps pending tick buffers and exposes dropped-event uncertainty', async () => {
    let resolve!: (response: Response) => void; const f = fixture(vi.fn<typeof fetch>().mockImplementation(() => new Promise(done => { resolve = done; })), 2);
    f.session.start(); for (let i = 1; i <= 5; i++) f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now + i * 1000, price: 10 + i } });
    resolve(new Response(JSON.stringify(batch()))); await settle(); expect(f.session.state()).toMatchObject({ droppedTicks: 3, recovery: 'partial' }); expect(f.engine.visible().at(-1)?.close).toBe(15);
  });
  it('ignores an old timeframe response even if its transport ignores abort', async () => {
    const resolvers: ((response: Response) => void)[] = []; const f = fixture(vi.fn<typeof fetch>().mockImplementation(() => new Promise(done => { resolvers.push(done); })));
    f.session.start(); const switching = f.session.setTimeframe('5min');
    const five = { ...batch(), timeframe: '5min', closed: [{ time: start - 300000, open: 10, high: 12, low: 9, close: 11, source: 'history', provisional: false }], forming: null };
    resolvers[1]!(new Response(JSON.stringify(five))); await switching;
    resolvers[0]!(new Response(JSON.stringify(batch()))); await settle(); expect(f.engine.state().timeframe).toBe('5min'); expect(f.engine.state().size).toBe(1);
  });
  it('reconnects to the gateway and recovers from the pre-disconnect tick time', async () => {
    const f = fixture(); f.session.start(); await settle(); f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now, price: 11 } });
    f.sockets[0]!.close(); await vi.advanceTimersByTimeAsync(1000); expect(f.sockets).toHaveLength(2);
    f.sockets[1]!.message({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' }); await vi.advanceTimersByTimeAsync(14000);
    const calls = vi.mocked(f.fetcher).mock.calls; expect(calls.length).toBe(2); expect(new URL(String(calls[1]![0])).searchParams.get('from')).toBe(String(start));
  });
  it('preserves inspection position during recovery and does not fabricate empty history', async () => {
    const f = fixture(); f.session.start(); await settle(); f.engine.setViewport({ from: start, to: now });
    f.sockets[0]!.message({ type: 'status', symbol: 'BTC/USD', state: 'subscribed' }); await vi.advanceTimersByTimeAsync(15000);
    expect(f.engine.state().viewport.time).toEqual({ from: start, to: now });
    const empty = fixture(vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ ...batch(), closed: [], forming: null })))); empty.session.start(); await settle(); expect(empty.engine.state().size).toBe(0); expect(empty.session.state().recovery).toBe('partial');
  });
  it('respects server Retry-After and bounds retries', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '60' } })).mockImplementation(async () => new Response(JSON.stringify(batch())));
    const f = fixture(fetcher); f.session.start(); await settle(); expect(f.session.state().code).toBe(429);
    await vi.advanceTimersByTimeAsync(59000); expect(fetcher).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(1000); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('surfaces authentication failure without automatic history retries', async () => { const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 401 })); const f = fixture(fetcher); f.session.start(); await settle(); await vi.advanceTimersByTimeAsync(30000); expect(fetcher).toHaveBeenCalledTimes(1); expect(f.session.state().code).toBe(401); });
  it('rejects malformed gateway ticks and schedules reconnection', async () => { const f = fixture(); f.session.start(); await settle(); f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: 'bad', price: 1 } }); expect(f.sockets[0]!.closed).toBe(true); expect(f.engine.state().size).toBe(3); await vi.advanceTimersByTimeAsync(1000); expect(f.sockets).toHaveLength(2); });
  it('cleans up timers, callbacks and subscriptions on repeated destroy', async () => { const f = fixture(); f.session.start(); await settle(); f.sockets[0]!.close(); f.session.destroy(); f.session.destroy(); await vi.advanceTimersByTimeAsync(60000); expect(f.sockets).toHaveLength(1); expect(vi.getTimerCount()).toBe(0); expect(f.session.state().phase).toBe('stopped'); expect(() => f.session.start()).toThrow(); });
  it('can be destroyed from a status listener without allocating later resources', () => { const f = fixture(); f.session.subscribe(() => f.session.destroy()); f.session.start(); expect(f.sockets).toHaveLength(0); expect(vi.getTimerCount()).toBe(0); });
  it('clears history timeouts even when a custom fetch transport ignores abort', async () => { const f = fixture(async () => new Promise(() => {})); f.session.start(); f.session.destroy(); expect(vi.getTimerCount()).toBe(0); });
  it('processes duplicate and out-of-order ticks without moving a newer close', async () => {
    const f = fixture(); f.session.start(); await settle();
    const tick = { type: 'tick', symbol: 'BTC/USD', tick: { time: now + 5000, price: 20 } };
    f.sockets[0]!.message(tick); f.sockets[0]!.message(tick);
    f.sockets[0]!.message({ ...tick, tick: { time: now + 1000, price: 18 } });
    expect(f.engine.visible().at(-1)).toMatchObject({ open: 10, close: 20, high: 20 }); expect(f.engine.state().size).toBe(3);
  });
  it('reports equal-second ambiguity instead of silently claiming reconciliation succeeded', async () => {
    const f = fixture(); f.session.start(); await settle();
    f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now + 1000, price: 20 } });
    f.sockets[0]!.message({ type: 'tick', symbol: 'BTC/USD', tick: { time: now + 1000, price: 21 } });
    expect(f.engine.visible().at(-1)?.close).toBe(20); expect(f.session.state().recovery).toBe('pending');
  });
  it('surfaces noncontiguous recovery data as partial coverage', async () => {
    const gapped = { ...batch(), closed: [batch().closed[0]!, { ...batch().closed[0]!, time: start - 120000 }] };
    const f = fixture(vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(gapped)))); f.session.start(); await settle(); expect(f.session.state().recovery).toBe('partial');
  });
  it('can retry a failed history load explicitly without replacing it with fixture data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}', { status: 403 })).mockImplementation(async () => new Response(JSON.stringify(batch())));
    const f = fixture(fetcher); f.session.start(); await settle(); expect(f.engine.state().size).toBe(0); await f.session.retryHistory(); expect(f.engine.state().size).toBe(3); expect(f.session.state().code).toBeNull();
  });
  it('requests a bounded historical gap without extending it to the current time', async () => {
    const initial = { ...batch(), closed: [batch().closed[0]!] };
    const recovered = { ...batch(), closed: [batch().closed[1]!], forming: null };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(initial))).mockResolvedValueOnce(new Response(JSON.stringify(recovered)));
    const f = fixture(fetcher); f.session.start(); await settle();
    await f.session.recoverRange({ from: start + 60000, to: start + 120000 });
    const url = new URL(String(fetcher.mock.calls[1]![0])); expect(url.searchParams.get('from')).toBe(String(start + 60000)); expect(url.searchParams.get('to')).toBe(String(start + 120000));
    expect(f.engine.candlesInRange({ from: start, to: start + 180000 })).toHaveLength(3); expect(f.session.state().recovery).toBe('recovered');
  });
  it('leaves an empty targeted gap repair partial and rejects forming-slot recovery', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(batch()))).mockResolvedValueOnce(new Response(JSON.stringify({ ...batch(), closed: [], forming: null })));
    const f = fixture(fetcher); f.session.start(); await settle(); await f.session.recoverRange({ from: start, to: start + 60000 }); expect(f.session.state().recovery).toBe('partial');
    await expect(f.session.recoverRange({ from: now, to: now + 60000 })).rejects.toThrow();
  });
});
