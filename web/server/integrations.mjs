export const providers = {
  trakt: { name: 'Trakt', base: 'https://api.trakt.tv', env: 'TRAKT', auth: 'device' },
  simkl: { name: 'Simkl', base: 'https://api.simkl.com', env: 'SIMKL', auth: 'device' },
  mdblist: { name: 'MDBList', base: 'https://api.mdblist.com', env: 'MDBLIST', auth: 'device' },
  anilist: { name: 'AniList', base: 'https://graphql.anilist.co', env: 'ANILIST', auth: 'pin' },
  wetrakr: { name: 'WeTrakr', base: 'https://api.wetrakr.com', env: 'WETRAKR', auth: 'device' },
  publicmetadb: { name: 'PublicMetaDB', base: 'https://publicmetadb.com', auth: 'key' }
};
const allowed = {
  trakt: /^\/(?:users\/settings|sync\/(?:watchlist|playback|watched|history)(?:\/(?:movies|shows|episodes|remove))?|scrobble\/(?:start|pause|stop))$/,
  simkl: /^\/(?:users\/settings|sync\/(?:all-items(?:\/(?:movies|shows|anime))?|playback|history(?:\/remove)?)|scrobble\/(?:start|pause|stop))$/,
  mdblist: /^\/(?:user|watchlist\/items|sync\/(?:playback|watched|history)|scrobble\/(?:start|pause|stop))$/,
  wetrakr: /^\/(?:account\/settings|sync\/(?:tracking\/(?:planning|watching|playing|watched|waiting|paused|dropped)\/(?:movies|shows|episodes)|history(?:\/remove)?)|scrobble\/(?:start|pause|stop))$/,
  publicmetadb: /^\/api\/external\/(?:lists(?:\/[a-zA-Z0-9_-]+(?:\/items(?:\/[a-zA-Z0-9_-]+)?)?)?|resume(?:\/[a-zA-Z0-9_-]+)?|watched|ratings|skips)$/,
  anilist: /^\/$/
};
function text(value) { return typeof value === 'string' && value.length <= 16384 && !/[\r\n]/.test(value) ? value.trim() : ''; }
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function integrationGateway(request, options = {}) {
  const env = options.env || process.env;
  const fetcher = options.fetch || fetch;
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin ||
      !request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Request refused.' }, 403);
  let input;
  try { const body = await request.text(); if (body.length > 65536) return json({ error: 'Request too large.' }, 413); input = JSON.parse(body); }
  catch { return json({ error: 'Invalid request.' }, 400); }
  if (input.action === 'config') return json(Object.fromEntries(Object.entries(providers).map(([id, provider]) =>
    [id, { name: provider.name, auth: provider.auth, clientId: text(env[provider.env + '_CLIENT_ID']),
      ready: provider.auth === 'key' || !!text(env[provider.env + '_CLIENT_ID']) &&
        (id !== 'trakt' || !!text(env.TRAKT_CLIENT_SECRET)) }])));
  const provider = Object.hasOwn(providers, input.provider) ? providers[input.provider] : null;
  if (!provider) return json({ error: 'Unknown tracking service.' }, 400);
  const clientId = text(input.connection?.client_id) || text(env[provider.env + '_CLIENT_ID']);
  const clientSecret = clientId === text(env[provider.env + '_CLIENT_ID']) ? text(env[provider.env + '_CLIENT_SECRET']) : '';
  const token = text(input.connection?.access_token || input.connection?.api_key);
  const headers = { Accept: 'application/json', 'User-Agent': 'TikTakTV/1.0' };
  if (input.provider === 'trakt') { headers['trakt-api-key'] = clientId; headers['trakt-api-version'] = '2'; }
  if (input.provider === 'simkl') headers['simkl-api-key'] = clientId;
  if (input.provider === 'wetrakr') { headers['wetrakr-api-key'] = clientId; headers['wetrakr-api-version'] = '1'; }
  if (token && !(input.provider === 'mdblist' && input.connection?.api_key)) headers.Authorization = 'Bearer ' + token;
  const send = async (path, method = 'GET', body, form = false) => {
    const base = input.provider === 'trakt' && path.startsWith('/oauth/') ? 'https://auth.trakt.tv' : provider.base;
    const target = new URL(path, base);
    if (target.origin !== base || /\\|\.\./.test(path)) throw new Error('Invalid service route.');
    if (input.provider === 'mdblist' && input.connection?.api_key) target.searchParams.set('apikey', text(input.connection.api_key));
    if (input.provider === 'simkl' && !path.startsWith('/oauth')) {
      target.searchParams.set('client_id', clientId);
      target.searchParams.set('app-name', 'TikTakTV');
      target.searchParams.set('app-version', '1.0');
    }
    const response = await fetcher(target, { method, headers: { ...headers,
      ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) },
      body: body ? form ? new URLSearchParams(Object.fromEntries(Object.entries(body).filter(([,value]) => value !== undefined))).toString() : JSON.stringify(body) : undefined,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]), redirect: 'error' });
    const result = await response.json().catch(() => ({}));
    return { response, result };
  };
  try {
    if (input.action === 'request') {
      const path = text(input.path), method = input.method || 'GET';
      if (!token || !['GET', 'POST', 'DELETE'].includes(method) || !allowed[input.provider].test(path.split('?')[0]))
        return json({ error: 'Invalid service operation or missing credentials.' }, 400);
      const { response, result } = await send(path, method, input.body);
      if (!response.ok) return json({ error: provider.name + ' request failed (HTTP ' + response.status + ').',
        retryAfter: response.headers.get('retry-after') }, response.status);
      if (result?.errors?.length) return json({ error: provider.name + ' could not complete this request.' }, 400);
      return json({ data: result, pageCount: response.headers.get('x-pagination-page-count') });
    }
    if (!clientId) return json({ error: 'Configure ' + provider.env + '_CLIENT_ID on the TikTakTV server, or enter your app client ID.' }, 409);
    if (input.action === 'begin') {
      if (input.provider === 'anilist') {
        const state = text(input.state);
        if (!/^[a-zA-Z0-9-]{16,128}$/.test(state)) return json({ error: 'Invalid authorization state.' }, 400);
        const redirect = text(env.ANILIST_REDIRECT_URI) || new URL('/anilist-callback.html', request.url).href;
        const target = new URL(redirect);
        const siteOrigin = new URL(request.url).origin;
        const ownCallback = target.origin === siteOrigin && ['/oauth/anilist', '/anilist-callback.html'].includes(target.pathname);
        const registeredCallback = redirect === 'https://www.tiktaktv.me/anilist-callback.html';
        if (target.search || target.hash || target.username || target.password ||
            !ownCallback && !registeredCallback && redirect !== 'https://anilist.co/api/v2/oauth/pin')
          return json({ error: 'Set ANILIST_REDIRECT_URI to the registered TikTakTV website callback or AniList’s auth-pin address.' }, 409);
        const query = new URLSearchParams({ client_id: clientId, response_type: 'token', redirect_uri: redirect, state });
        const pinClientId = text(env.ANILIST_PIN_CLIENT_ID);
        const pinQuery = pinClientId && new URLSearchParams({ client_id: pinClientId, response_type: 'token',
          redirect_uri: 'https://anilist.co/api/v2/oauth/pin' });
        return json({ verification_uri: 'https://anilist.co/api/v2/oauth/authorize?' + query,
          client_id: clientId, manual: true, automatic: target.origin === siteOrigin, redirect_uri: redirect,
          token_uri: pinQuery ? 'https://anilist.co/api/v2/oauth/authorize?' + pinQuery : undefined,
          token_client_id: pinClientId || undefined });
      }
      let authVersion;
      let started;
      if (input.provider === 'simkl') {
        started = await send('/oauth2/device', 'POST', { client_id: clientId, scope: 'media:read media:write' }, true);
        authVersion = 'v2';
        if (!started.response.ok && started.result.error === 'invalid_client' && /not enabled|v1/i.test(started.result.message || started.result.error_description || '')) {
          started = await send('/oauth/pin?client_id=' + encodeURIComponent(clientId));
          authVersion = 'v1';
        }
      }
      const { response, result } = started || (
        input.provider === 'mdblist' ? await send('/oauth/device-authorization/', 'POST', { client_id: clientId, scope: 'write' }, true) :
          await send('/oauth/device/code', 'POST', { client_id: clientId }));
      if (!response.ok) return json({ error: provider.name + ' could not start sign-in (HTTP ' + response.status + ').' }, response.status);
      const verification = result.verification_uri_complete || result.verification_url || result.verification_uri;
      const approval = new URL(verification);
      const trusted = { trakt: 'trakt.tv', simkl: 'simkl.com', mdblist: 'mdblist.com', wetrakr: 'wetrakr.com' }[input.provider];
      if (approval.protocol !== 'https:' || !(approval.hostname === trusted || approval.hostname.endsWith('.' + trusted)) || !result.user_code)
        throw new Error('Invalid sign-in response.');
      return json({ ...result, auth_version: authVersion, client_id: clientId, verification_uri: approval.href });
    }
    if (input.action === 'poll') {
      const code = text(input.code);
      if (!/^[\w-]{1,512}$/.test(code)) return json({ error: 'Invalid sign-in code.' }, 400);
      const { response, result } = input.provider === 'simkl' ? input.connection?.auth_version === 'v1'
        ? await send('/oauth/pin/' + encodeURIComponent(code) + '?client_id=' + encodeURIComponent(clientId))
        : await send('/oauth2/token', 'POST', { client_id: clientId, client_secret: clientSecret || undefined,
          device_code: code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, true) :
        input.provider === 'mdblist' ? await send('/oauth/token/', 'POST', { client_id: clientId, device_code: code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code', scope: 'write' }, true) :
          await send(input.provider === 'trakt' ? '/oauth/device/token' : '/oauth/device/token', 'POST',
            { client_id: clientId, client_secret: clientSecret || undefined, code, device_code: code });
      if (result.access_token) return json({ connection: { access_token: result.access_token, refresh_token: result.refresh_token,
        expires_at: result.expires_in ? Date.now() + Number(result.expires_in) * 1000 : undefined, client_id: clientId,
        scope: result.scope, auth_version: input.connection?.auth_version,
        enabled: !(input.provider === 'simkl' && result.scope && !result.scope.split(' ').includes('media:write')) } });
      if (result.error === 'authorization_pending' || result.error === 'slow_down' ||
          input.provider === 'simkl' && ['OK','KO'].includes(result.result) || [400,429].includes(response.status) && (!result.error || /pending|slow/i.test(result.error)))
        return json({ pending: true, slow: response.status === 429 || result.error === 'slow_down' });
      return json({ error: provider.name + ' sign-in was denied or expired. Start again.' }, 400);
    }
    if (input.action === 'refresh') {
      const refresh = text(input.connection?.refresh_token);
      if (!refresh || input.provider === 'anilist' || input.provider === 'publicmetadb')
        return json({ error: 'Reconnect this service to renew access.' }, 401);
      const { response, result } = await send(input.provider === 'simkl' ? '/oauth2/token' : input.provider === 'wetrakr' ? '/oauth/token/refresh' :
        input.provider === 'mdblist' ? '/oauth/token/' : '/oauth/token', 'POST', {
        client_id: clientId, client_secret: clientSecret || undefined, refresh_token: refresh, grant_type: 'refresh_token', redirect_uri: 'urn:ietf:wg:oauth:2.0:oob'
      }, ['mdblist','simkl'].includes(input.provider));
      if (!response.ok || !result.access_token) return json({ error: 'Reconnect ' + provider.name + ' to renew access.' }, 401);
      return json({ connection: { ...input.connection, access_token: result.access_token,
        refresh_token: result.refresh_token || refresh, expires_at: Date.now() + Number(result.expires_in || 3600) * 1000 } });
    }
    return json({ error: 'Unknown operation.' }, 400);
  } catch { return json({ error: provider.name + ' could not be reached. Try again.' }, 502); }
}
