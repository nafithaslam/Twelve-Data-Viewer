import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const port = 8793;
const child = spawn(process.execPath, ['dist/server/main.js'], { env: { ...process.env, PULSE_GATEWAY_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
let exited = false; child.once('exit', () => { exited = true; });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (exited) throw new Error();
    try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) })).ok; } catch { /* gateway startup */ }
    if (ready) break; await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error();
  const initial = await fetch(`http://127.0.0.1:${port}/api/history?symbol=BTC%2FUSD&interval=1min&outputsize=5`, { signal: AbortSignal.timeout(18000) });
  const history = await initial.json();
  if (!initial.ok || !Array.isArray(history.closed) || history.closed.length < 2) throw new Error();
  const from = history.closed[1].time, to = from + 60000;
  const checked = await fetch(`http://127.0.0.1:${port}/api/history?symbol=BTC%2FUSD&interval=1min&outputsize=5&from=${from}&to=${to}`, { signal: AbortSignal.timeout(18000) });
  const data = await checked.json();
  if (!checked.ok || data.closed.length !== 1 || data.closed[0].time !== from || data.windowLimited) throw new Error();
  const report = { checkedAt: new Date().toISOString(), symbol: 'BTC/USD', timeframe: '1min', requestedWindow: { from, to }, initialClosedBars: history.closed.length, returnedClosedBars: data.closed.length, exactTimestampMatched: true, windowLimited: data.windowLimited, note: 'Verified a targeted request for an existing closed slot. No provider outage was induced.' };
  writeFileSync('docs/PHASE_6_RECOVERY_VERIFICATION.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
} catch {
  console.error('Targeted recovery-window verification failed. Check gateway, provider entitlement, quota and connectivity. Details suppressed.'); process.exitCode = 1;
} finally {
  const stopped = new Promise(resolve => { if (exited) resolve(); else child.once('exit', resolve); }); child.kill(); await stopped;
}
