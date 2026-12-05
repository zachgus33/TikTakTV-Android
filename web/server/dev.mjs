import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { handleAppApi } from './http.mjs';
import { requestOrigin } from './origin.mjs';

const port = Number(process.env.PORT || 8000);
const assets = resolve(fileURLToPath(new URL('../client/dist/', import.meta.url)));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.webmanifest': 'application/manifest+json', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };

createServer(async (request, response) => {
  try {
    const origin = requestOrigin(request.headers.host, port, process.env.TIKTAKTV_ORIGIN);
    const url = new URL(request.url, origin);
    if (await handleAppApi(request, response, origin)) return;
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
    if (response.headersSent) response.destroy();
    else response.writeHead(error.status === 400 ? 400 : error.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, process.env.TIKTAKTV_HOST || '127.0.0.1', () => console.log('TikTakTV running on port ' + port));
