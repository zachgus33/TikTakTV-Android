import { createHash, randomBytes } from 'node:crypto';
import { audioAvailable, convertedAudio } from './audio.mjs';
import { fetchRegisteredMedia } from './media-fetch.mjs';

const sources = new Map();
const sourceKeys = new Map();
let nextSweep = 0;
const lifetime = 2 * 3600000;
const requestHeaders = new Set(['accept', 'authorization', 'cookie', 'origin', 'referer', 'user-agent']);
function admit(value, origin) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (url.origin === origin && url.pathname.startsWith('/api/media/')) ||
      ['169.254.169.254', 'metadata.google.internal'].includes(url.hostname)) throw new Error('Invalid media address.');
  return url;
}
function register(url, headers, origin) {
  admit(url, origin);
  const now = Date.now();
  if (now >= nextSweep || sources.size >= 20000) {
    for (const [key, entry] of sources) if (entry.expires < now) { sources.delete(key);sourceKeys.delete(entry.key); }
    nextSweep = now + 60000;
  }
  const key = createHash('sha256').update(JSON.stringify([origin, String(url), [...new Headers(headers)].sort()])).digest('hex');
  const previous = sources.get(sourceKeys.get(key));
  if (previous) { previous.expires = now + lifetime;return previous.path; }
  if (sources.size >= 20000) throw new Error('Too many media requests.');
  const token = randomBytes(24).toString('hex');
  const extension = /\.[a-z0-9]{2,6}$/i.exec(new URL(url).pathname)?.[0] || '.bin';
  const path = '/api/media/' + token + '/stream' + extension;
  sources.set(token, { key, path, url: String(url), headers, expires: now + lifetime });
  sourceKeys.set(key, token);
  return path;
}
export async function mediaGateway(request) {
  const origin = new URL(request.url).origin;
  const path = new URL(request.url).pathname;
  if (path === '/api/media/register') {
    if (request.method !== 'POST' || request.headers.get('origin') !== origin ||
        !request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 403 });
    try {
      const text = await request.text();
      if (text.length > 16384) return new Response(null, { status: 413 });
      const body = JSON.parse(text);
      const headers = {};
      for (const [key, value] of Object.entries(body.headers || {})) {
        if (requestHeaders.has(key.toLowerCase()) && typeof value === 'string' && !/[\r\n]/.test(value)) headers[key] = value;
      }
      const url = register(body.url, headers, origin);
      return Response.json({ url, audioUrl: audioAvailable ? url.replace(/stream\.[^/]+$/, 'audio.pcm') : undefined },
        { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return Response.json({ error: 'Could not prepare this media source.' }, { status: 400 });
    }
  }
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
  const entry = sources.get(path.split('/')[3]);
  if (!entry || entry.expires < Date.now()) return new Response(null, { status: 410 });
  entry.expires = Date.now() + lifetime;
  if (path.endsWith('/audio.pcm')) {
    const source = new URL('/api/media/' + path.split('/')[3] + '/stream.bin', origin).href;
    return convertedAudio(request, source);
  }
  const controller = new AbortController();
  request.signal.addEventListener('abort', () => controller.abort(), { once: true });
  const timeout = setTimeout(() => controller.abort(), 20000);
  let upstream;
  let effectiveHeaders;
  let target = entry.url;
  try {
    const headers = new Headers(entry.headers);
    headers.set('Accept-Encoding', 'identity');
    effectiveHeaders = headers;
    if (request.headers.has('range')) headers.set('Range', request.headers.get('range'));
    if (request.headers.has('if-range')) headers.set('If-Range', request.headers.get('if-range'));
    for (let redirects = 0; redirects <= 5; redirects++) {
      admit(target, origin);
      upstream = await fetchRegisteredMedia(target, { headers, method: request.method, signal: controller.signal });
      if (![301,302,303,307,308].includes(upstream.status)) break;
      const location = upstream.headers.get('location');
      await upstream.body?.cancel();
      if (!location || redirects === 5) throw new Error();
      const next = new URL(location, target);
      if (next.origin !== new URL(target).origin) { headers.delete('Authorization'); headers.delete('Cookie'); }
      target = next.href;
    }
  } catch {
    return new Response(null, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  for (const key of ['content-type', 'content-range', 'accept-ranges', 'content-length', 'etag', 'last-modified']) {
    if (upstream.headers.has(key)) headers.set(key, upstream.headers.get(key));
  }
  if (upstream.headers.has('content-encoding')) {
    headers.delete('content-length');
    headers.set('X-Content-Decoded', upstream.headers.get('content-encoding'));
  }
  const sourceRead = path.endsWith('/source');
  if (sourceRead) headers.set('Content-Location', target);
  if (request.method === 'HEAD') return new Response(null, { status: upstream.status, headers });
  const hls = !sourceRead && (/\.m3u8(?:$|\?)/i.test(target) || /mpegurl/i.test(headers.get('content-type') || ''));
  if (upstream.ok && hls) {
    let body = '';
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      body += decoder.decode(chunk.value, { stream: true });
      if (body.length > 8 * 1024 * 1024) { await reader.cancel(); return new Response(null, { status: 502 }); }
    }
    body += decoder.decode();
    try {
      const inherited = Object.fromEntries(Array.from(effectiveHeaders).filter(([key]) => requestHeaders.has(key)));
      const rewrite = value => {
        const next = new URL(value, target);
        const headers = new Headers(inherited);
        if (next.origin !== new URL(target).origin) { headers.delete('Authorization');headers.delete('Cookie'); }
        return register(next.href, Object.fromEntries(headers), origin);
      };
      body = body.split(/\r?\n/).map(line => line.startsWith('#') ?
        line.replace(/URI="([^"]+)"/g, (_, uri) => 'URI="' + rewrite(uri) + '"') :
        line.trim() ? rewrite(line.trim()) : line).join('\n');
    } catch { return new Response(null, { status: 502 }); }
    headers.delete('content-length');
    headers.set('content-type', 'application/vnd.apple.mpegurl');
    return new Response(body, { status: upstream.status, headers });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
