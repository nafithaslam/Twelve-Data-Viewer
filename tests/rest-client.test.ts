import { afterEach, describe, expect, it, vi } from 'vitest';
import { TwelveDataRest } from '../server/rest-client';
import { DataError } from '../src/data/contracts';
const query = { symbol: 'BTC/USD', timeframe: '1min' as const, outputsize: 3 };
const response = () => new Response(JSON.stringify({ status: 'ok', values: [{ datetime: '2026-12-13 10:00:00', open: '10', high: '12', low: '8', close: '11' }] }));
afterEach(() => vi.useRealTimers());
describe('private REST transport', () => {
  it('authenticates with a backend header, requests UTC and avoids credential URLs', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response()); const client = new TwelveDataRest('test-private-key', 8, fetcher, () => Date.UTC(2026, 11, 13, 11));
    expect((await client.history(query)).closed).toHaveLength(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).not.toContain('test-private-key'); expect(new URL(String(url)).searchParams.get('timezone')).toBe('UTC'); expect(init?.headers).toEqual({ Authorization: 'apikey test-private-key' }); client.destroy();
  });
  it('enforces a rolling per-minute budget before network access', async () => { let now = Date.UTC(2026, 11, 13, 11); const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response()); const client = new TwelveDataRest('key', 1, fetcher, () => now); await client.history(query); await expect(client.history(query)).rejects.toMatchObject({ code: 429, retryAfter: 60 }); now += 60000; await client.history(query); expect(fetcher).toHaveBeenCalledTimes(2); client.destroy(); });
  it('respects Retry-After and does not expose provider errors', async () => { const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('sensitive-provider-message', { status: 429, headers: { 'Retry-After': '45' } })); const client = new TwelveDataRest('key', 8, fetcher); await expect(client.history(query)).rejects.toMatchObject({ code: 429, retryAfter: 45 }); await expect(client.history(query)).rejects.toBeInstanceOf(DataError); expect(fetcher).toHaveBeenCalledTimes(1); client.destroy(); });
  it('handles a provider error encoded in an HTTP-200 response', async () => { const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"status":"error","code":401,"message":"key secret"}')); const client = new TwelveDataRest('key', 8, fetcher); await expect(client.history(query)).rejects.toMatchObject({ code: 401, message: 'Market data request failed (401)' }); client.destroy(); });
  it('aborts pending requests on destroy and clears owned timers', async () => { vi.useFakeTimers(); const fetcher: typeof fetch = async (_input, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))); const client = new TwelveDataRest('key', 8, fetcher); const pending = client.history(query); client.destroy(); await expect(pending).rejects.toMatchObject({ code: 504 }); expect(vi.getTimerCount()).toBe(0); await expect(client.history(query)).rejects.toMatchObject({ code: 503 }); });
  it('converts an exclusive recovery end into the provider inclusive date filter', async () => { const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response()); const client = new TwelveDataRest('key', 8, fetcher, () => Date.UTC(2026, 11, 13, 11)); const from = Date.UTC(2026, 11, 13, 10); await client.history({ ...query, from, to: from + 60000 }); const url = new URL(String(fetcher.mock.calls[0]![0])); expect(url.searchParams.get('start_date')).toBe('2026-12-13T10:00:00'); expect(url.searchParams.get('end_date')).toBe('2026-12-13T10:00:59'); client.destroy(); });
});
