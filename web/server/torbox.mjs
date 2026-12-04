const base = 'https://api.torbox.app/v1/api/torrents/';

export async function torboxGateway(request, upstreamFetch = fetch) {
  const path = new URL(request.url).pathname;
  if (request.method !== 'POST') return reply(405);
  if (path !== '/api/torbox/library' && path !== '/api/torbox/play') return reply(404);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415);

  let data;
  try {
    data = JSON.parse(await request.text());
  } catch {
    return reply(400);
  }
  const key = data?.apiKey;
  if (typeof key !== 'string' || !/^[!-~]{1,512}$/.test(key)) return reply(400);

  let target;
  const headers = { Authorization: 'Bearer ' + key };
  if (path.endsWith('/library')) {
    target = new URL('mylist?limit=100', base);
  } else {
    if (!Number.isSafeInteger(data.torrentId) || data.torrentId < 0 ||
        !Number.isSafeInteger(data.fileId) || data.fileId < 0) return reply(400);
    target = new URL('requestdl', base);
    target.search = new URLSearchParams({
      token: key,
      torrent_id: data.torrentId,
      file_id: data.fileId,
      redirect: 'false'
    });
  }

  try {
    const upstream = await upstreamFetch(target, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) return reply(upstream.status);
    const body = await upstream.json();
    if (!body.success) return reply(502);
    return Response.json({ success: true, data: body.data }, {
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch {
    return reply(502);
  }
}

function reply(status) {
  return Response.json({ success: false }, { status, headers: { 'Cache-Control': 'no-store' } });
}
