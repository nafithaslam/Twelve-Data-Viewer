import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// Local static test fixture. It has no provider client and never reads credentials.
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1:4180');
    if (url.pathname === '/health') { response.end('ok'); return; }
    const sdk = url.pathname.startsWith('/sdk/'), examples = url.pathname.startsWith('/examples/');
    if (!sdk && !examples) throw new Error();
    const root = resolve(sdk ? 'dist/sdk' : 'dist/examples'), relative = url.pathname.slice(sdk ? 4 : 9);
    const file = resolve(root, '.' + decodeURIComponent(relative === '/' ? '/index.html' : relative));
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[extname(file)];
    if (!file.startsWith(root + sep) || !mime) throw new Error();
    response.writeHead(200, { 'Content-Type': mime }); response.end(await readFile(file));
  } catch { response.writeHead(404); response.end('Not found'); }
});
server.listen(4180, '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { server.close(); server.closeAllConnections(); });
