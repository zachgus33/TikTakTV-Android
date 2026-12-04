import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { torboxGateway } from './torbox.mjs';

const port = Number(process.env.PORT || 8000);
const assets = resolve(fileURLToPath(new URL('../client/dist/', import.meta.url)));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };

createServer(async (request, response) => {
  try {
    const origin = 'http://127.0.0.1:' + port;
    const url = new URL(request.url, origin);
    if (url.pathname.startsWith('/api/torbox/')) {
      if (request.headers.origin !== origin) {
        response.writeHead(403).end();
        return;
      }
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 4096) {
          response.writeHead(413).end();
          return;
        }
      }
      const result = await torboxGateway(new Request(url, {
        method: request.method, headers: request.headers,
        body: request.method === 'POST' ? body : undefined
      }));
      response.writeHead(result.status, Object.fromEntries(result.headers)).end(await result.text());
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end();
      return;
    }
    const name = decodeURIComponent(url.pathname);
    let path = resolve(assets, '.' + name);
    if (!path.startsWith(assets + sep)) {
      if (path !== assets) { response.writeHead(404).end(); return; }
      path = resolve(assets, 'index.html');
    }
    let bytes;
    try { bytes = await readFile(path); }
    catch (error) {
      if (error.code !== 'ENOENT' || extname(path)) throw error;
      path = resolve(assets, 'index.html');
      bytes = await readFile(path);
    }
    response.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('TikTakTV running at http://127.0.0.1:' + port));
