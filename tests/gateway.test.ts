import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGateway, resolveServerConfig } from '../server/gateway';
import { ProviderStream } from '../server/provider-stream';
import { WebSocket, WebSocketServer } from 'ws';
import { once } from 'node:events';
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });
async function fixture() {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ status: 'ok', values: [{ datetime: '2026-12-13 10:00:00', open: '10', high: '12', low: '9', close: '11' }] })));
  const providerServer = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await once(providerServer, 'listening');
  const address = providerServer.address(); if (!address || typeof address === 'string') throw new Error();
  cleanup.push(async () => { for (const socket of providerServer.clients) socket.terminate(); await new Promise<void>(resolve => providerServer.close(() => resolve())); });
  providerServer.on('connection', socket => socket.on('message', raw => {
    const message = JSON.parse(raw.toString()); if (message.action === 'subscribe') {
      socket.send('{"event":"subscribe-status","status":"ok","success":[{"symbol":"BTC/USD"}],"fails":[]}');
      socket.send('{"event":"price","symbol":"BTC/USD","timestamp":1700000000,"price":100}');
    }
  }));
  const provider = new ProviderStream('test-key', { endpoint: `ws://127.0.0.1:${address.port}` });
  const gateway = createGateway({ key: 'test-key', fetcher, provider }); cleanup.push(() => gateway.close());
  gateway.server.listen(0, '127.0.0.1'); await once(gateway.server, 'listening'); const target = gateway.server.address(); if (!target || typeof target === 'string') throw new Error();
  return { gateway, fetcher, url: `http://127.0.0.1:${target.port}` };
}
describe('local gateway boundary', () => {
  it('returns normalized history without provider credentials or raw messages', async () => { const f = await fixture(); const response = await fetch(f.url + '/api/history?symbol=BTC%2FUSD&interval=1min&outputsize=3'); expect(response.status).toBe(200); const text = await response.text(); expect(text).not.toContain('test-key'); const batch = JSON.parse(text); expect(batch.closed[0]).toMatchObject({ open: 10, source: 'history', provisional: false }); });
  it('rejects unsupported symbols, intervals and oversized requests before provider access', async () => { const f = await fixture(); for (const query of ['symbol=AAPL', 'interval=1day', 'outputsize=5001', 'from=-1']) expect((await fetch(f.url + '/api/history?' + query)).status).toBe(400); expect(f.fetcher).not.toHaveBeenCalled(); });
  it('denies cross-site requests and does not serve local secrets', async () => { const f = await fixture(); expect((await fetch(f.url + '/api/history', { headers: { Origin: 'https://untrusted.example' } })).status).toBe(403); expect((await fetch(f.url + '/.env.local')).status).toBe(404); });
  it('proxies normalized streaming prices with one private provider connection', async () => {
    const f = await fixture(); const socket = new WebSocket(f.url.replace('http:', 'ws:') + '/api/stream?symbol=BTC%2FUSD'); const messages: string[] = [];
    socket.on('message', raw => messages.push(raw.toString())); cleanup.push(() => socket.terminate());
    await expect.poll(() => messages.some(message => JSON.parse(message).type === 'tick')).toBe(true);
    expect(messages.join('')).not.toContain('test-key'); expect(JSON.parse(messages.find(message => JSON.parse(message).type === 'tick')!)).toMatchObject({ tick: { time: 1700000000000, price: 100 } });
  });
  it('gateway shutdown closes active browser streams and can be repeated', async () => { const f = await fixture(); const socket = new WebSocket(f.url.replace('http:', 'ws:') + '/api/stream'); await once(socket, 'open'); const closed = once(socket, 'close'); await f.gateway.close(); await closed; await f.gateway.close(); expect(socket.readyState).toBe(WebSocket.CLOSED); });
  it('exposes sanitized local resource metrics with explicit unknown provider headroom', async () => {
    const f = await fixture();
    await fetch(f.url + '/api/history?symbol=BTC%2FUSD&interval=1min&outputsize=3');
    const res = await fetch(f.url + '/api/resources');
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('test-key');
    const data = JSON.parse(bodyText);
    expect(data).toMatchObject({
      providerHeadroom: 'unknown',
      configuredSymbols: 1,
      rest: { budget: 8, usedInWindow: 1, remainingBudget: 7, totalRequests: 1 },
    });
  });
  it('enforces configured allowedOrigins and emits security headers', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ status: 'ok', values: [] })));
    const gateway = createGateway({ key: 'test-key', fetcher, allowedOrigins: ['https://chart.example.com'] });
    cleanup.push(() => gateway.close());
    gateway.server.listen(0, '127.0.0.1');
    await once(gateway.server, 'listening');
    const addr = gateway.server.address();
    if (!addr || typeof addr === 'string') throw new Error();
    const url = `http://127.0.0.1:${addr.port}/api/health`;
    const allowed = await fetch(url, { headers: { Origin: 'https://chart.example.com' } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(allowed.headers.get('referrer-policy')).toBe('no-referrer');
    expect(allowed.headers.get('x-content-type-options')).toBe('nosniff');
    const denied = await fetch(url, { headers: { Origin: 'https://evil.example.com' } });
    expect(denied.status).toBe(403);
  });
  it('resolves Render PORT, 0.0.0.0 bind host, and RENDER_EXTERNAL_URL origin', () => {
    const cfg = resolveServerConfig({
      TWELVE_DATA_API_KEY: 'test-key',
      PORT: '10000',
      RENDER_EXTERNAL_URL: 'https://twelve-data-viewer.onrender.com',
      NODE_ENV: 'production',
    });
    expect(cfg).toMatchObject({
      host: '0.0.0.0',
      port: 10000,
      allowedOrigins: ['https://twelve-data-viewer.onrender.com'],
    });
  });
});
