import { afterEach, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { ProviderStream } from '../server/provider-stream';
import type { GatewayMessage } from '../src/data/contracts';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });
async function fixture(mode: 'normal' | 'denied' | 'silent' = 'normal') {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw new Error();
  const actions: string[] = []; let connections = 0, authenticated = false;
  server.on('connection', (socket, request) => {
    connections++; authenticated = request.headers['x-td-apikey'] === 'test-key';
    socket.on('message', raw => {
      const message = JSON.parse(raw.toString()); actions.push(message.action);
      if (message.action === 'subscribe' && mode !== 'silent') socket.send(JSON.stringify(mode === 'denied' ? { event: 'subscribe-status', status: 'error', success: [], fails: [{ symbol: 'BTC/USD' }] } : { event: 'subscribe-status', status: 'ok', success: message.params.symbols.split(',').map((symbol: string) => ({ symbol })), fails: [] }));
    });
  });
  cleanup.push(async () => { for (const socket of server.clients) socket.terminate(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const provider = new ProviderStream('test-key', { endpoint: `ws://127.0.0.1:${address.port}`, retryMs: 20, acknowledgementMs: 100, heartbeatMs: 20, random: () => 0.5 }); cleanup.push(() => provider.destroy());
  return { server, provider, actions, connections: () => connections, authenticated: () => authenticated };
}
describe('provider WebSocket lifecycle', () => {
  it('shares one authenticated connection, confirms subscriptions and normalizes prices', async () => {
    const f = await fixture(), a: GatewayMessage[] = [], b: GatewayMessage[] = [];
    const offA = f.provider.subscribe('BTC/USD', e => a.push(e)), offB = f.provider.subscribe('BTC/USD', e => b.push(e));
    await expect.poll(() => a.some(e => e.type === 'status' && e.state === 'subscribed')).toBe(true);
    for (const socket of f.server.clients) socket.send('{"event":"price","symbol":"BTC/USD","timestamp":1700000000,"price":100}');
    await expect.poll(() => b.some(e => e.type === 'tick')).toBe(true); expect(f.connections()).toBe(1); expect(f.authenticated()).toBe(true);
    expect(a.find(e => e.type === 'tick')).toMatchObject({ tick: { time: 1700000000000, price: 100 } }); offA(); offB();
  });
  it('reconnects and restores the desired subscription after disconnection', async () => {
    const f = await fixture(), seen: GatewayMessage[] = []; f.provider.subscribe('BTC/USD', e => seen.push(e));
    await expect.poll(() => seen.filter(e => e.type === 'status' && e.state === 'subscribed').length).toBe(1);
    for (const socket of f.server.clients) socket.terminate();
    await expect.poll(() => seen.filter(e => e.type === 'status' && e.state === 'subscribed').length).toBe(2); expect(f.connections()).toBe(2);
  });
  it('sends heartbeat messages and unsubscribes when a symbol loses its final consumer', async () => {
    const f = await fixture(); const offA = f.provider.subscribe('BTC/USD', () => {}); f.provider.subscribe('ETH/USD', () => {});
    await expect.poll(() => f.actions.includes('heartbeat')).toBe(true); offA(); await expect.poll(() => f.actions.includes('unsubscribe')).toBe(true);
  });
  it('does not repeatedly reconnect a denied subscription', async () => {
    const f = await fixture('denied'), states: GatewayMessage[] = []; f.provider.subscribe('BTC/USD', e => states.push(e));
    await expect.poll(() => states.some(e => e.type === 'status' && e.reason === 'subscription-denied')).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 80)); expect(f.connections()).toBe(1);
  });
  it('retries connections that never acknowledge subscription', async () => { const f = await fixture('silent'); f.provider.subscribe('BTC/USD', () => {}); await expect.poll(() => f.connections(), { timeout: 2000 }).toBeGreaterThanOrEqual(2); });
  it('rejects malformed provider messages and reconnects safely', async () => { const f = await fixture(); const states: GatewayMessage[] = []; f.provider.subscribe('BTC/USD', e => states.push(e)); await expect.poll(() => f.actions.includes('subscribe')).toBe(true); for (const socket of f.server.clients) socket.send('{bad json'); await expect.poll(() => f.connections()).toBe(2); expect(states.some(e => e.type === 'status' && e.reason === 'invalid-provider-message')).toBe(true); });
  it('does not reconnect after the last unsubscribe or destruction', async () => { const f = await fixture(); const off = f.provider.subscribe('BTC/USD', () => {}); await expect.poll(() => f.actions.includes('subscribe')).toBe(true); off(); off(); f.provider.destroy(); await new Promise(resolve => setTimeout(resolve, 100)); expect(f.connections()).toBe(1); expect(() => f.provider.subscribe('BTC/USD', () => {})).toThrow(); });
});
