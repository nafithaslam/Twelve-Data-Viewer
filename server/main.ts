import { existsSync } from 'node:fs';
import { createGateway } from './gateway';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const key = process.env.TWELVE_DATA_API_KEY?.trim();
if (!key) { console.error('Set TWELVE_DATA_API_KEY in .env.local before starting the gateway.'); process.exit(2); }
const port = Number(process.env.PULSE_GATEWAY_PORT ?? 8787);
const budget = Number(process.env.TWELVE_DATA_REST_PER_MINUTE ?? 8);
const symbols = (process.env.TWELVE_DATA_SYMBOLS ?? 'BTC/USD').split(',').map(symbol => symbol.trim());
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid gateway port');
const gateway = createGateway({ key, budget, symbols, staticDir: 'dist/demo', sdkDir: 'dist/sdk', examplesDir: 'dist/examples' });
gateway.server.listen(port, '127.0.0.1', () => console.log(`PulseChart gateway listening on http://127.0.0.1:${port}`));
gateway.server.on('error', () => { console.error('Gateway listener failed. Check the local port.'); void gateway.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void gateway.close(); });
