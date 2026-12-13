import { existsSync } from 'node:fs';
import { WebSocket } from 'ws';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const key = process.env.TWELVE_DATA_API_KEY?.trim();
if (!key) {
  console.error('API verification blocked. Set TWELVE_DATA_API_KEY in .env.local.');
  process.exit(2);
}
const symbol = process.env.TWELVE_DATA_SYMBOL || 'BTC/USD';
let failed = false;
try {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.search = new URLSearchParams({ symbol, interval: '1min', outputsize: '3', timezone: 'UTC', apikey: key }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const body = await response.json();
  const valid = response.ok && body.status === 'ok' && Array.isArray(body.values) && body.values.length > 0 && body.values.every(bar =>
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(bar.datetime) &&
    Number.isFinite(Date.parse(bar.datetime.replace(' ', 'T') + 'Z')) &&
    ['open', 'high', 'low', 'close'].every(field => Number.isFinite(Number(bar[field]))) &&
    Number(bar.high) >= Math.max(Number(bar.open), Number(bar.close)) &&
    Number(bar.low) <= Math.min(Number(bar.open), Number(bar.close)));
  if (!valid) throw new Error();
  console.log('REST passed. UTC minute bars and finite OHLC received.');
} catch {
  failed = true;
  console.error('REST failed. Check connectivity, key, symbol and plan permissions. Provider payload suppressed.');
}
const live = await new Promise(resolve => {
  const socket = new WebSocket('wss://ws.twelvedata.com/v1/quotes/price', { headers: { 'X-TD-APIKEY': key }, handshakeTimeout: 15000, maxPayload: 1048576 });
  let settled = false;
  let acknowledged = false;
  const heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ action: 'heartbeat' })); }, 10000);
  const timeout = setTimeout(() => finish(acknowledged ? 'subscribed-no-price' : 'failed'), 30000);
  function finish(result) {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    clearInterval(heartbeat);
    socket.terminate();
    resolve(result);
  }
  socket.on('open', () => socket.send(JSON.stringify({ action: 'subscribe', params: { symbols: symbol } })));
  socket.on('message', raw => {
    try {
      const event = JSON.parse(raw.toString());
      if (event.event === 'subscribe-status' && event.status === 'ok') acknowledged = true;
      if (event.status === 'error' || event.event === 'error') finish('failed');
      if (event.event === 'price' && event.symbol === symbol && Number.isInteger(event.timestamp) && event.timestamp > 0 && event.timestamp < 1e11 && Number.isFinite(Number(event.price))) finish('price');
    } catch { finish('failed'); }
  });
  socket.on('error', () => finish('failed'));
  socket.on('close', () => finish('failed'));
});
console.log(live === 'price' ? 'WebSocket passed. Price with UNIX seconds received.' : live === 'subscribed-no-price' ? 'WebSocket subscription accepted. No price within 30 seconds. Live validation incomplete.' : 'WebSocket failed. Check connection and subscription permissions. Details suppressed.');
process.exitCode = failed || live !== 'price' ? 1 : 0;
