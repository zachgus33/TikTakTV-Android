'use strict';

// Provider APIs and playlists often omit CORS headers or use plain HTTP.
// Keep credentials in the request body and use the same server as playback.
async function prepareProviderPlayback(value, options = {}) {
  const source = new URL(value, location.href);
  if (!['http:', 'https:'].includes(source.protocol)) throw new Error('Invalid provider address.');
  const timeout = AbortSignal.timeout(10000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let prepared;
  try {
    prepared = await fetch('/api/media/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: source.href }), signal
    });
  } catch {
    throw new Error('Could not reach TikTakTV. Reload the page and retry.');
  }
  if (!prepared.ok) throw new Error('TikTakTV could not prepare this source. Please retry.');
  const registered = await prepared.json();
  const target = new URL(registered.url, location.origin);
  if (target.origin !== location.origin || !target.pathname.startsWith('/api/media/')) throw new Error('Invalid playback address.');
  return target.href;
}

async function readProviderSource(value, options = {}) {
  const source = new URL(value, location.href);
  const timeout = AbortSignal.timeout(30000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const registered = await prepareProviderPlayback(source, { signal });
  // Source reads must retain the original channel URLs. HLS playback reads
  // instead rewrite segments to short-lived relay URLs.
  const path = registered.replace(/\/stream\.[^/]+$/, '/source');
  const response = await fetch(path, {
    cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer', signal
  });
  if (!response.ok) throw new Error('Provider returned HTTP ' + response.status + '.');
  return { response, sourceUrl: response.headers.get('content-location') || source.href };
}
