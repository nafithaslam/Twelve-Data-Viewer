import { createServer, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { TwelveDataRest } from './rest-client';
import { ProviderStream } from './provider-stream';
import { DataError, type HistoryRequest } from '../src/data/contracts';
import { TimeframeEngine } from '../src/core/timeframe-engine';
import type { Timeframe } from '../src/core/types';

export interface GatewayOptions {
  readonly key: string;
  readonly symbols?: readonly string[];
  readonly budget?: number;
  readonly allowedOrigins?: readonly string[];
  readonly fetcher?: typeof fetch;
  readonly provider?: ProviderStream;
  readonly staticDir?: string;
  readonly sdkDir?: string;
  readonly examplesDir?: string;
}
export function resolveServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const key = env.TWELVE_DATA_API_KEY?.trim() ?? '';
  const host = env.PULSE_GATEWAY_HOST?.trim() || (env.PORT || env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  const port = Number(env.PORT ?? env.PULSE_GATEWAY_PORT ?? 8787);
  const budget = Number(env.TWELVE_DATA_REST_PER_MINUTE ?? 8);
  const symbols = (env.TWELVE_DATA_SYMBOLS ?? 'BTC/USD').split(',').map(symbol => symbol.trim()).filter(Boolean);
  const allowedOrigins = [env.PULSE_ALLOWED_ORIGINS ?? '', env.RENDER_EXTERNAL_URL ?? '']
    .join(',')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid gateway port');
  return { key, host, port, budget, symbols, allowedOrigins };
}
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
} as const;
function json(response: ServerResponse, status: number, value: unknown): void { if (!response.destroyed) { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS }); response.end(JSON.stringify(value)); } }
function allowedOrigin(origin: string | undefined, extraOrigins: ReadonlySet<string>): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (extraOrigins.has(url.origin)) return true;
    return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}
export function createGateway(options: GatewayOptions) {
  const symbols = new Set(options.symbols ?? ['BTC/USD']);
  const extraOrigins = new Set((options.allowedOrigins ?? []).map(item => new URL(item).origin));
  if (!symbols.size || symbols.size > 8 || [...symbols].some(s => !/^[A-Za-z0-9./:_-]{1,64}$/.test(s))) throw new Error('Invalid configured symbols');
  const rest = new TwelveDataRest(options.key, options.budget ?? 8, options.fetcher);
  const provider = options.provider ?? new ProviderStream(options.key);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  let destroyed = false;
  const server = createServer(async (request, response) => {
    if (destroyed) { json(response, 503, { code: 503 }); return; }
    if (!allowedOrigin(request.headers.origin, extraOrigins)) { json(response, 403, { code: 403 }); return; }
    let url: URL;
    try { url = new URL(request.url ?? '/', 'http://127.0.0.1'); } catch { json(response, 400, { code: 400 }); return; }
    if (request.method !== 'GET') { json(response, 405, { code: 405 }); return; }
    if (url.pathname === '/api/health') { json(response, 200, { status: 'ok', symbols: [...symbols] }); return; }
    if (url.pathname === '/api/resources') {
      json(response, 200, {
        checkedAt: Date.now(),
        rest: rest.metrics(),
        stream: provider.metrics(),
        browserClients: sockets.clients.size,
        maxBrowserClients: 16,
        configuredSymbols: symbols.size,
        providerHeadroom: 'unknown',
      });
      return;
    }
    if (url.pathname === '/api/history') {
      const abort = new AbortController();
      const cancel = (): void => { if (!response.writableEnded) abort.abort(); };
      response.once('close', cancel);
      try {
        const symbol = url.searchParams.get('symbol') ?? 'BTC/USD', timeframe = (url.searchParams.get('interval') ?? '1min') as Timeframe;
        const outputsize = Number(url.searchParams.get('outputsize') ?? 300);
        const from = url.searchParams.has('from') ? Number(url.searchParams.get('from')) : undefined;
        const to = url.searchParams.has('to') ? Number(url.searchParams.get('to')) : undefined;
        TimeframeEngine.duration(timeframe);
        if (!symbols.has(symbol) || !Number.isInteger(outputsize) || outputsize < 1 || outputsize > 5000 || (from !== undefined && (!Number.isSafeInteger(from) || from < 0 || from > Date.now()))) throw new DataError(400);
        if (to !== undefined && (!Number.isSafeInteger(to) || to <= (from ?? 0) || to > Date.now())) throw new DataError(400);
        const query: HistoryRequest = { symbol, timeframe, outputsize, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
        json(response, 200, await rest.history(query, abort.signal));
      } catch (error) {
        const code = error instanceof DataError ? error.code : 400;
        const retryAfter = error instanceof DataError ? error.retryAfter : 0;
        if (retryAfter > 0) response.setHeader('Retry-After', String(retryAfter));
        json(response, code >= 400 && code <= 599 ? code : 502, { code, retryAfter });
      } finally { response.removeListener('close', cancel); }
      return;
    }
    const asset = url.pathname.startsWith('/sdk/') && options.sdkDir ? { root: options.sdkDir, path: url.pathname.slice(4) } : (url.pathname === '/examples' || url.pathname.startsWith('/examples/')) && options.examplesDir ? { root: options.examplesDir, path: url.pathname.replace(/^\/examples/, '') || '/index.html' } : options.staticDir && !url.pathname.startsWith('/api/') ? { root: options.staticDir, path: url.pathname } : null;
    if (asset) {
      try {
        const root = resolve(asset.root), file = resolve(root, '.' + decodeURIComponent(asset.path === '/' ? '/index.html' : asset.path));
        const extension = extname(file), mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
        if (!file.startsWith(root + sep) || !mime[extension]) throw new Error();
        const body = await readFile(file); response.writeHead(200, { 'Content-Type': mime[extension], ...SECURITY_HEADERS }); response.end(body); return;
      } catch { /* sanitized missing-file response */ }
    }
    json(response, 404, { code: 404 });
  });
  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1'); const symbol = url.searchParams.get('symbol') ?? 'BTC/USD';
      if (destroyed || url.pathname !== '/api/stream' || !symbols.has(symbol) || !allowedOrigin(request.headers.origin, extraOrigins) || sockets.clients.size >= 16) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
      sockets.handleUpgrade(request, socket, head, client => {
        const unsubscribe = provider.subscribe(symbol, event => {
          if (client.readyState !== WebSocket.OPEN) return;
          if (client.bufferedAmount > 1048576) { client.terminate(); return; }
          client.send(JSON.stringify(event));
        });
        client.on('error', () => { /* close removes subscription */ });
        client.once('close', unsubscribe);
        client.on('message', () => { client.close(1008, 'Read-only stream'); });
      });
    } catch { socket.destroy(); }
  });
  const heartbeat = setInterval(() => { for (const client of sockets.clients) { if (client.readyState === WebSocket.OPEN) { if (client.bufferedAmount > 1048576) client.terminate(); else client.send('{"type":"heartbeat"}'); } } }, 15000);
  return {
    server,
    close: async (): Promise<void> => {
      if (destroyed) return; destroyed = true; clearInterval(heartbeat);
      for (const client of sockets.clients) client.terminate();
      provider.destroy(); rest.destroy();
      await new Promise<void>(done => sockets.close(() => done()));
      if (server.listening) await new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); });
    },
  };
}
