import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';

export function publicMediaAddress(address) {
  if (isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 ||
      a === 172 && b >= 16 && b <= 31 || a === 192 && [0,168].includes(b) ||
      a === 100 && b >= 64 && b <= 127 || a === 198 && [18,19].includes(b));
  }
  // Globally routed IPv6 only. This excludes loopback, mapped IPv4, local,
  // link-local, NAT64 and multicast addresses, including their encoded forms.
  return isIP(address) === 6 && /^[23]/i.test(address) && !/^2002:|^2001:(?:0:|db8:)/i.test(address);
}

// Resolve and pin each connection to the addresses we checked. A DNS name
// changing between validation and connect cannot turn a public media URL into
// a request to an internal service. Redirects are handled by mediaGateway.
export function fetchRegisteredMedia(target, options) {
  const url = new URL(target);
  const privateAllowed = process.env.TIKTAKTV_ALLOW_PRIVATE_MEDIA === '1';
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    if (!privateAllowed && isIP(hostname) && !publicMediaAddress(hostname)) { reject(new Error('Private media address refused.')); return; }
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, { method: options.method, headers: Object.fromEntries(options.headers), signal: options.signal,
      lookup(host, settings, done) {
        lookup(host, { all: true, verbatim: true }, (error, addresses) => {
          if (error) return done(error);
          const allowed = addresses.filter(entry => privateAllowed || publicMediaAddress(entry.address));
          if (!allowed.length || allowed.length !== addresses.length) return done(new Error('Private media address refused.'));
          if (settings.all) done(null, allowed);
          else {
            const chosen = allowed.find(entry => !settings.family || entry.family === settings.family) || allowed[0];
            done(null, chosen.address, chosen.family);
          }
        });
      }
    }, response => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(response.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      let stream = response;
      const encoding = headers.get('content-encoding');
      if (encoding === 'gzip') stream = response.pipe(createGunzip());
      else if (encoding === 'deflate') stream = response.pipe(createInflate());
      else if (encoding === 'br') stream = response.pipe(createBrotliDecompress());
      response.on('error', error => stream.destroy(error));
      if (stream !== response) stream.on('close', () => response.destroy());
      const noBody = options.method === 'HEAD' || [204,205,304].includes(response.statusCode);
      if (noBody) response.resume();
      resolve(new Response(noBody ? null : Readable.toWeb(stream), { status: response.statusCode, headers }));
    });
    request.on('error', reject);
    request.end();
  });
}
