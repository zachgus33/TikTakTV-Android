import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { torboxGateway } from './torbox.mjs';

const port = Number(process.env.PORT || 8000);
const assets = new URL('../dist/', import.meta.url);
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', LICENSE: 'text/plain' };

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
        method: request.method,
        headers: request.headers,
        body: request.method === 'POST' ? body : undefined
      }));
      response.writeHead(result.status, Object.fromEntries(result.headers)).end(await result.text());
      return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!/^[a-z][a-z0-9.-]+$/i.test(name)) {
      response.writeHead(404).end();
      return;
    }
    const bytes = await readFile(new URL(name, assets));
    response.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)] || 'application/octet-stream' });
    response.end(bytes);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('TikTakTV running at http://127.0.0.1:' + port));
