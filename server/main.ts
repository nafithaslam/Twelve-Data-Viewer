import { existsSync } from 'node:fs';
import { createGateway } from './gateway';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const key = process.env.TWELVE_DATA_API_KEY?.trim();
if (!key) { console.error('Set TWELVE_DATA_API_KEY in the runtime environment or .env.local before starting the gateway.'); process.exit(2); }
const host = process.env.PULSE_GATEWAY_HOST?.trim() || '127.0.0.1';
const port = Number(process.env.PULSE_GATEWAY_PORT ?? 8787);
const budget = Number(process.env.TWELVE_DATA_REST_PER_MINUTE ?? 8);
const symbols = (process.env.TWELVE_DATA_SYMBOLS ?? 'BTC/USD').split(',').map(symbol => symbol.trim()).filter(Boolean);
const allowedOrigins = (process.env.PULSE_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid gateway port');
const gateway = createGateway({ key, budget, symbols, allowedOrigins, staticDir: 'dist/demo', sdkDir: 'dist/sdk', examplesDir: 'dist/examples' });
gateway.server.listen(port, host, () => console.log(`PulseChart gateway listening on http://${host}:${port}`));
gateway.server.on('error', () => { console.error('Gateway listener failed. Check the local port.'); void gateway.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void gateway.close(); });
