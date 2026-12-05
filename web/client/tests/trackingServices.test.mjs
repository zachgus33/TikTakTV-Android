import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTrackingRows, trackingTarget, sendTrackingProgress, trackingTokenExpiry, connectionFor, shouldReportTracking } from '../src/lib/trackingServices.ts';
import { integrationGateway } from '../../server/integrations.mjs';

const request = body => new Request('http://localhost/api/integrations', { method: 'POST',
  headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(body) });
test('sign-in availability requires usable server registrations and never returns private secrets', async () => {
  const read = async env => (await integrationGateway(request({action:'config'}),{env})).json();
  const incomplete = await read({TRAKT_CLIENT_ID:'owned-app'});
  assert.equal(incomplete.trakt.ready,false);
  assert.equal(incomplete.mdblist.ready,false);
  assert.equal(incomplete.wetrakr.ready,false);
  assert.equal(incomplete.publicmetadb.ready,true);
  const configured = await read({TRAKT_CLIENT_ID:'owned-app',TRAKT_CLIENT_SECRET:'server-secret',SIMKL_CLIENT_ID:'simkl-app',ANILIST_CLIENT_ID:'anilist-app'});
  assert.equal(configured.trakt.ready,true);assert.equal(configured.simkl.ready,true);assert.equal(configured.anilist.ready,true);
  assert.equal(JSON.stringify(configured).includes('server-secret'),false);
});
test('manually pasted AniList JWTs retain expiry without treating decoding as authorization', () => {
  const token = 'header.' + Buffer.from(JSON.stringify({ exp: 1800000000 })).toString('base64url') + '.signature';
  assert.equal(trackingTokenExpiry(token), 1800000000000);
  assert.equal(trackingTokenExpiry('malformed'), undefined);
  assert.equal(trackingTokenExpiry('header.' + Buffer.from('{"exp":"wrong"}').toString('base64url') + '.signature'), undefined);
});
test('device authorization requires our own configured app and never exposes its secret', async () => {
  const missing = await integrationGateway(request({ action: 'begin', provider: 'trakt' }), { env: {} });
  assert.equal(missing.status, 409);
  let sent;
  const response = await integrationGateway(request({ action: 'begin', provider: 'trakt' }), {
    env: { TRAKT_CLIENT_ID: 'our-app', TRAKT_CLIENT_SECRET: 'server-only' },
    fetch: async (url, options) => { sent = { url, options }; return Response.json({ user_code: 'ABCD', device_code: 'private-code',
      verification_url: 'https://trakt.tv/activate', expires_in: 600, interval: 5 }); }
  });
  assert.equal(String(sent.url), 'https://auth.trakt.tv/oauth/device/code');
  assert.equal(JSON.parse(sent.options.body).client_id, 'our-app');
  assert.ok(!(await response.text()).includes('server-only'));
});
test('third-party origins and arbitrary remote routes cannot use the integration gateway', async () => {
  const crossSite = request({ action: 'config' });
  crossSite.headers.set('origin', 'https://untrusted.invalid');
  assert.equal((await integrationGateway(crossSite)).status, 403);
  const response = await integrationGateway(request({ action: 'request', provider: 'trakt',
    connection: { access_token: 'token' }, path: 'https://untrusted.invalid/sync/history' }), {
    fetch: async () => { throw new Error('must not run'); }, env: {}
  });
  assert.equal(response.status, 400);
});
test('PublicMetaDB keeps its key in a bearer header and its traffic on its own host', async () => {
  let sent;
  await integrationGateway(request({ action: 'request', provider: 'publicmetadb', connection: { api_key: 'personal-key' },
    path: '/api/external/resume?page=1&perPage=200' }), { env: {}, fetch: async (url, options) => {
    sent = { url, options }; return Response.json({ data: [] });
  } });
  assert.equal(sent.url.origin, 'https://publicmetadb.com');
  assert.equal(sent.options.headers.Authorization, 'Bearer personal-key');
  assert.ok(!String(sent.url).includes('personal-key'));
});
test('a device-code pending response does not create a connected account', async () => {
  const response = await integrationGateway(request({ action: 'poll', provider: 'wetrakr', code: 'code',
    connection: { client_id: 'our-app' } }), { env: {}, fetch: async () => Response.json({ error: 'authorization_pending' }, { status: 400 }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pending: true, slow: false });
});
test('Simkl V2 requests write scope, polls with the private device code, and preserves refresh credentials', async () => {
  const calls = [];
  const options = { env: { SIMKL_CLIENT_ID: 'our-app' }, fetch: async (url, init) => {
    calls.push({ url: String(url), body: new URLSearchParams(init.body) });
    return Response.json(String(url).endsWith('/device') ? { user_code: 'ABCD-EFGH', device_code: 'private-code',
      verification_uri_complete: 'https://simkl.com/pin?user_code=ABCD-EFGH', expires_in: 900, interval: 5 } :
      { access_token: 'access', refresh_token: 'refresh', scope: 'media:read media:write', expires_in: 604800 });
  } };
  const begin = await (await integrationGateway(request({ action: 'begin', provider: 'simkl' }), options)).json();
  assert.equal(begin.auth_version, 'v2');
  assert.equal(calls[0].url, 'https://api.simkl.com/oauth2/device');
  assert.equal(calls[0].body.get('scope'), 'media:read media:write');
  const connection = (await (await integrationGateway(request({ action: 'poll', provider: 'simkl', code: begin.device_code,
    connection: { auth_version: begin.auth_version } }), options)).json()).connection;
  assert.equal(calls[1].body.get('device_code'), 'private-code');
  assert.equal(calls[1].body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
  assert.equal(connection.refresh_token, 'refresh');
  assert.equal(connection.enabled, true);
  await integrationGateway(request({ action: 'refresh', provider: 'simkl', connection }), options);
  assert.equal(calls[2].url, 'https://api.simkl.com/oauth2/token');
  assert.equal(calls[2].body.get('grant_type'), 'refresh_token');
});
test('Simkl read-only grants stay read-only and custom apps never receive the server app secret', async () => {
  let body;
  const response = await integrationGateway(request({ action: 'poll', provider: 'simkl', code: 'device-code',
    connection: { client_id: 'custom-app', auth_version: 'v2' } }), { env: { SIMKL_CLIENT_ID: 'our-app', SIMKL_CLIENT_SECRET: 'private-secret' },
    fetch: async (_url, init) => { body = new URLSearchParams(init.body);return Response.json({ access_token: 'read-only', scope: 'media:read' }); } });
  assert.equal((await response.json()).connection.enabled, false);
  assert.equal(body.has('client_secret'), false);
});
test('tracking imports retain exact IDs, episode coordinates and real resume runtimes', () => {
  const movie = { title: 'Movie', ids: { imdb: 'tt1234567' }, runtime: 120 };
  const show = { title: 'Show', ids: { tmdb: 42 } };
  const result = decodeTrackingRows([{ type: 'movie', movie }], [
    { type: 'movie', movie, progress: 25, paused_at: '2026-12-03T12:00:00Z' },
    { type: 'episode', show, episode: { season: 2, number: 3 }, runtime: 40, progress: 50 },
    { type: 'movie', movie: { ...movie, runtime: undefined }, progress: 80 }
  ], [{ type: 'episode', show, episode: { season: 2, number: 1 }, watched_at: '2026-12-01T12:00:00Z' }]);
  assert.equal(result.library[0].id, 'tt1234567');
  assert.equal(result.progress.length, 2, 'a percentage without a runtime must not invent a seek position');
  assert.equal(result.progress[0].positionMs, 30 * 60000);
  assert.equal(result.progress[1].videoId, 'tmdb:42:2:3');
  assert.equal(result.watched[0].episode, 1);
  assert.equal(result.watched[0].watchedAt, Date.parse('2026-12-01T12:00:00Z'));
  assert.equal(trackingTarget({ id: 'unknown-addon:99', name: 'Show', type: 'series' }), null);
});
test('disabled tracking never sends a playback write', async () => {
  await sendTrackingProgress('simkl', { enabled: false }, { id: 'tt1234567', type: 'movie', name: 'Movie' }, undefined, 1000, 5000, false);
});
test('playback reports start, pause and completion as distinct scrobbles', async t => {
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    paths.push(JSON.parse(init.body).path);return Response.json({ data: {} });
  });
  const meta = { id: 'tt1234567', type: 'movie', name: 'Movie' };
  await sendTrackingProgress('trakt', { access_token: 'test' }, meta, undefined, 1000, 10000, false, {}, 'playing');
  await sendTrackingProgress('trakt', { access_token: 'test' }, meta, undefined, 2000, 10000, false, {}, 'pause');
  await sendTrackingProgress('trakt', { access_token: 'test' }, meta, undefined, 10000, 10000, true);
  assert.deepEqual(paths, ['/scrobble/start', '/scrobble/pause', '/scrobble/stop']);
});

test('Trakt scrobbling is automatically active for connected existing and new accounts', async t => {
  const connection=connectionFor([{provider:'tracking:trakt',credentialJson:{access_token:'token',enabled:false}}],'trakt');
  assert.equal(connection.enabled,true);
  const paths=[];
  t.mock.method(globalThis,'fetch',async(_url,init)=>{paths.push(JSON.parse(init.body).path);return Response.json({data:{action:'start'}});});
  await sendTrackingProgress('trakt',{access_token:'token',enabled:false},{id:'tt1160419',type:'movie',name:'Dune'},undefined,0,100000,false,{},'playing');
  assert.deepEqual(paths,['/scrobble/start']);
});
test('pause and rapid resume are never swallowed by heartbeat throttling',()=>{
  const start={at:10000,phase:'playing',position:0,completed:false};
  const pause={at:11000,phase:'pause',position:500,completed:false};
  const resume={at:11500,phase:'playing',position:500,completed:false};
  assert.equal(shouldReportTracking(undefined,start),true);
  assert.equal(shouldReportTracking(start,pause),true);
  assert.equal(shouldReportTracking(pause,resume),true);
  assert.equal(shouldReportTracking(resume,{...resume,at:12000,position:1000}),false);
  assert.equal(shouldReportTracking(resume,{...resume,at:13000,completed:true}),true);
});
