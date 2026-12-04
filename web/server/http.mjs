import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { mediaGateway } from './media.mjs';
import { integrationGateway } from './integrations.mjs';
import { torboxGateway } from './torbox.mjs';

try { loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url))); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

export async function handleAppApi(request, response, origin) {
  const url = new URL(request.url, origin);
  if (url.pathname === '/oauth/anilist-client.mjs' && request.method === 'GET') {
    const bytes = await readFile(new URL('../shared/anilist-auth.mjs', import.meta.url));
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(bytes);
    return true;
  }
  if (['/oauth/anilist', '/anilist-callback.html', '/anilist-tv-callback.html'].includes(url.pathname) && request.method === 'GET') {
    const bytes = await readFile(new URL('./anilist-callback.html', import.meta.url));
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }).end(bytes);
    return true;
  }
  const handler = url.pathname === '/api/integrations' ? integrationGateway :
    url.pathname.startsWith('/api/media/') ? mediaGateway : url.pathname.startsWith('/api/torbox/') ? torboxGateway : null;
  if (!handler) return false;
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.origin !== origin) {
    response.writeHead(403).end();return true;
  }
  let body = '';
  if (request.method === 'POST') {
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 65536) { response.writeHead(413).end();return true; }
    }
  }
  const controller = new AbortController();
  response.on('close', () => controller.abort());
  const result = await handler(new Request(url, { method: request.method, headers: request.headers, signal: controller.signal,
    body: request.method === 'POST' ? body : undefined }));
  response.writeHead(result.status, Object.fromEntries(result.headers));
  if (result.body) await pipeline(Readable.fromWeb(result.body), response);
  else response.end();
  return true;
}
