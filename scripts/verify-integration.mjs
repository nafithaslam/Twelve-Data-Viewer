import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import WebSocket from 'ws';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const key = process.env.TWELVE_DATA_API_KEY?.trim();
if (!key) { console.error('Configure the backend API key before verification.'); process.exit(2); }
const report = { checkedAt: new Date().toISOString(), symbol: 'BTC/USD', rest: [], stream: 'not-verified', planLimit: null, currentUsage: null };
const port = 8791;
const child = spawn(process.execPath, ['dist/server/main.js'], { env: { ...process.env, PULSE_GATEWAY_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
let exited = false; child.once('exit', () => { exited = true; });
let socket;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (exited) throw new Error('gateway');
    try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) })).ok; } catch { /* waiting for gateway startup */ }
    if (ready) break; await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error('gateway');
  for (const timeframe of ['1min', '5min']) {
    const response = await fetch(`http://127.0.0.1:${port}/api/history?symbol=BTC%2FUSD&interval=${timeframe}&outputsize=5`, { signal: AbortSignal.timeout(18000) });
    const body = await response.json();
    if (!response.ok || !Array.isArray(body.closed) || body.closed.length === 0) throw new Error('history');
    report.rest.push({ timeframe, closedBars: body.closed.length, forming: body.forming !== null, observedAt: body.observedAt });
  }
  report.stream = await new Promise((resolve, reject) => {
    socket = new WebSocket(`ws://127.0.0.1:${port}/api/stream?symbol=BTC%2FUSD`);
    const timeout = setTimeout(() => reject(new Error('stream')), 45000);
    socket.on('message', raw => {
      const event = JSON.parse(raw.toString());
      if (event.type === 'tick' && event.symbol === 'BTC/USD' && Number.isSafeInteger(event.tick.time) && Number.isFinite(event.tick.price)) { clearTimeout(timeout); resolve('price-verified'); }
      if (event.type === 'status' && event.state === 'error') { clearTimeout(timeout); reject(new Error('stream')); }
    });
    socket.on('error', () => { clearTimeout(timeout); reject(new Error('stream')); });
  });
  const usage = await fetch('https://api.twelvedata.com/api_usage', { headers: { Authorization: `apikey ${key}` }, signal: AbortSignal.timeout(15000) });
  if (usage.ok) {
    const body = await usage.json();
    if (typeof body.plan_limit === 'number') report.planLimit = body.plan_limit;
    if (typeof body.current_usage === 'number') report.currentUsage = body.current_usage;
  }
  writeFileSync('docs/PHASE_5_LIVE_VERIFICATION.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
} catch {
  console.error('Integration verification failed. Check the gateway, provider entitlement, connectivity and quota. Details suppressed.'); process.exitCode = 1;
} finally {
  socket?.terminate();
  const stopped = new Promise(resolve => { if (exited) resolve(); else child.once('exit', resolve); });
  child.kill(); await stopped;
}
