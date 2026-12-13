import { existsSync } from 'node:fs';
import { createGateway, resolveServerConfig } from './gateway';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const config = resolveServerConfig(process.env);
if (!config.key) { console.error('Set TWELVE_DATA_API_KEY in the runtime environment or .env.local before starting the gateway.'); process.exit(2); }
const gateway = createGateway({
  key: config.key,
  budget: config.budget,
  symbols: config.symbols,
  allowedOrigins: config.allowedOrigins,
  staticDir: 'dist/demo',
  sdkDir: 'dist/sdk',
  examplesDir: 'dist/examples',
});
gateway.server.listen(config.port, config.host, () => console.log(`Twelve Data Viewer gateway listening on http://${config.host}:${config.port}`));
gateway.server.on('error', () => { console.error('Gateway listener failed. Check the local port.'); void gateway.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void gateway.close(); });
